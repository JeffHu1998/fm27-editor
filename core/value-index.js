'use strict'

// Preserve the raw value for editing. A 300M transfer valuation is a
// placeholder; the same number as a fee or a cost is an ordinary amount.
function marketValue(value) {
  return value === 300000000 ? null : value
}

// Fix the comparison population at load time so filters and individual edits
// never move the baseline for other players.
function priceCurve(players, priceKey) {
  const bands = new Map()
  for (const player of players) {
    const { score } = player
    const value = priceKey === 'value' ? marketValue(player.value) : player[priceKey]
    if (!(value > 0) || !Number.isFinite(score)) continue
    const band = Math.floor(Math.log2(value))
    if (!bands.has(band)) bands.set(band, [])
    bands.get(band).push(score)
  }
  const points = []
  const minCount = [...bands.values()].some((a) => a.length >= 20) ? 20 : 1
  let previous = 0
  for (const band of [...bands.keys()].sort((a, b) => a - b)) {
    const scores = bands.get(band)
    if (scores.length < minCount) continue
    scores.sort((a, b) => a - b)
    const middle = scores.length >> 1
    const median = (scores[middle] + scores[(scores.length - 1) >> 1]) / 2
    // Never reward a price increase, even in a band full of capped valuations.
    previous = Math.max(previous, median)
    points.push({ x: band + 0.5, y: previous })
  }
  return points
}

function baseline(points, value) {
  if (!points.length || !Number.isFinite(value) || value < 0) return null
  const x = Math.log2(Math.max(1, value))
  if (x <= points[0].x) return points[0].y
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    if (x <= b.x) return a.y + (b.y - a.y) * ((x - a.x) / (b.x - a.x))
  }
  return points.at(-1).y
}

// Residuals are in hundredths of a score point. A compact histogram gives
// tied scores their average percentile and makes edit previews O(1) to rank.
class ValueIndex {
  constructor(players, priceKey = 'value', rankKey = 'bargain', benchmarkKey = 'benchmark') {
    this.points = priceCurve(players, priceKey)
    this.valuation = priceKey === 'value'
    this.percentiles = new Float64Array(20001)
    let count = 0
    for (const p of players) {
      p[benchmarkKey] = baseline(this.points, this.valuation ? marketValue(p.value) : p[priceKey])
      if (p[benchmarkKey] == null) continue
      this.percentiles[this.bucket(p.score, p[benchmarkKey])]++
      count++
    }
    let below = 0
    for (let i = 0; i < this.percentiles.length && count; i++) {
      const equal = this.percentiles[i]
      this.percentiles[i] = Math.round(((below + equal / 2) * 10000) / count) / 100
      below += equal
    }
    for (const p of players) p[rankKey] = this.rank(p.score, p[benchmarkKey])
  }
  bucket(score, benchmark) {
    return 10000 + Math.round((score - benchmark) * 100)
  }
  rank(score, benchmark) {
    return benchmark == null ? null : this.percentiles[this.bucket(score, benchmark)]
  }
  evaluate(score, value) {
    const benchmark = baseline(this.points, this.valuation ? marketValue(value) : value)
    return { benchmark, bargain: this.rank(score, benchmark) }
  }
}

module.exports = { ValueIndex, marketValue }
