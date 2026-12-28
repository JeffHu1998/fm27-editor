'use strict'
// Local integration test. No game data is bundled or sent anywhere.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const { open, saveCopy } = require('../core/archive')
const { currency } = require('../core/currency')
const { parse } = require('../core/reader')
const { regeneration } = require('../core/intake')
const { Roster } = require('../core/roster')
const { humanManager, managedSquad, importLists } = require('../core/collections')
const { savedCandidates } = require('../core/candidates')
const dir =
  process.argv[2] ||
  path.join(os.homedir(), 'Documents', 'Sports Interactive', 'Football Manager 27', 'games')
function verify(file, roundtrip) {
  const start = performance.now()
  const raw = fs.readFileSync(path.join(dir, file))
  const { bytes, entries } = open(raw)
  for (const [id, name, low, high] of [[7, '欧元', 0.5, 2], [33, '人民币', 4, 15], [24, '美元', 0.5, 3]]) {
    const unit = currency(bytes, id)
    assert.equal(unit.name, name)
    assert.ok(unit.rate > low && unit.rate < high)
  }
  const manager = humanManager(raw, entries)
  const { players, stats, date, firstTeams, clubs, managedClub, members, intake } =
    parse(bytes, undefined, manager, regeneration(raw, entries))
  console.log('Intake', date, intake.length)
  for (const p of intake) {
    assert.ok(managedClub && !('eid' in p) && !('p' in p))
    assert.ok(p.ca <= p.pa && p.attrs.length === 54 && p.attrs.every(v => v >= 1 && v <= 20))
  }
  const roster = new Roster(players, bytes)
  const female = roster.query({ gender: 'female' })
  const male = roster.query({ gender: 'male' })
  assert.equal(female.count + male.count, players.length)
  assert.equal(female.count, players.filter((p) => p.gender === 'female').length)
  assert.ok(female.rows.every((p) => p.gender === 'female'))
  assert.ok(male.rows.every((p) => p.gender === 'male'))
  console.log('Gender', file, female.count, male.count)
  const groups = savedCandidates(raw, entries, roster.byId)
  for (const { info, members } of groups) {
    roster.setPool(info.pool, members)
    assert.equal(roster.query({ pool: info.pool }).count, info.matched)
    console.log('Candidates', file, info.name, info.matched, info.total)
  }
  assert.equal(new Set(groups.map((g) => g.info.pool)).size, groups.length)
  const combined = groups.find((g) => g.info.combined)
  if (combined) {
    const unique = new Set(groups.filter((g) => !g.info.combined).flatMap((g) => g.members))
    assert.deepEqual(new Set(combined.members), unique)
    assert.equal(combined.members.length, unique.size)
  }
  const squad = managedSquad(raw, entries, players, firstTeams, null, clubs, managedClub)
  if (squad) {
    console.log('Team', file, squad.name, squad.first.length, squad.total, squad.club.length, squad.location)
    assert.equal(squad.first.length + squad.missing.length, squad.total)
    assert.equal(new Set(squad.first.map(p => p.eid)).size, squad.first.length)
    if (squad.source === 'ids') {
      assert.ok(squad.first.every(p => firstTeams.get(squad.clubUid).has(p.eid)))
      assert.deepEqual(squad.missing, [...firstTeams.get(squad.clubUid)].filter(id => !roster.byId.has(id)).map(id => 'EID ' + id))
    }
    assert.ok(squad.first.every((p) => squad.club.includes(p)))
    if (managedClub?.roster) {
      const absent = [...managedClub.roster].filter(id => !roster.byId.has(id))
      assert.deepEqual(squad.clubMissing, absent.map(id => 'EID ' + id))
      const included = new Set(squad.club.map(p => p.eid))
      for (const eid of managedClub.roster) if (roster.byId.has(eid)) assert.ok(included.has(eid))
    }
    roster.setPool('squad', squad.first)
    assert.equal(roster.query({ pool: 'squad' }).count, squad.first.length)
    roster.setPool('club', squad.club)
    assert.equal(roster.query({ pool: 'club' }).count, squad.club.length)
  }
  const list = process.argv[3]
  if (list) {
    const { members, info } = importLists([list], players)
    roster.setPool('shortlist', members)
    assert.equal(roster.query({ pool: 'shortlist' }).count, members.length)
    assert.ok(info.matched <= info.total)
  }
  const week = Date.parse(date)
  for (const p of players) {
    const current = bytes.readUInt32LE(p.p - 23)
    if (members && current !== 0xffffffff) assert.ok(members.get(current)?.has(p.eid))
    if (p.asking != null) {
      assert.ok(p.listed && p.owner && p.offerDate >= p.listedSince)
      assert.ok(Date.parse(p.offerDate) <= week + 6 * 86400000)
    }
    if (p.contractStart) assert.ok(Date.parse(p.contractStart) <= week)
    if (p.expiry) assert.equal(p.daysLeft, (Date.parse(p.expiry) - week) / 86400000)
    if (p.onLoan || p.daysLeft < 0) assert.equal(p.fee, null)
    if (p.loanExpiry) assert.ok(p.onLoan)
    if (p.fee == null || p.wage == null) assert.equal(p.cost, null)
    else assert.equal(p.cost, p.fee + 156 * p.wage)
    for (const [amount, index] of [
      [p.fee, p.transferIndex],
      [p.cost, p.costIndex],
    ]) {
      if (amount == null) assert.equal(index, null)
      else assert.ok(Number.isFinite(index) && index >= 0 && index <= 100)
    }
  }
  console.log(
    'expiry/listed/ask/release/fee/cost',
    ...['expiry', 'listed', 'asking', 'release', 'fee', 'cost'].map(
      (k) => players.filter((p) => p[k]).length,
    ),
  )
  assert.ok(
    players.every((p) =>
      p.value == null || p.value === 300000000
        ? p.bargain == null
        : Number.isFinite(p.bargain) && p.bargain >= 0 && p.bargain <= 100,
    ),
  )
  const t = performance.now()
  const top = roster.query({})
  const queryTime = performance.now()
  const match = roster.query({
    position: '12',
    ranges: [
      { key: 'a38', min: 16 },
      { key: 'age', max: 28 },
      { key: 'value', max: 50000000 },
    ],
  })
  console.log(
    file,
    date,
    players.length + '/' + stats.blocks,
    'load',
    Math.round(t - start),
    'ms rank',
    Math.round(queryTime - t),
    'ms filter',
    Math.round(performance.now() - queryTime),
    'ms results',
    match.count,
  )
  assert.ok(top.count > 0)
  assert.ok(
    players.every(
      (p) =>
        p.used === (p.best === 0 ? 10 : 34) &&
        (p.best === 0 ? p.rawScore === null : Number.isFinite(p.rawScore) && p.rawScore >= 0 && p.rawScore <= 374.5) &&
        p.score >= 0 &&
        p.score <= 100 &&
        p.attrs.every((v) => v > 0 && v <= 20),
    ),
  )
  const keepers = players.filter((p) => p.best === 0)
  if (keepers.length) {
    const keeper = keepers[0]
    const detail = roster.detail(keeper.eid)
    assert.equal(detail.rating.rows.length, 10)
    assert.equal(detail.rating.score, keeper.score)
    assert.equal(
      roster.preview({ id: keeper.eid, attrs: keeper.attrs, value: keeper.value }).score,
      keeper.score,
    )
    console.log('GK', keepers.length)
  }
  if (!roundtrip) return
  const extended = squad?.club.find(p => bytes.readUInt32LE(p.p - 54) !== bytes.readUInt32LE(p.p - 50))
  const player = extended || players.find(p => p.value != null && p.best !== 0) || players[0]
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fm27-check-'))
  const target = path.join(temp, 'roundtrip.fm')
  try {
    const values = Object.fromEntries([...player.attrs].map((v, i) => ['a' + i, v === 20 ? 1 : v + 1]))
    if (player.value != null) values.value = player.value === 123456 ? 0 : 123456
    roster.edit({ id: player.eid, values })
    const other = keepers.find(p => p !== player)
    if (other) roster.edit({ id: other.eid, values: { a21: other.attrs[21] === 20 ? 1 : 20 } })
    const changed = roster.patched()
    const expected = Buffer.from(bytes)
    for (let i = 0; i < 54; i++) expected[player.p + i] = values['a' + i] * 5
    for (let i = 54; i < 62; i++) expected[player.hidden + i - 54] = values['a' + i]
    if (player.value != null) expected.writeUInt32LE(values.value, player.p + 54)
    if (other) expected[other.p + 21] = other.attrs[21] * 5
    assert.ok(changed.equals(expected))
    saveCopy(raw, changed, target)
    const copy = fs.readFileSync(target)
    const reopened = open(copy)
    assert.ok(reopened.bytes.equals(changed))
    assert.equal(reopened.entries.length, entries.length)
    reopened.entries.forEach((x, i) => {
      const old = entries[i]
      assert.equal(x.name, old.name)
      if (x.name !== 'game_db.dat')
        assert.ok(
          copy
            .subarray(x.start, x.start + x.length)
            .equals(raw.subarray(old.start, old.start + old.length)),
        )
    })
    const { players: reloaded, intake: preview } = parse(reopened.bytes, undefined, manager, regeneration(copy, reopened.entries))
    assert.deepEqual(preview, intake)
    assert.equal(reloaded.length, players.length)
    const after = reloaded.find((p) => p.eid === player.eid)
    assert.deepEqual(after.attrs, player.attrs)
    assert.equal(after.value, player.value)
    if (other) assert.deepEqual(reloaded.find(p => p.eid === other.eid).attrs, other.attrs)
    assert.equal(after.attrs[38], values.a38)
    assert.equal(after.attrs[57], values.a57)
    assert.equal(after.score, roster.detail(player.eid).score)
    assert.equal(after.rawScore, roster.detail(player.eid).rawScore)
    for (const key of ['uid', 'gender', 'name', 'clubUid', 'owner', 'contractStart', 'expiry', 'release', 'asking', 'status', 'wage', 'storedAsk'])
      assert.equal(after[key], player[key])
    assert.ok(fs.readFileSync(path.join(dir, file)).equals(raw))
    console.log('Round trip OK.', entries.length, 'members')
  } finally {
    if (fs.existsSync(target)) fs.unlinkSync(target)
    fs.rmdirSync(temp)
  }
}
const files = fs.readdirSync(dir).filter((x) => /\.fm$/i.test(x))
assert.ok(files.length)
files.forEach((file, i) => {
  verify(file, i === 0)
  global.gc?.()
})
