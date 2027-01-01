'use strict'
const { unpack, check } = require('./archive')
const { nations } = require('./schema')

// The preview is optional. A missing or incompatible member must never stop a
// regular roster load.
function regeneration(raw, entries) {
  const entry = entries.find(e => e.name === 'regeneration_manager.dat')
  if (!entry || entry.size < 21 || entry.size > 32 * 1024 * 1024) return
  try {
    const data = unpack(raw.subarray(entry.start, entry.start + entry.length), entry.size)
    if (data.length === entry.size) return data
  } catch {
    // Older or damaged optional member.
  }
}

const RECORD = 164
const offsets = new WeakMap()

// From February onward the same preview can be followed by additional
// variable-length ID lists, then a vector of country/date/flag rows.
function validTail(data, offset) {
  if (offset + 9 > data.length || data[offset] !== 1) return false
  const lists = data.readUInt32LE(offset + 1)
  if (lists > 4096) return false
  let p = offset + 5
  for (let i = 0; i < lists; i++) {
    if (p + 8 > data.length) return false
    p += 8 + data.readUInt32LE(p + 4) * 4
  }
  return p + 4 <= data.length && p + 4 + data.readUInt32LE(p) * 7 === data.length
}

// Version 47, single managed club. The variable-size tables before this
// vector change between saves. Require the group count, club, row count,
// both references in EVERY row and the remaining tables to agree.
function decodeIntake(data, club, date, lookup) {
  if (!club?.ids?.length || !data || data.length < 8 + 12 + RECORD + 9 ||
      data.toString('ascii', 2, 6) !== 'tad.' || data.readUInt16LE(6) !== 47) return []
  const u = i => data.readUInt32LE(i), w = i => data.readUInt16LE(i)
  let start, end
  const header = Buffer.alloc(8)
  header.writeUInt32LE(1)
  header.writeUInt32LE(club.id, 4)
  for (let i = data.indexOf(header, 8); i !== -1; i = data.indexOf(header, i + 1)) {
    if (i + 12 + RECORD + 9 > data.length) break
    const n = u(i + 8), tail = i + 12 + n * RECORD
    if (!n || n > 128 || u(i + 20) !== club.id || !club.ids.includes(u(i + 16)) ||
        !validTail(data, tail)) continue
    if (start != null) return []
    start = i + 12
    end = tail
  }
  if (start == null) return []
  const result = [], seen = new Set()
  for (let i = start; i < end; i += RECORD) {
    if (u(i + 8) !== club.id || !club.ids.includes(u(i + 4))) return []
    const id = u(i + 160)
    if (!id || id === 0xffffffff || seen.has(id)) return []
    seen.add(id)
    const pos = data.subarray(i + 27, i + 42)
    const raw = data.subarray(i + 42, i + 96)
    if (pos.some(v => !v || v > 20) || !pos.includes(20) || raw.some(v => !v || v > 100)) return []
    const country = w(i + 108)
    const first = lookup(0, u(i + 116)), last = lookup(1, u(i + 120))
    const common = lookup(2, u(i + 125))
    const name = (common || [first, last].filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim()
    if (!name || /[\x00-\x1f�]/.test(name) || country > 500) return []
    const day = w(i + 133), year = w(i + 135)
    if (!day || day > 366 || year < 1900 || year >= 3000) return []
    const birth = new Date(Date.UTC(year, 0, day)).toISOString().slice(0, 10)
    const age = Number(date.slice(0, 4)) - year - (birth.slice(5) > date.slice(5) ? 1 : 0)
    if (age < 12 || age > 21 || Number(birth.slice(0, 4)) !== year) return []
    const ca = w(i + 139), pa = w(i + 141), height = w(i + 156)
    if (!ca || ca > pa || pa > 200 || height < 100 || height > 240) return []
    const attrs = Array.from(raw, v => Math.max(1, Math.round(v / 5)))
    result.push({ uid: id, name, birth, age, nation: nations[country] ?? '地区 ' + country,
      height, ca, pa, best: pos.indexOf(20), attrs })
    offsets.set(result.at(-1), i)
  }
  return result
}

class IntakeEdits {
  constructor(rows) {
    this.rows = new Map(rows.map(p => [p.uid, p]))
    this.changes = new Map()
  }
  edit(uid, values) {
    const p = this.rows.get(uid)
    check(p, '找不到这名青训球员')
    const attrs = [...p.attrs]
    const next = { ...p, attrs }
    const changes = {}
    for (const [key, v] of Object.entries(values)) {
      const ability = key === 'ca' || key === 'pa'
      check(Number.isInteger(v) && v >= 1 && v <= (ability ? 200 : 20), '能力须为 1–200，属性须为 1–20 的整数')
      if (ability) next[key] = v
      else {
        check(/^a(?:[0-9]|[1-4][0-9]|5[0-3])$/.test(key), '无效的青训属性')
        attrs[Number(key.slice(1))] = v
      }
      if (v !== (ability ? p[key] : p.attrs[Number(key.slice(1))])) changes[key] = v
    }
    check(next.ca <= next.pa, '当前能力 CA 不能高于潜在能力 PA')
    const changed = !!Object.keys(changes).length
    if (changed) this.changes.set(uid, changes)
    else this.changes.delete(uid)
    return { ...next, changed, changes }
  }
  patched(data) {
    if (!this.changes.size) return
    const copy = Buffer.from(data)
    for (const [uid, changes] of this.changes) {
      const offset = offsets.get(this.rows.get(uid))
      check(Number.isInteger(offset) && data.readUInt32LE(offset + 160) === uid, '无法定位青训球员')
      for (const [key, v] of Object.entries(changes)) {
        if (key === 'ca' || key === 'pa') copy.writeUInt16LE(v, offset + (key === 'ca' ? 139 : 141))
        else copy[offset + 42 + Number(key.slice(1))] = v * 5
      }
    }
    return copy
  }
}

// Blend two real profiles near the requested CA, preferring young players.
// Keep foot strength and hidden traits out of the allocation.
function allocate(player, ca, players, random = Math.random) {
  check(player && Number.isInteger(ca) && ca >= 1 && ca <= 200, '请输入有效的 CA')
  const distance = p => Math.abs(p.ca - ca) + Math.max(0, p.age - 19) * 0.6
  const candidates = players.filter(p => p.best === player.best && p.ca > 0)
    .sort((a, b) => distance(a) - distance(b)).slice(0, 24)
  check(candidates.length, '没有同位置样本，请手动填写属性')
  const draw = () => candidates[Math.floor(random() * candidates.length)]
  const a = draw(), b = draw()
  const attrs = {}
  for (let i = 0; i < 54; i++) {
    if ([24, 25, 41, 44, 47, 48, 49].includes(i)) continue
    const level = (2 * a.attrs[i] + b.attrs[i]) / 3
    attrs['a' + i] = Math.max(1, Math.min(20, Math.round(level + random() * 2 - 1)))
  }
  return { attrs, sampleCA: [a.ca, b.ca] }
}

module.exports = { regeneration, decodeIntake, IntakeEdits, allocate }
