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
test('all 170 signed gains accumulate unchanged at every level', () => {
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
  assert.equal(pace.values[10].toFixed(1), '25.4')
  assert.equal(pace.values[14].toFixed(1), '35.8')
  assert.equal(pace.values[20].toFixed(1), '48.1')
  const technique = curves.find((c) => c.id === 23)
  assert.deepEqual(knots.map((k) => Number(technique.values[k].toFixed(1))), [0, -1.6, 2.3, -1.4, -2.1, -0.2])
  assert.ok(curves.find((c) => c.id === 36).values[16] > curves.find((c) => c.id === 36).values[20])
  assert.equal(curves.find((c) => c.id === 57).values[20].toFixed(1), '20.5')
  assert.equal(curves.find((c) => c.id === 26).values[20].toFixed(1), '-4.6')
})
test('theoretical extrema, contribution sum and non-model attributes', () => {
  for (const extreme of ['high', 'low']) {
    const a = Array(62).fill(10)
    for (const c of curves) a[c.id] = c.values.indexOf(c[extreme])
    const r = rate(a, true)
    assert.equal(r.score, extreme === 'high' ? 100 : 0)
    assert.ok(Math.abs(r.rows.reduce((n, c) => n + c.points, 0) - r.score) < 1e-8)
    a[25] = 20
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
      }
    }),
    Buffer.alloc(400),
  )
}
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
