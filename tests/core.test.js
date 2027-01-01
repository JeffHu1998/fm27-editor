'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { curves, rate, knots } = require('../core/ratings')
const { names, groups } = require('../core/schema')
const { Roster } = require('../core/roster')
const { personGender } = require('../core/reader')
const { ValueIndex } = require('../core/value-index')
const { open } = require('../core/archive')

test('62 named attributes, each shown once', () => {
  assert.equal(names.length, 62)
  assert.deepEqual(
    Object.values(groups)
      .flat()
      .sort((a, b) => a - b),
    names.map((x, i) => i),
  )
})
test('v20261225 accumulates all 170 gains at every level', () => {
  assert.equal(new Set(curves.map((c) => c.id)).size, 34)
  assert.deepEqual(knots, [1, 4, 8, 12, 16, 20])
  for (const c of curves) {
    assert.equal(c.values[1], 0)
    assert.equal(c.deltas.length, 5)
    let cumulative = 0
    for (const [i, gain] of c.deltas.entries()) {
      const width = knots[i + 1] - knots[i]
      for (let k = 1; k <= width; k++) {
        const expected = cumulative + gain * k / width
        assert.ok(Math.abs(c.values[knots[i] + k] - expected) < 1e-10, names[c.id])
      }
      cumulative += gain
    }
  }
  const pace = curves.find((c) => c.id === 38)
  assert.deepEqual([1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 20].map(n => pace.values[n]),
    [0, 16/3, 32/3, 16, 19.5, 23, 33, 36, 39, 42, 63])
  assert.equal(curves.filter(c => c.high > 0).length, 23)
  assert.deepEqual(curves.filter(c => !c.high).map(c => c.id), [28, 7, 5, 23, 20, 6, 43, 45, 26, 9, 0])
  assert.deepEqual(knots.map(n => rate(Array(62).fill(n)).rawScore), [0, 126, 206, 270.5, 325, 374.5])
  assert.equal(curves.find(c => c.id === 57).values[4], 18.5)
})
test('weak foot is symmetric, score is rounded once and keepers have no worksheet score', () => {
  const a = Array(62).fill(1)
  a[24] = 20
  a[25] = 8
  a[38] = 2
  assert.equal(rate(a).rawScore, 8.83)
  const r = rate(a, true)
  assert.equal(r.rows.find(row => row.weakFoot).level, 8)
  assert.equal(r.score, 2.4)
  a[24] = 8
  a[25] = 20
  assert.deepEqual(rate(a, true), r)
  a[25] = 8
  assert.equal(rate(a).rawScore, r.rawScore)
  assert.equal(rate(a, true, 0).rawScore, null)
  a.fill(1)
  a[38] = 2
  a[34] = 2
  assert.equal(rate(a).rawScore, 9.67)
})
test('theoretical extrema, contribution sum and non-model attributes', () => {
  for (const extreme of ['high', 'low']) {
    const a = Array(62).fill(10)
    for (const c of curves) a[c.id] = c.values.indexOf(c[extreme])
    a[25] = 20
    const r = rate(a, true)
    assert.equal(r.score, extreme === 'high' ? 100 : 0)
    assert.ok(Math.abs(r.rows.reduce((n, c) => n + c.points, 0) - r.score) < 1e-8)
    a[40] = 20
    assert.equal(rate(a).score, r.score)
  }
})
function sample() {
  return new Roster(
    [1, 2, 3].map((id) => {
      const attrs = new Uint8Array(62).fill(10)
      attrs[38] = 12 + id
      return {
        eid: id,
        attrs,
        p: 100 * id,
        hidden: 100 * id + 66,
        pos: [0, 14 + id],
        name: 'Test ' + id,
        club: '甲',
        nation: '中国',
        search: 'test ' + id + ' 甲 中国',
        age: 18 + id,
        gender: id === 2 ? 'male' : 'female',
        value: id === 2 ? null : 100000 * id,
        score: rate(attrs).score,
        rawScore: rate(attrs).rawScore,
      }
    }),
    Buffer.alloc(400),
  )
}
test('worksheet sorting and filters use updated raw scores after edits, rescore and reset', () => {
  const roster = sample()
  const before = roster.detail(3)
  const q = { sort: 'rawScore', ranges: [{ key: 'rawScore', min: before.rawScore }] }
  assert.deepEqual(roster.query(q).rows.map(p => p.eid), [3])
  const attrs = [...before.attrs]
  attrs[25] = 1
  const preview = roster.preview({ id: 3, attrs, value: before.value })
  const edited = roster.edit({ id: 3, values: { a25: 1 } })
  assert.equal(edited.rawScore, preview.rawScore)
  assert.ok(edited.rawScore < before.rawScore)
  assert.equal(roster.query(q).count, 0)
  roster.rescore({ custom: [{ id: 'other', scope: 'field', mode: 'linear', name: '试用', rows: [[25, 1]] }],
    active: { field: 'other' } })
  assert.equal(roster.detail(3).score, 5)
  assert.equal(roster.detail(3).rawScore, edited.rawScore)
  assert.equal(roster.edit({ id: 3, values: {} }).rawScore, before.rawScore)
  assert.equal(roster.query(q).count, 1)
})
test('FM27 gender ignores unrelated person flags and adjacent bytes', () => {
  const bytes = Buffer.alloc(24, 0xff)
  for (const flags of [0, 2, 0x42, 0xef]) {
    bytes[9] = flags
    assert.equal(personGender(bytes, 16), 'male')
    bytes[9] |= 0x10
    assert.equal(personGender(bytes, 16), 'female')
  }
})
test('gender combines with age, position and pools, and clears without stale results', () => {
  const r = sample()
  assert.equal(r.query({}).count, 3)
  assert.equal(r.query({ gender: 'female' }).count, 2)
  assert.equal(r.detail(1).gender, 'female')
  const q = { gender: 'female', position: '1', ranges: [{ key: 'age', max: 19 }] }
  assert.deepEqual(r.query(q).rows.map((p) => p.eid), [1])
  r.setPool('shortlist', r.players.slice(1))
  assert.equal(r.query({ ...q, pool: 'shortlist' }).count, 0)
  assert.deepEqual(r.query({ pool: 'shortlist', gender: 'female' }).rows.map((p) => p.eid), [3])
  assert.deepEqual(r.query({ gender: 'male' }).rows.map((p) => p.eid), [2])
  assert.equal(r.query({ gender: '' }).count, 3)
  assert.throws(() => r.query({ gender: 'invalid' }), /性别/)
})
test('inclusive combined ranges, missing values, sorting and edits', () => {
  const r = sample()
  const q = {
    text: 'TEST 甲',
    position: '1',
    ranges: [
      { key: 'value', max: 300000 },
      { key: 'a38', min: 15 },
    ],
  }
  assert.deepEqual(
    r.query(q).rows.map((p) => p.eid),
    [3],
  )
  assert.equal(r.query({ sort: 'value', desc: false }).rows.at(-1).eid, 2)
  assert.throws(() => r.edit({ id: 3, values: { a1: 21 } }))
  assert.throws(() => r.edit({ id: 3, values: { a1: 0 } }))
  const before = r.detail(3)
  r.edit({ id: 3, values: { a38: 7, a57: 19, value: 230000 } })
  assert.equal(r.query(q).count, 0)
  assert.equal(r.query({ edited: true }).count, 1)
  assert.ok(r.detail(3).score < before.score)
  const copy = r.patched()
  assert.equal(copy[338], 35)
  assert.equal(copy[369], 19)
  assert.equal(copy.readUInt32LE(354), 230000)
  assert.equal(r.bytes[338], 0)
  r.edit({ id: 3, values: {} })
  assert.equal(r.detail(3).score, before.score)
  assert.equal(r.query(q).count, 1)
})
test('unrecognized files fail closed', () => assert.throws(() => open(Buffer.alloc(300)), /FM27/))
test('value index handles sparse price bands, ties, zero and unavailable prices', () => {
  const market = new ValueIndex([
    ...Array.from({ length: 25 }, () => ({ score: 50, value: 1000 })),
    ...Array.from({ length: 25 }, () => ({ score: 70, value: 1000000 })),
    ...Array.from({ length: 25 }, () => ({ score: 40, value: 300000000 })),
    { score: 99, value: 8000 },
  ])
  assert.equal(market.evaluate(60, 0).benchmark, 50)
  assert.equal(market.evaluate(60, 300000000).benchmark, null)
  assert.equal(market.evaluate(60, 299999999).benchmark, 70)
  assert.equal(market.evaluate(60, null).bargain, null)
  assert.ok(market.evaluate(60, 1000).bargain > market.evaluate(60, 1000000).bargain)
  assert.ok(market.evaluate(70, 10000).bargain > market.evaluate(50, 10000).bargain)
  assert.equal(new ValueIndex([{ score: 50, value: 0 }]).evaluate(50, 0).bargain, null)
  const tied = new ValueIndex([{ score: 60, value: 500 }, { score: 60, value: 500 }])
  assert.equal(tied.evaluate(60, 500).bargain, 50)
})
test('value index supports both sort directions, ranges and stable edit previews', () => {
  const r = sample()
  const first = r.detail(1), other = r.detail(3)
  for (const desc of [true, false]) {
    const { rows } = r.query({ sort: 'bargain', desc })
    assert.equal(rows.at(-1).bargain, null)
    const change = rows[1].bargain - rows[0].bargain
    assert.ok(desc ? change <= 0 : change >= 0)
  }
  const q = { ranges: [{ key: 'bargain', min: first.bargain, max: first.bargain }, { key: 'age', max: 19 }] }
  assert.equal(r.query(q).count, 1)
  const preview = r.preview({ attrs: first.attrs, value: 300000000 })
  const edited = r.edit({ id: 1, values: { value: 300000000 } })
  assert.equal(edited.bargain, preview.bargain)
  assert.equal(edited.bargain, null)
  assert.equal(edited.value, 300000000)
  assert.equal(r.query({ ranges: [{ key: 'value', min: 300000000 }] }).count, 0)
  assert.equal(r.query(q).count, 0)
  assert.equal(r.detail(3).bargain, other.bargain)
  assert.equal(r.edit({ id: 1, values: {} }).bargain, first.bargain)
  assert.equal(r.query(q).count, 1)
})

test('regular player allocation uses stored CA, retains pins and matches the written fifths after repeated edits', () => {
  const { model } = require('../core/ability')
  for (const best of [0, 3, 7, 12]) {
    const r = sample(), p = r.byId.get(3)
    p.ca = 112
    p.pa = 164
    p.best = best
    p.pos = Array(15).fill(1)
    p.pos[best] = 20
    p.attrs[24] = 20
    for (let i = 0; i < 54; i++) r.bytes[p.p + i] = Math.min(100, p.attrs[i] * 5 + 2)
    r.bytes.fill(10, p.hidden, p.hidden + 8)
    const before = r.detail(3)
    const first = r.allocate({ id: 3, ca: 200 })
    assert.ok(Math.abs(first.rca - p.ca) <= 1)
    assert.equal(Object.keys(first.attrs).length, 47)
    assert.deepEqual(r.detail(3), before)
    const applied = r.edit({ id: 3, values: first.attrs })
    const levels = [...applied.attrs]
    levels[38] = 17
    levels[58] = 19
    const next = r.allocate({ id: 3, levels, locked: [24, 25, 38, 58], reserve: 5 })
    assert.ok(Math.abs(next.rca - 107) <= 1)
    assert.equal(next.attrs.a38, undefined)
    assert.equal(next.attrs.a58, undefined)
    assert.ok(next.attrs.a61 >= 1 && next.attrs.a61 <= 20)
    const result = r.edit({ id: 3, values: { ...next.attrs, a38: 17, a58: 19 } })
    const bytes = r.patched()
    assert.equal(bytes[p.hidden + 4], 19)
    assert.equal(bytes[p.p + 38], 85)
    assert.equal(bytes[p.p + 25], 52)
    assert.equal(model(p.pos).estimate(bytes.subarray(p.p, p.p + 54)), next.rca)
    assert.equal(r.preview({ id: 3, attrs: result.attrs, value: p.value, withBudget: true }).rca, next.rca)
    for (const key of ['ca', 'pa', 'value']) assert.equal(result[key], before[key])
    assert.deepEqual(r.edit({ id: 3, values: {} }).attrs, before.attrs)
  }
})

test('regular player allocation rejects invalid requests without staging changes', () => {
  const r = sample()
  r.byId.get(1).ca = 100
  for (const q of [{ id: 99 }, { id: 1, levels: Array(54).fill(10) },
    { id: 1, locked: [62] }, { id: 1, reserve: 100 }, { id: 1, locked: Array.from({ length: 62 }, (_, i) => i) }])
    assert.throws(() => r.allocate(q))
  assert.equal(r.changes.size, 0)
})
