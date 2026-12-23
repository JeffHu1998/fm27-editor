'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const z = require('node:zlib')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { humanManager, managedSquad, shortlist, importLists } = require('../core/collections')
const { clubIndex } = require('../core/reader')
const { scanner } = require('../core/scan')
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

function summaryFixture(club = 'Club', uid = 10) {
  const summary = Buffer.concat([
    Buffer.from('03017461642e1f00', 'hex'),
    str('leagues'),
    str('27.2'),
    num(1),
    str('League'),
    Buffer.alloc(7),
    Buffer.from([1]),
    str('Manager'),
    str(club),
    num(uid),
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

test('single human EID requires a complete, supported record and a real manager', () => {
  function read(count, eid, version = 24) {
    const data = Buffer.concat([Buffer.from('03017461642e', 'hex'), Buffer.from([version, 0, count, 0]), num(eid)])
    const raw = z.zstdCompressSync(data)
    return humanManager(raw, [{ name: 'humans.dat', size: data.length, length: raw.length, start: 0 }])
  }
  assert.equal(read(1, 123), 123)
  assert.equal(read(2, 123), null)
  assert.equal(read(1, 123, 25), null)
  assert.equal(read(1, 0), null)
  assert.equal(read(1, 0xffffffff), null)
  assert.equal(humanManager(Buffer.alloc(0), []), null)
})

test('club and squad belong to their own trailing IDs after a named youth team', () => {
  const trailer = (id, uid) => Buffer.concat([num(id), num(uid), num(uid)])
  const club = (id, uid) => Buffer.concat([
    Buffer.from([0]), num(1), num(0xffffffff), num(1), num(2), Buffer.alloc(10),
    str('Full ' + id), str('Club ' + id), Buffer.alloc(80), trailer(id, uid),
  ])
  function team(id, uid, parent, type, member, name = '', national = false, competition = 7) {
    const header = Buffer.alloc(30, 255)
    header[0] = 10
    num(competition).copy(header, 5)
    num(123).copy(header, 21)
    return Buffer.concat([
      header, num(456), Buffer.from([1, 0]), num(member), Buffer.alloc(8, 255),
      Buffer.alloc(10), Buffer.from([type === 19 ? 11 : 0, +national, 0, type, 0, 0]), num(parent),
      str(name), Buffer.from([name ? 255 : 0]), str(name), Buffer.alloc(1), trailer(id, uid),
    ])
  }
  const data = (second) => Buffer.concat([
    Buffer.alloc(7), num(3), Buffer.alloc(1), club(0, 9), club(1, 10), club(2, 20),
    Buffer.from([12]), Buffer.alloc(50, 255),
    trailer(50, 90), team(51, 91, 2, 19, 102, 'Club 2 U19'),
    team(52, 10, 1, 100, 101), team(53, 20, 2, 100, 103, '', !second),
    Buffer.alloc(80, 255),
  ])
  const b = data(false)
  const players = [{ eid: 101, clubUid: 10 }, { eid: 102, clubUid: 20 }]
  const { raw, entries } = summaryFixture('Club 2', 20)
  for (const scan of [null, scanner(b)]) {
    const { firstTeams, clubs, teams, managedClub } = clubIndex(b, b.length, 123, scan)
    assert.equal(clubs.get(0)?.name, 'Club 0')
    assert.equal(clubs.get(1)?.uid, 10)
    assert.equal(clubs.get(2)?.uid, 20)
    assert.equal(teams.get(52), clubs.get(1))
    assert.equal(teams.get(51), clubs.get(2))
    assert.equal(teams.has(53), false)
    assert.deepEqual(clubs.get(2).youth, new Set([102]))
    assert.equal(managedClub.uid, 10)
    for (const input of [entries, []]) {
      const team = managedSquad(raw, input, players, firstTeams, null, clubs, managedClub)
      assert.equal(team.location, 'manager')
      assert.equal(team.name, 'Club 1')
      assert.deepEqual(team.first, [players[0]])
      assert.deepEqual(team.club, [players[0]])
    }
  }
  assert.equal(clubIndex(b, b.length, 456).managedClub, null)
  assert.equal(clubIndex(data(true), b.length, 123).managedClub, null)
  const cut = b.length - 80 - team(53, 20, 2, 100, 103).length - 1
  assert.equal(clubIndex(b, cut, 123).teams.has(52), false)
  // A second, competition-less selection must not replace the player's regular team.
  const extra = Buffer.concat([b.subarray(0, cut + 1), team(53, 20, 2, 100, 101, '', false, 0xffffffff)])
  const index = clubIndex(extra, extra.length)
  assert.equal(index.squads.get(101).uid, 10)
  assert.deepEqual(index.firstTeams.get(20), new Set([101]))
})

test('all squads include explicit youth membership without promoting a player on loan', () => {
  const players = [{ eid: 1, clubUid: 10 }, { eid: 2, clubUid: 11, onLoan: true }, { eid: 3, clubUid: 11 }]
  const managed = { uid: 10, name: 'Club', youth: new Set([1, 2]) }
  const team = managedSquad(null, [], players, new Map([[10, new Set([1])]]), null, null, managed)
  assert.deepEqual(team.first, [players[0]])
  assert.deepEqual(team.club, players.slice(0, 2))
})

test('dual roles resolve the club before reading senior IDs, even if the national ID collides', () => {
  const clubs = new Map([
    [1, { uid: 2000260967, name: '深圳青年人', full: '深圳青年人足球俱乐部' }],
    [2, { uid: 55, name: '深圳青年' }],
  ])
  const players = [
    { eid: 1, clubUid: 2000260967, name: 'Player One' },
    { eid: 2, clubUid: 2000260967, name: 'Reserve' },
    { eid: 3, clubUid: 55, name: 'Player One' },
    { eid: 4, clubUid: 99, name: 'Away' },
  ]
  const teams = new Map([[2000260967, new Set([1, 4])], [55, new Set([3])]])
  for (const label of ['深圳青年人 / 中国', '中国／深圳青年人足球俱乐部']) {
    const { raw, entries } = summaryFixture(label, 55)
    const team = managedSquad(raw, entries, players, teams, null, clubs)
    assert.equal(team.clubUid, 2000260967)
    assert.equal(team.name, '深圳青年人')
    assert.equal(team.source, 'ids')
    assert.deepEqual(team.first, [players[0], players[3]])
    assert.deepEqual(team.club, [players[0], players[1], players[3]])
  }
})
test('dual roles recover both pools without a senior vector and never guess between namesakes', () => {
  const { raw, entries } = summaryFixture('深圳青年人 / 中国', 999)
  const players = [
    { clubUid: 10, name: 'Player One' },
    { clubUid: 10, name: 'Reserve' },
    { clubUid: 12, name: 'Twin' },
  ]
  const clubs = new Map([[1, { uid: 10, name: '深圳青年人' }]])
  const read = () => managedSquad(raw, entries, players, new Map(), null, clubs)
  const team = read()
  assert.equal(team.source, 'summary')
  assert.deepEqual(team.first, [players[0]])
  assert.deepEqual(team.missing, ['Twin'])
  assert.deepEqual(team.club, players.slice(0, 2))
  clubs.set(2, { uid: 12, name: '深圳青年人' })
  assert.deepEqual(read().club, [])
  assert.deepEqual(read().first, [])
})
test('preserve literal slashes and use a matching UID to disambiguate club names', () => {
  const clubs = new Map([
    [1, { uid: 10, name: 'A/B' }],
    [2, { uid: 12, name: 'A' }],
    [3, { uid: 13, name: 'A' }],
  ])
  for (const [label, uid, expected] of [['A/B', 12, 10], ['A / Country', 13, 13]]) {
    const { raw, entries } = summaryFixture(label, uid)
    const team = managedSquad(raw, entries, [], new Map(), null, clubs)
    assert.equal(team.clubUid, expected)
  }
})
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
