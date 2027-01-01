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
const { model } = require('./ability')
const records = new WeakMap()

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
    records.set(result.at(-1), { offset: i, raw, pos })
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
      const offset = records.get(this.rows.get(uid))?.offset
      check(Number.isInteger(offset) && data.readUInt32LE(offset + 160) === uid, '无法定位青训球员')
      for (const [key, v] of Object.entries(changes)) {
        if (key === 'ca' || key === 'pa') copy.writeUInt16LE(v, offset + (key === 'ca' ? 139 : 141))
        else copy[offset + 42 + Number(key.slice(1))] = v * 5
      }
    }
    return copy
  }
}

const defaults = [24, 25, 41, 44, 47, 48, 49]

function budget(player, levels, reserve = 0) {
  const record = records.get(player)
  check(record && Array.isArray(levels) && levels.length === 54 &&
    Array.from(levels).every(v => Number.isInteger(v) && v >= 1 && v <= 20), '请填写全部 54 项属性（1–20）')
  check(Number.isInteger(reserve) && reserve >= 0 && reserve < 200, '隐藏预留须为 0–199 的整数')
  const { estimate, paid } = model(record.pos)
  // Match IntakeEdits.patched exactly, including original fifths on unchanged fields.
  const score = values => estimate(values.map((v, i) => v === player.attrs[i] ? record.raw[i] : v * 5))
  return { score, paid, rca: score(levels), reserve }
}

function allocate(player, ca, players, random = Math.random, options = {}) {
  check(player && Number.isInteger(ca) && ca >= 1 && ca <= 200, '请输入有效的 CA')
  const { levels = player.attrs, locked = defaults, reserve = 0 } = options
  const { score, paid } = budget(player, levels, reserve)
  check(Array.isArray(locked) && locked.every(i => Number.isInteger(i) && i >= 0 && i < 54), '固定属性无效')
  const fixed = new Set(locked)
  const target = ca - reserve
  check(target > 0, '隐藏预留须低于目标 CA')
  check(fixed.size < 54, '已固定全部属性，请先取消部分固定')

  // Sample a realistic shape, then fit its paid attributes to the full nonlinear budget.
  const distance = p => Math.abs(p.ca - target) + Math.max(0, p.age - 19) * 0.6
  const candidates = players.filter(p => p.best === player.best && p.ca > 0)
    .sort((a, b) => distance(a) - distance(b)).slice(0, 24)
  const draw = () => candidates[Math.floor(random() * candidates.length)] || player
  const a = draw(), b = draw()
  const values = levels.map((v, i) => {
    if (fixed.has(i)) return v
    const level = (2 * a.attrs[i] + b.attrs[i]) / 3
    return Math.max(1, Math.min(20, Math.round(level + random() * 2 - 1)))
  })
  const adjustable = paid.filter(i => !fixed.has(i))
  // A natural foot remains at full strength when the pair is randomized.
  const freeFeet = [24, 25].filter(i => !fixed.has(i))
  if (freeFeet.length) {
    const strong = freeFeet.length === 2 ? (levels[24] >= levels[25] ? 24 : 25) : freeFeet[0]
    const weak = 49 - strong
    if (!fixed.has(weak) || levels[weak] < 20) values[strong] = 20
    else adjustable.push(strong)
    if (!fixed.has(weak)) {
      values[weak] = Math.min(a.attrs[24], a.attrs[25])
      adjustable.push(weak)
    }
  }

  // Search the ordered sequence of single-level increases. Equal offsets are
  // shuffled so repeated rolls don't always favour the first attribute.
  const steps = []
  for (const i of adjustable) {
    for (let v = 2; v <= 20; v++) steps.push({ i, v, order: v - values[i] + random() })
    values[i] = 1
  }
  steps.sort((x, y) => x.order - y.order)
  function at(n) {
    const result = values.slice()
    for (let k = 0; k < n; k++) result[steps[k].i] = steps[k].v
    return { result, rca: score(result) }
  }
  let lo = 0, hi = steps.length
  let best = at(0)
  const error = x => Math.abs(x.rca - target)
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const attempt = at(mid)
    if (error(attempt) <= error(best)) best = attempt
    if (attempt.rca === target && target !== 1) break
    if (attempt.rca === target) { lo = mid + 1; continue }
    if (attempt.rca < target) lo = mid + 1
    else hi = mid - 1
  }
  // Heavy attributes can jump several CA points. Try other increments locally.
  for (const i of adjustable) {
    if (!error(best)) break
    const result = best.result.slice()
    result[i] += Math.sign(target - best.rca)
    if (result[i] < 1 || result[i] > 20) continue
    const attempt = { result, rca: score(result) }
    if (error(attempt) < error(best)) best = attempt
  }
  check(error(best) <= 1, '本次分配最接近的 RCA 为 ' + best.rca + '，目标为 ' + target +
    '。请减少固定项、调整 CA 或预留额度。原输入已保留。')
  const attrs = {}
  best.result.forEach((v, i) => { if (!fixed.has(i)) attrs['a' + i] = v })
  return { attrs, rca: best.rca, reserve, sampleCA: [a.ca, b.ca] }
}

module.exports = { regeneration, decodeIntake, IntakeEdits, allocate, budget }
