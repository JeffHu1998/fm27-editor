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
// Use the printed Δ column directly. Individual win rates are rounded
// independently, so subtracting the endpoints gives different weights.
const keeperKeys = keeperRates.slice(0, 10)
const keeperIds = keeperKeys.map(([id]) => id)
const keeperStrength = keeperKeys.reduce((sum, [, strength]) => sum + strength, 0)
function rateKeeper(attrs, detail) {
  let weightedSum = 0
  const rows = []
  for (const key of keeperKeys) {
    const [id, strength] = key
    const level = attrs[id]
    weightedSum += level * strength
    if (detail) {
      const weight = strength / keeperStrength
      rows.push({
        id,
        level,
        weight,
        strength: strength / 10,
        points: 5 * level * weight,
        rates: key.slice(2).map((n) => n / 10),
      })
    }
  }
  const score = Math.round((weightedSum * 50) / keeperStrength) / 10
  return {
    score,
    used: keeperKeys.length,
    strengthSum: keeperStrength / 10,
    weightedMean: weightedSum / keeperStrength,
    rows,
    goalkeeper: true,
  }
}
function rate(attrs, detail = false, best) {
  if (best === 0) return rateKeeper(attrs, detail)
  let sum = 0,
    max = 0,
    used = 0
  const rows = []
  for (const c of curves) {
    const level = attrs[c.id]
    if (!level) continue
    sum += c.values[level] - c.low
    max += c.high - c.low
    used++
    if (detail) rows.push({ ...c, level, gain: c.values[level], points: c.values[level] - c.low })
  }
  if (detail) for (const r of rows) r.points *= 100 / max
  return { score: max ? Math.round((sum * 1000) / max) / 10 : null, used, rows, goalkeeper: false }
}
module.exports = { rate, curves, keeperIds, knots }
