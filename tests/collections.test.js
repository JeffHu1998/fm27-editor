'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const z = require('node:zlib')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { managedSquad, shortlist, importLists } = require('../core/collections')
const { Roster } = require('../core/roster')

function num(value) {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(value)
  return b
}
function str(value) {
  const b = Buffer.from(value)
  return Buffer.concat([num(b.length), b])
}
function slf(...ids) {
  return Buffer.concat([
    Buffer.from('0301666c732e02000100000000', 'hex'),
    str('名单'),
    num(ids.length),
    ...ids.map(num),
  ])
}

function summaryFixture() {
  const summary = Buffer.concat([
    Buffer.from('03017461642e1f00', 'hex'),
    str('leagues'),
    str('27.2'),
    num(1),
    str('League'),
    Buffer.alloc(7),
    Buffer.from([1]),
    str('Manager'),
    str('Club'),
    num(11),
    Buffer.alloc(538),
    num(2),
    str('Player One'),
    str('Twin'),
    num(2),
    Buffer.from([1, 2]),
  ])
  const raw = z.zstdCompressSync(summary)
  const entries = [{ name: 'save_game_summary.dat', start: 0, length: raw.length, size: summary.length }]
  return { raw, entries }
}

test('senior IDs include players omitted from the summary and those away on loan', () => {
  const { raw, entries } = summaryFixture()
  const players = Array.from({ length: 35 }, (_, i) => ({
    eid: 100 + i, name: 'Twin', clubUid: i === 31 ? 13 : 10,
  }))
  const ids = new Set(players.slice(0, 32).map(p => p.eid))
  const teams = new Map([[10, ids], [13, new Set([134])]])
  const team = managedSquad(raw, entries, players, teams)
  assert.equal(team.source, 'ids')
  assert.equal(team.total, 32)
  assert.deepEqual(team.first, players.slice(0, 32))
  assert.equal(new Set(team.club).size, 35)
  assert.ok(team.club.includes(players[31]))
  ids.add(500)
  const partial = managedSquad(raw, entries, players, teams)
  assert.equal(partial.first.length, 32)
  assert.deepEqual(partial.missing, ['EID 500'])
})
test('summary matches the current team, excludes homonyms and fails safely on unsupported layouts', () => {
  const { raw, entries } = summaryFixture()
  const players = [
    { clubUid: 10, name: 'Player One' },
    { clubUid: 13, name: 'Player One' },
    { clubUid: 10, name: 'Twin' },
    { clubUid: 10, name: 'Twin' },
    { clubUid: 10, name: 'Reserve' },
  ]
  const team = managedSquad(raw, entries, players)
  assert.equal(team.name, 'Club')
  assert.equal(team.total, 2)
  assert.deepEqual(team.first, [players[0]])
  assert.equal(team.club.length, 4)
  assert.equal(managedSquad(raw, [], players), null)
  assert.equal(managedSquad(raw.subarray(0, 12), entries, players), null)
})
test('shortlists read unsigned IDs, deduplicate and reject bad input', () => {
  const b = slf(5, 5, 3000000001)
  assert.deepEqual([...shortlist(b).ids], [5, 3000000001])
  assert.equal(shortlist(slf()).ids.size, 0)
  assert.throws(() => shortlist(b.subarray(0, b.length - 1)))
  assert.throws(() => shortlist(Buffer.alloc(120)))
  assert.throws(() => shortlist(slf(0)))
})
test('file selections merge by game UID and report unknown players', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm27-lists-'))
  const paths = ['a.slf', 'b.slf'].map((name) => path.join(dir, name))
  try {
    fs.writeFileSync(paths[0], slf(100, 200))
    fs.writeFileSync(paths[1], slf(200, 300))
    const players = [
      { eid: 100, uid: 200 },
      { eid: 300, uid: 100 },
      { eid: 200, uid: 500 },
    ]
    const result = importLists(paths, players)
    assert.deepEqual(result.members, players.slice(0, 2))
    assert.deepEqual(result.info, { names: ['a.slf', 'b.slf'], total: 3, matched: 2, missing: [300] })
  } finally {
    for (const p of paths) if (fs.existsSync(p)) fs.unlinkSync(p)
    fs.rmdirSync(dir)
  }
})
test('pools preserve full-market indices, combine filters, invalidate cache and clear on reload', () => {
  const players = [1, 2, 3].map((eid) => ({
    eid,
    uid: eid,
    score: 50 + eid,
    ca: eid,
    age: 18 + eid,
    value: 10000,
    search: 'player',
    pos: [],
    attrs: new Uint8Array(62).fill(10),
  }))
  const roster = new Roster(players)
  const q = { pool: 'shortlist', text: 'player', ranges: [{ key: 'age', max: 20 }] }
  assert.throws(() => roster.query(q))
  roster.setPool('shortlist', [players[0], players[2]])
  assert.deepEqual(
    roster.query(q).rows.map((p) => p.eid),
    [1],
  )
  roster.setPool('shortlist', [players[1]])
  assert.deepEqual(
    roster.query(q).rows.map((p) => p.eid),
    [2],
  )
  roster.setPool('squad', players.slice(1))
  const members = roster.query({ pool: 'squad' }).rows
  assert.deepEqual(
    members.map((p) => p.eid),
    [3, 2],
  )
  assert.equal(members[0].bargain, roster.query({}).rows[0].bargain)
  roster.edit({ id: 2, values: { a38: 18 } })
  assert.equal(roster.query({ ...q, edited: true }).count, 1)
  assert.equal(roster.query({}).count, 3)
  assert.throws(() => new Roster(players).query(q))
})
