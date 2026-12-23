'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { relations } = require('../core/relations')
const { scanner } = require('../core/scan')
const { managedSquad } = require('../core/collections')

function num(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}
function str(s) {
  return Buffer.concat([num(Buffer.byteLength(s)), Buffer.from(s)])
}
function table(rows, last) {
  return Buffer.concat([num(71), Buffer.alloc(4), Buffer.from([1]), num(71), num(rows.length),
    Buffer.alloc(1), ...rows, Buffer.alloc(4), Buffer.from([1]), num(last)])
}
function club(id, uid, ids) {
  return Buffer.concat([Buffer.alloc(27), str('Full ' + id), str('Club ' + id), Buffer.alloc(71),
    Buffer.from([ids.length]), ...ids.map(num), Buffer.alloc(10), num(id), num(uid), num(uid)])
}
function team(id, uid, parent, type, players, manager, national = false) {
  const prefix = Buffer.alloc(national ? 94 : 30)
  prefix[0] = national ? 11 : 10
  if (national) prefix[54] = 1
  prefix.writeUInt32LE(manager, prefix.length - 9)
  const youth = type === 18
  return Buffer.concat([prefix, num(0xffffffff), Buffer.from([players.length, 0]), ...players.map(num),
    Buffer.alloc(8, 255), Buffer.alloc(10), Buffer.from([youth ? 12 : 0, +national, +youth, type, 0, 0]), num(parent),
    str(youth ? 'U18' : ''), Buffer.alloc(1), str(youth ? 'Youth' : ''), Buffer.alloc(1),
    num(id), num(uid), num(youth ? 999 : uid)])
}
function fixture({ swap = false, refs = [3, 1], manager = 321 } = {}) {
  const c = [club(0, 40, refs), club(1, 50, [2])]
  const t = [
    team(0, 40, 0, 100, [99], 123, true),
    team(1, 44, 0, 18, [12, 13], 123),
    team(2, 50, 1, 100, [12, 14], manager),
    team(3, 40, 0, 100, [11], 123),
  ]
  if (swap) {
    c.reverse()
    t.splice(1, 2, t[2], t[1])
  }
  return Buffer.concat([table(c, swap ? 40 : 50), table(t, 40), Buffer.alloc(128)])
}
test('counted tables resolve permuted IDs, named youth and a concurrent national job', () => {
  for (const swap of [false, true]) {
    const b = fixture({ swap })
    for (const scan of [null, scanner(b)]) {
      const index = relations(b, b.length, 123, scan)
      assert.equal(index.managedClub.uid, 40)
      assert.equal(index.teams.get(3).name, 'Club 0')
      assert.equal(index.teams.has(0), false)
      assert.deepEqual(index.firstTeams.get(40), new Set([11]))
      assert.deepEqual(index.members.get(1), new Set([12, 13]))
      assert.equal(index.squads.get(12), null)
      const players = [{ eid: 11, clubUid: 40 }, { eid: 12, clubUid: 50 }, { eid: 14, clubUid: 50 }]
      const result = managedSquad(null, [], players, index.firstTeams, null, index.clubs, index.managedClub)
      assert.deepEqual(result.first, [players[0]])
      assert.deepEqual(result.club, players.slice(0, 2))
      assert.deepEqual(result.clubMissing, ['EID 13'])
    }
  }
})
test('reject incomplete, duplicated or contradictory references and truncated tables', () => {
  for (const refs of [[3], [3, 3], [3, 2], [3, 0xffffffff]]) {
    const b = fixture({ refs })
    assert.equal(relations(b, b.length, 123), undefined)
  }
  const b = fixture({ manager: 123 })
  assert.equal(relations(b, b.length, 123).managedClub, null)
  for (const end of [0, 30, 135, b.length - 129, b.length - 200])
    assert.equal(relations(b, end, 123), undefined)
})

test('optional team labels use byte lengths and ignore suffixes, but never overrun a record', () => {
  const b = fixture()
  const offset = b.indexOf('U18')
  for (const value of [0, 1, 127, 255]) {
    b[offset + 3] = value
    b[b.indexOf('Youth') + 5] = 255 - value
    assert.equal(relations(b, b.length, 123).managedClub.uid, 40)
  }
  b[offset] = 255 // undecodable label metadata, references remain intact
  assert.deepEqual(relations(b, b.length, 123).members.get(1), new Set([12, 13]))
  for (const size of [2, 4, 0xffffffff]) {
    b.writeUInt32LE(size, offset - 4)
    assert.equal(relations(b, b.length, 123), undefined)
  }
})

test('first-team kind and club identity are independent of the age code', () => {
  const b = fixture()
  const at = b.length - 128 - 9 - 12 - 10 - 4
  b[at - 3] = 255
  assert.equal(relations(b, b.length, 123).managedClub.uid, 40)
  b[at - 3] = 100
  b[at - 6] = 22
  assert.equal(relations(b, b.length, 123).managedClub, null)
})
