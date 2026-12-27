'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const { preference, currency } = require('../core/currency')
const { validateSettings } = require('../core/ratings')
const { readSettings, writeSettings } = require('../core/settings')

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-display-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
function table(rate) {
  const int = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }
  const str = s => Buffer.concat([int(Buffer.byteLength(s)), Buffer.from(s)])
  const row = (i, id, name, symbol, units) => {
    const current = Buffer.alloc(4)
    current.writeFloatLE(units)
    return Buffer.concat([str(name), str(''), str(''), str(symbol), current, int(1),
      Buffer.alloc(7), int(i), int(id), int(id), Buffer.alloc(1)])
  }
  return Buffer.concat([int(4), Buffer.alloc(2), row(0, 2, 'Albanian Lek', 'Lek', 100),
    row(1, 17, 'Chinese Yuan', '￥', 9), row(2, 28, 'Euro', '€', rate),
    row(3, 87, 'United States Dollar', '$', 1.375)])
}

test('FM selects the unit, each save supplies the current rate, independent of the format preference', t => {
  const root = temp(t)
  const prefs = path.join(root, 'Sports Interactive', 'Football Manager 27', 'Preferences')
  for (const version of [6, 10]) {
    const dir = path.join(prefs, 'version ' + version)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'currency.xml'), '<integer id="value" value="0"/>')
    fs.writeFileSync(path.join(dir, 'selected_currency.xml'),
      '<record><integer id="value" value="' + (version === 6 ? 33 : 7) + '"/></record>')
  }
  assert.equal(preference(root), 7)
  assert.deepEqual(currency(table(1.25), preference(root)), { name: '欧元', symbol: '€', rate: 1.25 })
  assert.equal(currency(table(1.125), 7).rate, 1.125)
  assert.equal(currency(table(1.25), 33).rate, 9)
  assert.equal(currency(table(1.25), 24).rate, 1.375)
  assert.deepEqual(currency(Buffer.alloc(0), 0), { name: '英镑', symbol: '£', rate: 1 })
  fs.writeFileSync(path.join(prefs, 'version 10/selected_currency.xml'), 'broken')
  assert.equal(preference(root), undefined)
})

test('unsupported or corrupt currency data visibly falls back to unconverted pounds', () => {
  const wrongUid = table(1.25)
  wrongUid.writeUInt32LE(29, wrongUid.indexOf(Buffer.from([28, 0, 0, 0, 28])))
  for (const b of [Buffer.alloc(0), wrongUid, table(NaN), table(0), table(-1), table(Infinity), table(1).subarray(0, 70)])
    assert.deepEqual(currency(b, 7), { name: '英镑', symbol: '£', rate: 1, fallback: true })
  assert.ok(currency(table(1.25), 999).fallback)
})

function display(rate, scoreMode = 'rawScore', position = 'outfield') {
  const src = fs.readFileSync(require.resolve('../ui/display'), 'utf8')
  return vm.runInNewContext(src +
    '\n;({ localAmount, storedAmount, storedLimit, exact, money, valuation, scoreText, scoreKey })', {
    meta: { currency: { rate, symbol: '€' } }, num: v => v.toLocaleString('zh-CN'),
    schema: { settings: { scoreMode } }, $: () => ({ value: position }),
  })
}
test('display and inclusive price and wage filters agree, preserving untouched integer amounts', () => {
  for (const rate of [1, 1.25, 1.1641011238098145, 0.417, 9.05, 35177.0586]) {
    const ui = display(rate)
    for (const v of [0, 1, 2, 101, 50001, 300000000]) {
      const local = ui.localAmount(v)
      assert.equal(ui.storedAmount(local, v), v)
      for (const key of ['wage', 'value', 'asking', 'release', 'storedAsk', 'fee', 'cost']) {
        const input = key === 'wage' ? local : local / 10000
        const min = ui.storedLimit(key, input, false), max = ui.storedLimit(key, input, true)
        assert.ok(min <= v && v <= max)
        assert.ok(min === 0 || ui.localAmount(min - 1) < local)
        assert.ok(ui.localAmount(max + 1) > local)
      }
    }
  }
  const small = display(0.4171)
  assert.equal(small.storedAmount(small.localAmount(101), 3, 101), 101)
  const ui = display(1.25)
  assert.equal(ui.storedAmount(1250), 1000)
  assert.equal(ui.storedLimit('rawScore', 301.2), 301.2)
  assert.equal(ui.storedLimit('expiry', '2027-01-01'), '2027-01-01')
  assert.equal(ui.exact(1000000), '€1,250,000')
  assert.equal(ui.money(1000000), '€125万')
  assert.equal(ui.valuation(300000000), '占位值')
  assert.equal(ui.localAmount(null), null)
})
test('old settings default to raw outfield scores, keepers use percentages and the choice persists', t => {
  const file = path.join(temp(t), 'settings.json')
  fs.writeFileSync(file, '{"active":{"field":"field"}}')
  assert.equal(readSettings(file).scoreMode, 'rawScore')
  const p = { score: 80, rawScore: 299.6 }
  assert.equal(display(1).scoreKey(), 'rawScore')
  assert.equal(display(1).scoreText(p), '299.60')
  assert.equal(display(1, 'rawScore', '0').scoreKey(), 'score')
  assert.equal(display(1).scoreText({ score: 80, rawScore: null }), '80.0%')
  writeSettings(file, { ...readSettings(file), scoreMode: 'score' })
  assert.equal(display(1, readSettings(file).scoreMode).scoreText(p), '80.0%')
  assert.throws(() => validateSettings({ scoreMode: 'other' }))
})
