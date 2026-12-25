'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { keeperIds, rate } = require('../core/ratings')
const { names } = require('../core/schema')
const { Roster } = require('../core/roster')

test('position filters separate rating groups even for players proficient in both', () => {
  const players = [0, 13, 14].map((best, i) => {
    const pos = Array(15).fill(1)
    pos[0] = 16
    pos[4] = 15
    pos[13] = 14
    pos[best] = 20
    return { eid: i + 1, best, pos, score: 70, value: 1000 }
  })
  const roster = new Roster(players)
  const matching = position => roster.query({ position }).rows.map(p => p.eid)
  assert.deepEqual(matching('outfield'), [2, 3])
  assert.deepEqual(matching('0'), [1])
  assert.deepEqual(matching('4'), [2, 3])
  assert.deepEqual(matching('13'), [2])
  assert.deepEqual(matching('14'), [3])
})

// Independently transcribed from the image's Δ column (tenths of a point).
const strengths = [116, 100, 41, 39, 36, 24, 24, 23, 22, 22]
test('GK: all ten printed strengths are proportional and strictly increasing at every level', () => {
  assert.equal(
    keeperIds.map((id) => names[id]).join(' '),
    '反应 灵活 掌控禁区 大脚开球 制空能力 预判 团队合作 传球 勇敢 镇定',
  )
  for (const [i, id] of keeperIds.entries()) {
    const attrs = Array(62).fill(12)
    for (let level = 1; level < 20; level++) {
      attrs[id] = level
      const before = rate(attrs, false, 0).score
      attrs[id]++
      const after = rate(attrs, true, 0)
      const row = after.rows[i]
      assert.equal(after.strengthSum, 44.7)
      assert.equal(row.strength, strengths[i] / 10)
      assert.equal(row.weight, strengths[i] / 447)
      assert.ok(after.score > before, names[id])
      assert.equal(after.score, Math.round(600 + ((level + 1 - 12) * 50 * strengths[i]) / 447) / 10)
    }
  }
})
test('GK: only the ten weighted attributes determine the final score', () => {
  for (const [levels, expected] of [
    [[14, 15, 7, 9, 6, 11, 10, 10, 8, 5], 55.9],
    [[19, 12, 16, 16, 15, 18, 16, 15, 14, 13], 78.1],
  ]) {
    for (const background of [1, 8, 12, 20]) {
      const attrs = Array(62).fill(background)
      keeperIds.forEach((id, index) => (attrs[id] = levels[index]))
      const result = rate(attrs, true, 0)
      assert.equal(result.score, expected)
      assert.equal(result.rows.length, 10)
      assert.equal(Math.round(result.weightedMean * 50) / 10, expected)
      assert.equal(Math.round(result.rows.reduce((s, c) => s + c.points, 0) * 10) / 10, expected)
    }
  }
})
test('GK: equal levels scale to 100 at 20', () => {
  for (let level = 1; level <= 20; level++) {
    const result = rate(Array(62).fill(level), true, 0)
    assert.equal(result.used, 10)
    assert.equal(result.score, level * 5)
  }
})
test('GK preview, score filter, ranking, value indices and restoration agree, outfield ignores reflexes', () => {
  const players = [0, 12].map((best, i) => {
    const attrs = new Uint8Array(62).fill(12)
    return {
      eid: i + 1,
      best,
      attrs,
      pos: [],
      team: 1,
      wage: 5000,
      value: 1e6,
      score: rate(attrs, false, best).score,
    }
  })
  const roster = new Roster(players)
  const initial = roster.detail(1)
  const attrs = initial.attrs.slice()
  attrs[21] = 20
  const preview = roster.preview({ id: 1, attrs, value: initial.value })
  const changed = roster.edit({ id: 1, values: { a21: 20 } })
  assert.ok(changed.score > initial.score)
  assert.equal(changed.score, preview.score)
  assert.equal(changed.rating.score, preview.score)
  assert.equal(changed.bargain, preview.bargain)
  assert.equal(changed.transferIndex, changed.bargain)
  assert.equal(changed.costIndex, changed.bargain)
  const q = { sort: 'score', ranges: [{ key: 'score', min: changed.score }] }
  assert.ok(roster.query(q).rows.some((p) => p.eid === 1))
  assert.equal(roster.edit({ id: 1, values: {} }).score, initial.score)
  assert.ok(!roster.query(q).rows.some((p) => p.eid === 1))
  const outfield = roster.detail(2)
  assert.equal(outfield.rating.used, 34)
  assert.equal(roster.edit({ id: 2, values: { a21: 20 } }).score, outfield.score)
})
