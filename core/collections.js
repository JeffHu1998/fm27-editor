'use strict'
const { createDecipheriv } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { catalog, unpack, check } = require('./archive')

const { fold, translations } = require('./player-names')
const { readTable } = require('./game-db')

const maxFile = 32 * 1024 * 1024
const afe = Buffer.from('02016166652e080000', 'hex')
const fmf = Buffer.from('0201666d662e080000', 'hex')
function cursor(bytes, start) {
  let pos = start
  const int = () => {
    const value = bytes.readUInt32LE(pos)
    pos += 4
    return value
  }
  function str() {
    const length = int()
    check(length <= 65536 && pos + length <= bytes.length)
    const value = bytes.toString('utf8', pos, pos + length)
    check(!/[\x00-\x1f�]/.test(value))
    pos += length
    return value
  }
  return {
    int,
    str,
    skip: (n) => {
      pos += n
    },
    left: () => bytes.length - pos,
  }
}

function humanManager(raw, entries) {
  const entry = entries.find(e => e.name === 'humans.dat')
  if (!entry || entry.size < 14 || entry.size > 64 * 1024 * 1024) return null
  try {
    const b = unpack(raw.subarray(entry.start, entry.start + entry.length), entry.size)
    if (b.length !== entry.size || b.toString('ascii', 2, 6) !== 'tad.' ||
        b.readUInt16LE(6) !== 24 || b.readUInt16LE(8) !== 1) return null
    const eid = b.readUInt32LE(10)
    return eid && eid !== 0xffffffff ? eid : null
  } catch { return null }
}

// A dual appointment can have a "club / country" label and an ID that
// doesn't identify the club. Match whole names before splitting (e.g. B/G).
function resolveClub(label, uid, clubs) {
  const original = { club: label, clubUid: uid }
  if (!clubs || !/[\/／]/.test(label)) return original
  const parts = new Set(label.split(/[\/／]/).map(s => s.trim()).filter(Boolean))
  const whole = new Map(), matches = new Map()
  for (const club of clubs.values()) {
    if (club.name === label || club.full === label) whole.set(club.uid, club)
    if (parts.has(club.name) || parts.has(club.full)) matches.set(club.uid, club)
  }
  const candidates = whole.size ? whole : matches
  if (!candidates.size) return original
  const selected = candidates.get(uid) || (candidates.size === 1 && candidates.values().next().value)
  return selected ? { club: selected.name, clubUid: selected.uid } : { club: label, clubUid: null }
}

// The summary identifies the managed club. Its name/number list can omit
// senior players, so only use it as a fallback when the team vector is absent.
function summary(bytes, firstTeams, clubs, managedClub) {
  check(bytes.toString('ascii', 2, 6) === 'tad.' && bytes.readUInt16LE(6) === 31)
  const c = cursor(bytes, 8)
  c.str()
  check(c.str().startsWith('27.'))
  const leagues = c.int()
  check(leagues < 2000)
  for (let i = 0; i < leagues; i++) c.str()
  c.skip(7)
  check(bytes[bytes.length - c.left()] === 1)
  c.skip(1)
  const manager = c.str(),
    label = c.str(),
    uid = c.int()
  check(manager && label)
  const { club, clubUid } = managedClub
    ? { club: managedClub.name, clubUid: managedClub.uid }
    : resolveClub(label, uid, clubs)
  check(clubUid === null || (clubUid >= 0 && clubUid < 0xfffffffe))
  if (firstTeams?.get(clubUid)?.size) return { manager, club, clubUid }
  c.skip(538)
  const count = c.int()
  check(count > 0 && count <= 150)
  const names = Array.from({ length: count }, () => c.str())
  check(names.every(Boolean) && c.int() === count && c.left() >= count)
  return { manager, club, clubUid, names }
}
const key = s => fold(s).replace(/[\s\p{Pd}·・•.．'’\u200b-\u200d\ufeff]/gu, '')
function matchSquad(names, club, translated = new Map()) {
  const exact = new Map(), aliases = new Map()
  function add(map, name, p) {
    if (!name) return
    const k = key(name)
    if (!k) return
    if (!map.has(k)) map.set(k, p)
    else if (map.get(k) !== p) map.set(k, null)
  }
  for (const p of club) {
    for (const name of [p.name, p.full, p.simple, p.english]) add(exact, name, p)
    for (const name of translated.get(p) || []) add(aliases, name, p)
  }
  const first = [], missing = [], used = new Set()
  for (const name of names) {
    const k = key(name)
    const p = exact.has(k) ? exact.get(k) : aliases.get(k)
    if (!p || used.has(p)) missing.push(name)
    else {
      first.push(p)
      used.add(p)
    }
  }
  return { first, missing }
}
function managedSquad(raw, entries, players, firstTeams, database, clubs, managedClub) {
  const member = entries.find((e) => e.name === 'save_game_summary.dat')
  let info
  try {
    if (member && member.size <= 4e6)
      info = summary(unpack(raw.subarray(member.start, member.start + member.length), 4e6), firstTeams, clubs, managedClub)
  } catch {
    // The appointment and the member vector are independent of the summary.
  }
  if (!info && !managedClub) return null
  info ??= { manager: '', club: managedClub.name, clubUid: managedClub.uid, names: [] }
  const location = managedClub ? 'manager' : 'summary'
  let selected = managedClub
  if (!selected && clubs && info.clubUid != null) {
    const matches = [...clubs.values()].filter(c => c.uid === info.clubUid)
    if (matches.length === 1) selected = matches[0]
  }
  const roster = selected?.roster || selected?.youth
  const club = info.clubUid === null ? [] : players.filter(p => p.clubUid === info.clubUid || roster?.has(p.eid))
  const clubMissing = new Set(selected?.roster)
  for (const p of club) clubMissing.delete(p.eid)
  const extra = { clubMissing: [...clubMissing].map(id => 'EID ' + id) }
  const ids = firstTeams?.get(info.clubUid)
  if (ids?.size) {
    const first = players.filter(p => ids.has(p.eid))
    const matched = new Set(first.map(p => p.eid))
    const missing = [...ids].filter(id => !matched.has(id)).map(id => 'EID ' + id)
    return {
      manager: info.manager, name: info.club, clubUid: info.clubUid,
      location, source: 'ids', total: ids.size, first, missing, ...extra,
      club: [...new Set([...club, ...first])],
    }
  }
  let result = matchSquad(info.names, club)
  if (club.length && database && result.missing.some(name => /\p{Script=Han}/u.test(name))) {
    // Some careers migrated from older databases use different Chinese spellings.
    const aliases = new Map()
    for (const [dir, key] of [[database, 'lang'], [path.join(database, '../../2620/2620_fm'), 'lang_update']]) {
      try {
        const table = readTable(dir, key)('1000002person_names')
        for (const [p, names] of translations(table, club)) {
          if (!aliases.has(p)) aliases.set(p, new Set())
          for (const name of names) aliases.get(p).add(name)
        }
        result = matchSquad(info.names, club, aliases)
        if (!result.missing.length) break
      } catch { /* Unsupported language tables must not block the save. */ }
    }
  }
  return { location, manager: info.manager, name: info.club, total: info.names.length, ...result, club, ...extra, source: 'summary', clubUid: info.clubUid }
}

function unpackList(data) {
  const wrapped = data.subarray(0, 9).equals(afe)
  if (!wrapped && !data.subarray(0, 9).equals(fmf)) return data
  const members = catalog(data).entries.filter((x) => /\.slf$/i.test(x.name))
  check(members.length === 1, '请选择游戏导出的球员引援名单，文件中没有唯一的 .slf 名单。')
  const { start, length, size } = members[0]
  check(size <= maxFile)
  let frame = data.subarray(start, start + length)
  if (wrapped) {
    // Each AFE member contains its own 16-byte key and counter.
    check(frame.length > 40 && frame.readUInt32LE(0) === 16 && frame.readUInt32LE(4) === 16)
    const decoder = createDecipheriv('aes-128-ctr', frame.subarray(8, 24), frame.subarray(24, 40))
    frame = Buffer.concat([decoder.update(frame.subarray(40)), decoder.final()])
  }
  const bytes = unpack(frame, maxFile)
  check(bytes.length === size)
  return bytes
}
function shortlist(data) {
  check(data.length <= maxFile)
  const b = unpackList(data)
  check(b.length >= 18 && b.toString('ascii', 2, 6) === 'fls.' && b.readUInt16LE(6) === 2)
  const c = cursor(b, 13),
    name = c.str(),
    count = c.int()
  check(count <= 500000 && c.left() >= count * 4)
  const ids = new Set()
  for (let i = 0; i < count; i++) {
    const id = c.int()
    check(id > 0 && id !== 0xffffffff)
    ids.add(id)
  }
  return { name, ids }
}
function importLists(files, players) {
  check(files.length > 0 && files.length <= 30, '一次最多选择 30 份名单。')
  const ids = new Set(),
    names = []
  for (const file of files) {
    const name = path.basename(file)
    check(fs.statSync(file).size <= maxFile, '名单文件不能超过 32 MB。')
    try {
      const list = shortlist(fs.readFileSync(file))
      for (const id of list.ids) ids.add(id)
      names.push(name)
    } catch {
      throw Error('无法读取「' + name + '」。请选择 FM27 导出的球员引援名单（.fmf 或 .slf）。')
    }
  }
  const members = players.filter((p) => ids.has(p.uid))
  const matched = new Set(members.map((p) => p.uid))
  const missing = [...ids].filter((id) => !matched.has(id))
  return {
    members,
    info: { names, total: ids.size, matched: matched.size, missing: missing.slice(0, 20) },
  }
}
module.exports = { humanManager, summary, managedSquad, matchSquad, shortlist, importLists }
