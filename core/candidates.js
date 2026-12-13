'use strict'
const { unpack } = require('./archive')

// FM27 serializes player lists and unrelated scouting assignments under the
// same manager. Type 0 is a shortlist. An empty name marks the default list.
const marker = Buffer.from('rSrP\0', 'ascii')
const header = Buffer.from('frlptlif', 'ascii')
const rowSize = 22

function readList(block) {
  if (block.length < 47 || block.readUInt32LE(5) !== 0) return null
  const length = block.readUInt32LE(32)
  const filter = 39 + length
  if (
    filter + header.length > block.length ||
    !block.subarray(filter, filter + header.length).equals(header)
  )
    return null
  const name = block.toString('utf8', 36, 36 + length)
  if (/[\x00-\x1f�]/.test(name)) return null
  const k = block.indexOf(marker, filter + header.length)
  if (k < 0 || k + 9 > block.length || block[k - 1] !== 0 || block[k - 2] !== 1) return null
  const count = block.readUInt32LE(k + 5)
  const start = k + 9
  if (count > Math.floor((block.length - start) / rowSize)) return null
  const ids = new Set()
  for (let i = 0; i < count; i++) {
    const pos = start + i * rowSize
    const eid = block.readUInt32LE(pos + 1)
    if (block[pos] !== 2 || !eid || eid === 0xffffffff || block[pos + 21] !== 0 || ids.has(eid))
      return null
    ids.add(eid)
  }
  return { name, ids }
}

function candidateLists(humans, scout) {
  if (
    humans.length < 14 ||
    scout.length < 62 ||
    humans.toString('ascii', 2, 6) !== 'tad.' ||
    scout.toString('ascii', 2, 6) !== 'tad.' ||
    humans.readUInt16LE(8) !== 1 ||
    scout.readUInt16LE(6) !== 31
  )
    return []
  const manager = humans.readUInt32LE(10)
  if (!manager || manager === 0xffffffff || scout.readUInt32LE(15) !== manager || scout[19] !== 1)
    return []

  const owner = scout.subarray(15, 20)
  const lists = []
  // Bound each filter and row array by the next manager record. A corrupt
  // group must not borrow a later group's marker, name or players.
  let pos = 15
  while (pos >= 0) {
    const next = scout.indexOf(owner, pos + owner.length)
    const list = readList(scout.subarray(pos, next < 0 ? scout.length : next))
    if (list) lists.push(list)
    pos = next
  }
  return lists.sort((a, b) => Number(!!a.name) - Number(!!b.name))
}

function savedCandidates(raw, entries, byId) {
  function read(name) {
    const member = entries.find((x) => x.name === name)
    if (!member || member.size > 64 * 1024 * 1024) return null
    const data = unpack(raw.subarray(member.start, member.start + member.length), 64 * 1024 * 1024)
    return data.length === member.size ? data : null
  }
  let lists
  try {
    const humans = read('humans.dat'),
      scout = read('scout_man.dat')
    if (!humans || !scout) return []
    lists = candidateLists(humans, scout)
  } catch {
    return []
  }

  // Resolve only against this save's entity IDs. Never use a user-supplied
  // name as a cache key. Different lists may share both names and players.
  function resolve(pool, name, ids, combined = false) {
    const members = []
    for (const eid of ids) {
      const player = byId.get(eid)
      if (player) members.push(player)
    }
    return { members, info: { pool, name, total: ids.size, matched: members.length, combined } }
  }
  const groups = lists.map(({ name, ids }, i) =>
    resolve(name || i ? 'candidates:' + i : 'candidates', name || '默认', ids),
  )
  if (lists.length > 1) {
    const all = new Set()
    for (const { ids } of lists) for (const id of ids) all.add(id)
    groups.push(resolve('candidates:all', '全部候选（去重）', all, true))
  }
  return groups
}
module.exports = { candidateLists, savedCandidates }
