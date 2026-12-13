'use strict'
const { createDecipheriv } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { catalog, unpack, check } = require('./archive')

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

// The summary stores the current first team by display name and repeats
// the count for shirt numbers. Keep the club UID check to disambiguate names.
function summary(bytes) {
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
    club = c.str(),
    clubUid = c.int() - 1
  check(manager && club && clubUid >= 0 && clubUid < 0xfffffffe)
  c.skip(538)
  const count = c.int()
  check(count > 0 && count <= 150)
  const names = Array.from({ length: count }, () => c.str())
  check(names.every(Boolean) && c.int() === count && c.left() >= count)
  return { manager, club, clubUid, names }
}
function managedSquad(raw, entries, players) {
  const member = entries.find((e) => e.name === 'save_game_summary.dat')
  if (!member || member.size > 4e6) return null
  let info
  try {
    info = summary(unpack(raw.subarray(member.start, member.start + member.length), 4e6))
  } catch {
    // Unknown summary versions must not block loading the player database.
    return null
  }
  const club = players.filter((p) => p.clubUid === info.clubUid)
  const normalized = (s) =>
    s
      ?.normalize('NFKC')
      .replace(/[\s\u200b]/gu, '')
      .toLowerCase()
  const first = []
  for (const name of info.names) {
    const key = normalized(name)
    const matches = club.filter((p) => normalized(p.name) === key || normalized(p.full) === key)
    if (matches.length === 1 && !first.includes(matches[0])) first.push(matches[0])
  }
  return { manager: info.manager, name: info.club, total: info.names.length, first, club }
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
module.exports = { summary, managedSquad, shortlist, importLists }
