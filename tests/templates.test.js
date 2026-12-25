'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { compile, defaults, rate, validateSettings } = require('../core/ratings')
const { Roster } = require('../core/roster')
const { readSettings, writeSettings } = require('../core/settings')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const model = { scope: 'field', id: 'trial', name: '试用', mode: 'linear', rows: [[1, 1], [61, 1.5]] }
const config = { active: { field: model.id }, custom: [model] }
test('templates keep the original curve and keeper calculation on copy', () => {
  for (const base of defaults) {
    const copy = { ...base, name: '副本', id: 'copy' }
    const next = compile({ active: { [base.scope]: 'copy' }, custom: [copy] })
    for (const best of [0, 12]) {
      for (let n = 0; n < 20; n++) {
        const attrs = Array.from({ length: 62 }, (_, i) => 1 + (i + n) % 20)
        assert.equal(next(attrs, true, best).score, rate(attrs, true, best).score)
      }
    }
  }
  const attrs = Array(62).fill(12)
  const curve = compile({ ...config, custom: [{ ...model, mode: 'curve', rows: [[38, 2]] }] })
  assert.equal(curve(attrs, true, 1).rows[0].deltas[0], 18.4)
})
test('settings reject invalid weights, fields, duplicate names and incompatible scopes', () => {
  for (const rows of [[], [[1, 0]], [[1, Infinity]], [[2, 1.01]], [[62, 1]], [[1, 2], [1, 3]]])
    assert.throws(() => validateSettings({ custom: [{ ...model, rows }] }))
  assert.throws(() => validateSettings({ custom: [model, { ...model, id: 'other' }] }))
  assert.throws(() => validateSettings({ active: { field: 'keeper' } }))
  assert.throws(() => validateSettings({ custom: [{ ...model, mode: 'curve' }] }))
})
test('settings persist without game data and invalid config does not get overwritten', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm27-settings-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'settings.json')
  assert.equal(readSettings(file).autoUpdate, false)
  writeSettings(file, { ...config, autoUpdate: true, path: 'private.fm' })
  assert.deepEqual(readSettings(file), { ...validateSettings(config), autoUpdate: true })
  fs.writeFileSync(file, 'bad data')
  assert.throws(() => readSettings(file))
  assert.equal(fs.readFileSync(file, 'utf8'), 'bad data')
})
test('rescore retains edits, pools and manual costs while resetting baselines to original values', () => {
  function roster() {
    const players = [1, 2, 3].map(eid => {
      const attrs = new Uint8Array(62).fill(10)
      attrs[1] = eid * 5
      const best = eid === 1 ? 0 : 1
      return { eid, attrs, best, pos: best ? [1, 20] : [20, 16], score: rate(attrs, false, best).score,
        team: 1, wage: 100, value: 5000 * eid, p: eid * 100, hidden: eid * 100 + 60 }
    })
    return new Roster(players, Buffer.alloc(400))
  }
  const r = roster(), base = roster()
  r.setPool('team', r.players.slice(0, 2))
  assert.deepEqual(r.query({ position: 'outfield' }).rows.map(x => x.eid).sort(), [2, 3])
  assert.equal(r.query({ position: '1' }).count, 2)
  const values = { a1: 20, a61: 5, value: 0 }
  r.edit({ id: 2, values })
  r.plan({ id: 2, values: { fee: 4000, signing: 60 } })
  const patch = r.patched()
  r.rescore(config)
  base.rescore(config)
  base.edit({ id: 2, values })
  base.plan({ id: 2, values: { fee: 4000, signing: 60 } })
  assert.deepEqual(r.detail(2), base.detail(2))
  assert.deepEqual(r.detail(3), base.detail(3))
  assert.ok(r.patched().equals(patch))
  assert.equal(r.detail(2).score, 55)
  assert.equal(r.query({ pool: 'team', edited: true }).count, 1)
  assert.equal(r.edit({ id: 2, values: {} }).score, 50)
  assert.equal(r.detail(2).fee, 4000)
  r.rescore({})
  assert.equal(r.detail(2).rating.used, 34)
})
test('out-of-range original prices and unedited fractional attribute bytes survive editing', () => {
  const attrs = new Uint8Array(62).fill(12)
  const p = { eid: 1, attrs, pos: [], score: rate(attrs).score, value: 400000000, p: 1, hidden: 90 }
  const r = new Roster([p], Buffer.alloc(100, 58))
  r.edit({ id: 1, values: { a0: 12, a1: 15, value: p.value } })
  assert.equal(r.patched()[1], 58)
  assert.equal(r.patched()[2], 75)
  assert.throws(() => r.edit({ id: 1, values: { value: 400000001 } }))
  p.hidden = 99
  r.edit({ id: 1, values: { a61: 19 } })
  assert.throws(() => r.patched())
})

test('v20261225 copies use weak foot while legacy copies keep their original gains and left foot', () => {
  const { curves } = require('../core/ratings')
  const field = defaults.find(m => m.id === 'field')
  assert.equal(field.rows.length, 34)
  assert.deepEqual(field.rows[0], [38, 1, [16, 14, 12, 11, 10]])
  assert.deepEqual(field.rows, curves.map(c => [c.id, 1, c.deltas]))
  const legacy = { ...model, mode: 'curve', rows: field.rows.map(([i, w]) => [i, w]) }
  const saved = validateSettings({ custom: [legacy] }).custom[0]
  assert.deepEqual(saved.rows[0], [38, 1, [9.2, 9.9, 12.6, 8.2, 8.2]])
  const attrs = new Uint8Array(62).fill(10)
  attrs[25] = 1
  const old = compile({ ...config, custom: [saved] })
  assert.equal(old(attrs, true).rows.find(r => r.id === 24).level, 10)
  assert.equal(rate(attrs, true).rows.find(r => r.id === 24).level, 1)
  const next = compile({ ...config, custom: [legacy] })
  for (const c of curves) {
    for (let n = 1; n <= 20; n++) {
      attrs[c.id] = n
      assert.equal(next(attrs, false, 12).score, old(attrs, false, 12).score)
    }
  }
})
test('field copies use their own five signed gains and leave the original untouched', () => {
  const custom = { ...model, mode: 'curve', rows: [[38, 2, [-3, 1, 1, 1, 1]]] }
  const copied = compile({ ...config, custom: [custom] })
  const attrs = Array(62).fill(4)
  assert.equal(copied(attrs, false, 12).score, 0)
  attrs[38] = 12
  assert.equal(copied(attrs, true, 12).score, 50)
  assert.deepEqual(copied(attrs, true, 12).rows[0].deltas, [-6, 2, 2, 2, 2])
  assert.deepEqual(rate(attrs, true, 12).rows[0].deltas, [16, 14, 12, 11, 10])
  for (const gains of [[], [0,0,0,0,0], [100.1,0,0,0,0], [null,1,2,3,4], [1,2,3,4,5.15]])
    assert.throws(() => compile({ ...config, custom: [{ ...custom, rows: [[38, 1, gains]] }] }))
})
