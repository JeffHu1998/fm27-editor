'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { findDates, clauses, offer, storedAmount, stamp } = require('../core/contracts')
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
    b.writeUInt32LE(id + 1, i + 4)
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
    expiry: eid === 3 ? null : '2027-06-0' + eid,
    daysLeft: eid === 3 ? null : eid * 100,
  }))
  const r = new Roster(players)
  const q = { sort: 'fee', desc: false }
  const ids = (q) => r.query(q).rows.map((x) => x.eid)
  assert.deepEqual(ids(q), [1, 2, 3])
  assert.deepEqual(ids({ ...q, desc: true }), [2, 1, 3])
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
