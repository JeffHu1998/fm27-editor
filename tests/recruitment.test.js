'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { readContract, findDates, clauses, offer, storedAmount, stamp } = require('../core/contracts')
const { costs, validatePlan } = require('../core/recruitment')
const { Roster } = require('../core/roster')
function date(b, i, day, year = 2026) {
  b.writeUInt16LE(day, i)
  b.writeUInt16LE(year, i + 2)
  return stamp(b, i, true)
}
test('contract date follows repeated rows, sentinel and invalid dates', () => {
  const b = Buffer.alloc(500),
    d = 100,
    t = d + 43 + 29 * 3
  const today = date(b, d + 4, 0x8001)
  const expiry = date(b, d, 181, 2028)
  b.writeUInt32LE(3, d + 14)
  assert.deepEqual(findDates(b, t, 0, today), { d, expiry })
  date(b, d, 0x2a00 + 181, 2028)
  assert.deepEqual(findDates(b, t, 0, today), { d, expiry })
  b.writeUInt32LE(2, d + 14)
  assert.equal(findDates(b, t, 0, today), null)
  b.writeUInt32LE(3, d + 14)
  date(b, d, 1, 1900)
  assert.equal(findDates(b, t, 0, today).expiry, null)
  date(b, d, 366, 2027)
  assert.equal(findDates(b, t, 0, today), null)
})
function contractFixture(current) {
  const b = Buffer.alloc(900), today = date(b, 0, 100)
  const parent = { id: 10, name: 'Parent' }
  const teams = new Map([[1, parent], [2, { id: 20, name: 'Other' }]])
  b.writeUInt32LE(current, 50 - 23)
  let t = 240
  function add(team, start, wage, year = 2027) {
    const d = t - 43
    if (wage != null) {
      b[d - 25] = 3
      b.writeUInt32LE(4, d - 24)
      b.writeUInt32LE(wage, t + 12)
    } else b.writeUInt32LE(0xffffffff, d - 4)
    date(b, d, 181, year)
    date(b, d + 4, 1)
    date(b, t - 24, start)
    date(b, t - 5, 1, 1900)
    b.writeUInt32LE(100, t)
    b.writeUInt32LE(team, t + 4)
    b[t + 16] = 1
    t += 150
  }
  const read = controlled => readContract(b, 100, b.length, 50, teams, today,
    controlled ? new Map([[2, parent]]) : undefined)
  return { add, read }
}
test('renewals use effective start, not join date, position or future terms', () => {
  const { add, read } = contractFixture(1)
  add(1, 20, 500, 2029)
  add(1, 10, 250)
  add(1, 180, 900, 2030)
  assert.equal(read().wage, 500)
  assert.equal(read().contractStart, '2026-01-20')
  assert.equal(read().expiry, '2029-06-30')
})
test('a secondary registration alone has no wage and a controlled B team is not a loan', () => {
  const { add, read } = contractFixture(2)
  add(2, 20, null)
  assert.equal(read().wage, null)
  assert.equal(read().contractStart, null)
  assert.equal(read().expiry, null)
  add(1, 10, 350)
  assert.equal(read().contractStart, '2026-01-10')
  assert.equal(read().onLoan, true)
  assert.equal(read().loanExpiry, '2027-06-30')
  assert.equal(read(true).onLoan, false)
  assert.equal(read(true).wage, 350)
  assert.equal(read(true).loanExpiry, null)
})
test('bonus and conditional clauses stay separate from ordinary release', () => {
  const b = Buffer.alloc(500),
    i = 80
  date(b, i - 15, 1, 1900)
  b.fill(255, i - 11, i - 3)
  b[i] = 4
  for (const [j, type] of [38, 0, 16, 18].entries()) {
    b.writeInt32LE(100 * (j + 1), i + 1 + j * 8)
    b.writeUInt16LE(65535, i + 5 + j * 8)
    b.writeUInt16LE(type, i + 7 + j * 8)
  }
  assert.deepEqual(clauses(b, 0, 200), { release: 200, conditional: 300 })
  b.writeUInt16LE(0, i + 13)
  assert.equal(clauses(b, 0, 200).release, null)
})
test('amount needs matching owner and time, ambiguous quotes rejected', () => {
  const b = Buffer.alloc(500)
  const today = date(b, 8, 160),
    owner = { id: 4 }
  const put = (i, price, id, day) => {
    b[i - 1] = b[i - 2] = 1
    b.writeUInt32LE(price, i)
    b.writeUInt32LE(id, i + 4)
    date(b, i + 8, day)
  }
  const result = () => offer(b, 0, b.length, owner, today - 2, today)
  put(160, 1, 4, 157)
  put(180, 2, 4, 167)
  put(200, 3, 5, 159)
  assert.equal(result(), null)
  put(220, 5, 4, 159)
  put(240, 9, 4, 160)
  assert.deepEqual(result(), { day: today, amount: 9 })
  put(260, 8, 4, 160)
  assert.equal(result().amount, null)
  b.writeUInt32LE(3, 90)
  b.writeUInt32LE(75, 97)
  assert.equal(storedAmount(b, 0), null)
  b.writeUInt16LE(0x070c, 101)
  assert.equal(storedAmount(b, 0), 75)
})
const base = { value: 5000, team: 1, wage: 100, daysLeft: 10, conditional: 2, storedAsk: 3 }
test('budget sources, missing data, loans, expiry and manual zero', () => {
  const listed = { ...base, listed: true, asking: 8000 }
  assert.equal(costs(base).fee, 5000)
  assert.equal(costs(listed).fee, 8000)
  assert.equal(costs({ ...listed, release: 7000 }).fee, 7000)
  assert.equal(costs({ ...listed, release: 7000, daysLeft: null }).fee, 8000)
  assert.equal(costs({ ...listed, wage: null }).cost, null)
  for (const overrides of [
    { value: 0 },
    { value: 300000000 },
    { value: null },
    { onLoan: true },
    { daysLeft: -1 },
    { team: null },
  ]) {
    const p = { ...base, ...overrides }
    assert.equal(costs(p).fee, null)
    assert.equal(costs(p, { fee: 0, weekly: 100, signing: 20, agent: 50 }).cost, 15670)
  }
  for (const fee of [-1, '123', 4.5, Infinity, 2000000001]) assert.throws(() => validatePlan({ fee }))
  assert.equal(validatePlan({}), null)
})
test('transfer status filters distinguish uncertain records from listed and unlisted players', () => {
  const players = ['待确认', '状态未知', '挂牌出售', '可售可租', '未挂牌'].map((status, eid) => ({
    ...base, status, eid, score: 80 - eid, listed: eid === 2 || eid === 3, loanListed: eid === 3,
  }))
  const roster = new Roster(players)
  const ids = transfer => roster.query({ transfer }).rows.map(p => p.eid)
  assert.deepEqual(ids('unknown'), [0, 1])
  assert.deepEqual(ids('listed'), [2, 3])
  assert.deepEqual(ids('loanListed'), [3])
  assert.deepEqual(ids('unlisted'), [4])
})
test('combined filters, missing last, edits and plans invalidate cached ranking independently', () => {
  const players = [1, 2, 3].map((eid) => ({
    ...base,
    eid,
    attrs: new Uint8Array(62).fill(10),
    pos: [],
    score: 50 + eid,
    value: eid === 3 ? null : 5000 * eid,
    listed: eid !== 3,
    asking: eid === 1 ? 4000 : null,
    contractStart: eid === 3 ? null : '2026-01-0' + eid,
    expiry: eid === 3 ? null : '2027-06-0' + eid,
    daysLeft: eid === 3 ? null : eid * 100,
  }))
  const r = new Roster(players)
  const q = { sort: 'fee', desc: false }
  const ids = (q) => r.query(q).rows.map((x) => x.eid)
  assert.deepEqual(ids(q), [1, 2, 3])
  assert.deepEqual(ids({ ...q, desc: true }), [2, 1, 3])
  assert.deepEqual(ids({ sort: 'contractStart' }), [2, 1, 3])
  assert.deepEqual(ids({ sort: 'contractStart', desc: false }), [1, 2, 3])
  assert.deepEqual(ids({ ranges: [{ key: 'contractStart', min: '2026-01-02' }] }), [2])
  assert.deepEqual(ids({ ranges: [{ key: 'contractStart', max: '2026-01-01' }] }), [1])
  assert.deepEqual(ids({ ranges: [
    { key: 'contractStart', min: '2026-01-01', max: '2026-01-02' },
    { key: 'expiry', max: '2027-06-01' },
  ] }), [1])
  assert.deepEqual(ids({ sort: 'expiry' }), [2, 1, 3])
  assert.deepEqual(
    ids({
      transfer: 'ending',
      pricing: 'hasAsk',
      ranges: [{ key: 'expiry', min: '2027-06-01', max: '2027-06-01' }],
    }),
    [1],
  )
  const before = players[1].transferIndex
  const plan = r.plan({ id: 2, values: { fee: 0 } })
  assert.ok(plan.transferIndex >= before)
  assert.deepEqual(ids(q), [2, 1, 3])
  assert.deepEqual(ids({ pricing: 'plans' }), [2])
  assert.equal(r.changes.size, 0)
  assert.equal(r.edit({ id: 2, values: { value: 2600 } }).fee, 0)
  assert.equal(r.plan({ id: 2, values: {} }).fee, 2600)
  assert.equal(r.edit({ id: 2, values: {} }).fee, 10000)
  assert.deepEqual(ids(q), [1, 2, 3])
})
