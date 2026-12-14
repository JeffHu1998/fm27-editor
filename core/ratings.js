'use strict'
const keeperRates = require('./goalkeeper')
// Index, reference-only L20−L1, then the five signed adjacent gains (percentage points).
const source = [
  [38, 48.2, 9.2, 9.9, 12.6, 8.2, 8.2],
  [34, 47.2, 7, 10.7, 11.5, 9.6, 8.5],
  [37, 26.5, 7.6, 5.8, 4, 7.7, 1.5],
  [39, 23.2, 1.3, 5.4, 5.1, 4.3, 7],
  [17, 20.7, 2.3, 7.1, 3.7, 6.7, 0.9],
  [57, 20.5, 11.2, 2.3, 2.5, 4.3, 0.2],
  [36, 16.5, 1.3, 6.1, 3.5, 6.6, -0.9],
  [53, 15.4, 1.9, 3.2, 3.3, 2.9, 4.2],
  [1, 11.9, 2.2, 2, 2.2, 3.4, 2.1],
  [2, 10.6, -1, 2.3, 2.5, 3.2, 3.6],
  [42, 10.6, -1.4, 6.1, 1.1, 2.1, 2.7],
  [29, 10.5, 8.5, 1.3, 1.3, 1.6, -2.3],
  [46, 8.8, 2.9, 3.9, 0.4, 0.9, 0.7],
  [44, 8.4, -0.6, 4.6, 0, 2.6, 1.9],
  [10, 7.3, 4.5, -0.7, 0.4, 1.1, 1.9],
  [4, 7.1, 0, -0.6, 4.2, 3.7, -0.3],
  [51, 5.8, 1.3, 2.2, 0.8, 2.5, -0.8],
  [24, 5.5, 0.2, 2.2, 2.6, 0.2, 0.3],
  [18, 4.4, 0.6, 2.7, -1, -0.1, 2.2],
  [52, 3.4, -0.4, 3, 0.1, 0.1, 0.6],
  [3, 3.2, -1.7, 3.9, -1.8, 1.6, 1.1],
  [5, 3.1, 4.3, -2.2, 0.5, -0.4, 0.9],
  [47, 3, -0.4, 3.5, -1.2, 1.6, -0.5],
  [43, 1.7, 2.1, -3.1, 1.4, 3.5, -2.3],
  [20, 0.9, -0.2, 0.8, 0.8, -1.8, 1.2],
  [7, 0.7, -0.5, -1, 1.6, 0.4, 0.2],
  [9, 0.4, -2.1, 3, -1, -0.1, 0.7],
  [45, 0.4, 1, 0.6, -0.5, 0.8, -1.6],
  [23, -0.1, -1.6, 3.9, -3.7, -0.7, 1.9],
  [28, -0.4, 3, -1.7, -0.9, 0.7, -1.6],
  [22, -0.7, -0.4, -2, 0.6, 2.2, -1.1],
  [0, -2.5, 0.4, -0.7, -0.8, -2, 0.5],
  [6, -2.9, -1, -3.3, 1.5, 0.6, -0.6],
  [26, -4.6, -0.6, -1.3, -0.8, 0.5, -2.4],
]
const knots = [1, 4, 8, 12, 16, 20]
function curve(id, referenceTotal, deltas) {
  const values = [null, 0]
  for (let i = 0; i < deltas.length; i++) {
    const width = knots[i + 1] - knots[i]
    const previous = values[knots[i]]
    for (let k = 1; k <= width; k++) values.push(previous + (deltas[i] * k) / width)
  }
  return {
    id,
    referenceTotal,
    deltas,
    values,
    low: Math.min(...values.slice(1)),
    high: Math.max(...values.slice(1)),
  }
}
const curves = source.map(([id, total, ...deltas]) => curve(id, total, deltas))
const { names } = require('./schema')
const keeperIds = keeperRates.map(([id]) => id)
const defaults = [
  { id: 'field', name: '全部位置（除门将外）', scope: 'field', mode: 'curve', rows: curves.map(c => [c.id, 1, c.deltas]) },
  { id: 'keeper', name: '门将', scope: 'keeper', mode: 'linear', rows: keeperRates.map(([id, w]) => [id, w / 10]) },
]
function validateSettings({ custom = [], active = {}, autoUpdate = false } = {}) {
  const invalid = () => { throw Error('评分设置无效，请检查模板和权重。') }
  if (!Array.isArray(custom) || custom.length > 200 || typeof autoUpdate !== 'boolean') invalid()
  const models = new Map(defaults.map(m => [m.id, m]))
  const list = custom.map(({ id, name, scope, mode, rows }) => {
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,64}$/i.test(id) || models.has(id) ||
        !['field', 'keeper'].includes(scope) || !['curve', 'linear'].includes(mode) ||
        (mode === 'curve' && scope !== 'field') || !Array.isArray(rows) || !rows.length || rows.length > names.length) invalid()
    if (typeof name !== 'string' || !name.trim() || name.length > 32 ||
        [...models.values()].some(m => m.scope === scope && m.name === name.trim()))
      throw Error('请填写不重复的模板名称，最多 32 个字符。')
    const seen = new Set()
    const entries = rows.map(([i, w, gains]) => {
      if (!Number.isInteger(i) || !names[i] || seen.has(i) || !(w > 0 && w <= 100) ||
          !Number.isInteger(w * 10) || (mode === 'curve' && !curves.some(c => c.id === i))) invalid()
      seen.add(i)
      if (mode === 'linear') return [i, w]
      // v1.2.0 stored only the multiplier. Missing segments inherit the original curve.
      const deltas = gains === undefined ? curves.find(c => c.id === i).deltas : gains
      if (!Array.isArray(deltas) || deltas.length !== knots.length - 1 ||
          deltas.some(n => !Number.isFinite(n) || Math.abs(n) > 100 || !Number.isInteger(n * 10))) invalid()
      return [i, w, [...deltas]]
    })
    if (mode === 'curve' && !entries.some(([, , d]) => d.some(n => n !== 0)))
      throw Error('请至少保留一项非零区间增益。')
    const template = { id, name: name.trim(), scope, mode, rows: entries }
    models.set(id, template)
    return template
  })
  const chosen = {}
  for (const scope of ['field', 'keeper']) {
    chosen[scope] = active[scope] ?? scope
    if (models.get(chosen[scope])?.scope !== scope) invalid()
  }
  return { custom: list, active: chosen, autoUpdate }
}
function compile(settings = {}) {
  const { active, custom } = validateSettings(settings)
  function build(scope) {
    const model = [...defaults, ...custom].find(m => m.id === active[scope])
    const info = { goalkeeper: scope === 'keeper', mode: model.mode, template: model.name, builtin: model.id === scope }
    if (model.mode === 'linear') {
      // Keep the printed deltas in integer tenths until the final rounding.
      const keys = model.rows.map(([id, weight]) => [id, Math.round(weight * 10)])
      const total = keys.reduce((sum, [, w]) => sum + w, 0)
      return (attrs, detail) => {
        let sum = 0
        const rows = []
        for (const [id, w] of keys) {
          const level = attrs[id]
          sum += level * w
          if (detail) rows.push({
            id, level, weight: w / total, strength: w / 10, points: 5 * level * w / total,
            rates: info.builtin ? keeperRates.find(r => r[0] === id).slice(2).map(n => n / 10) : undefined,
          })
        }
        return { ...info, score: Math.round(sum * 50 / total) / 10, used: keys.length,
          strengthSum: total / 10, weightedMean: sum / total, rows }
      }
    }
    const scaled = model.rows.map(([id, multiplier, deltas]) => {
      const base = curves.find(c => c.id === id)
      return { ...curve(id, base.referenceTotal, deltas.map(n => n * multiplier)), multiplier }
    })
    return (attrs, detail) => {
      let sum = 0, max = 0, used = 0
      const rows = []
      for (const c of scaled) {
        const level = attrs[c.id]
        if (!level) continue
        sum += c.values[level] - c.low
        max += c.high - c.low
        used++
        if (detail) rows.push({ ...c, level, gain: c.values[level], points: c.values[level] - c.low })
      }
      if (detail) for (const r of rows) r.points *= 100 / max
      return { ...info, score: max ? Math.round((sum * 1000) / max) / 10 : null, used, rows }
    }
  }
  const field = build('field'), keeper = build('keeper')
  return (attrs, detail = false, best) => (best === 0 ? keeper : field)(attrs, detail)
}
module.exports = { rate: compile(), compile, defaults, validateSettings, curves, keeperIds, knots }
