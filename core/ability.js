'use strict'
// Adapted from FM27 Scout ability.rs (MIT, see NOTICE.md). Internal scale 1–100.
// Columns: GK, FB, DC, WB, DM, wide midfield, MC, wing, AMC, ST.
const weights = [
  [27, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1], // corners
  [0, 0, 2, 1, 3, 1, 5, 1, 5, 1, 2], // crossing
  [1, 0, 1, 1, 2, 2, 3, 2, 5, 3, 5], // dribbling
  [2, 0, 1, 1, 1, 2, 2, 2, 2, 3, 8], // finishing
  [22, 1, 3, 2, 3, 4, 4, 6, 5, 5, 6], // first_touch
  [35, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1], // free_kick_taking
  [3, 1, 2, 5, 1, 1, 1, 1, 1, 1, 6], // heading
  [4, 0, 1, 1, 1, 3, 2, 3, 2, 3, 2], // long_shots
  [30, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1], // long_throws
  [5, 0, 3, 8, 2, 3, 1, 3, 1, 1, 1], // marking
  [7, 3, 2, 2, 3, 4, 3, 6, 2, 4, 2], // passing
  [8, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1], // penalty_taking
  [9, 0, 4, 5, 3, 7, 2, 3, 2, 2, 1], // tackling
  [23, 1, 2, 1, 3, 3, 4, 4, 4, 5, 4], // technique
  [17, 3, 3, 5, 3, 5, 3, 3, 3, 3, 5], // anticipation
  [43, 6, 2, 2, 1, 1, 1, 1, 1, 1, 1], // bravery
  [52, 2, 2, 2, 2, 2, 3, 3, 3, 3, 6], // composure
  [53, 6, 4, 4, 3, 3, 2, 2, 2, 2, 2], // concentration
  [18, 10, 7, 10, 5, 8, 5, 7, 5, 6, 5], // decisions
  [40, 2, 1, 2, 1, 1, 1, 1, 1, 1, 1], // leadership
  [6, 0, 1, 1, 2, 1, 2, 3, 2, 3, 6], // off_the_ball
  [20, 5, 4, 8, 3, 5, 1, 3, 1, 2, 2], // positioning
  [28, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1], // teamwork
  [10, 1, 2, 1, 2, 4, 3, 6, 3, 6, 2], // vision
  [29, 1, 2, 2, 2, 4, 3, 3, 3, 3, 2], // work_rate
  [34, 6, 7, 6, 8, 6, 8, 6, 10, 9, 10], // acceleration
  [46, 8, 6, 6, 5, 6, 6, 6, 6, 6, 6], // agility
  [42, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2], // balance
  [39, 1, 2, 6, 1, 1, 1, 1, 1, 1, 5], // jumping_reach
  [38, 3, 5, 5, 6, 4, 6, 5, 10, 7, 7], // pace
  [37, 1, 6, 3, 7, 4, 5, 6, 7, 6, 6], // stamina
  [36, 4, 4, 6, 4, 5, 3, 4, 3, 3, 6], // strength
  [12, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0], // aerial_reach
  [13, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0], // command_of_area
  [14, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0], // communication
  [11, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0], // handling
  [15, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0], // kicking
  [19, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0], // one_on_ones
  [21, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0], // reflexes
  [16, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0], // throwing
]
const feet = [3, 4, 4.5, 4, 5, 5, 6, 5.5, 7, 7.5]
const columns = [0, 2, 1, 2, 1, 4, 5, 6, 5, 7, 8, 7, 9, 3, 3]
const layers = [0, 1, 1, 1, 1, 2, 3, 3, 3, 4, 4, 4, 5, 2, 2]
const routes = [-1, 2, 0, 2, 1, 2, 0, 2, 1, 0, 2, 1, 2, 0, 1]
const retention = [0, 0, .01, .01, .08, .24, .4, .56, .64, .72, .8, .84, .88, .92, .94, .96, .98, .99, 1, 1, 1]

function positionCost(pos) {
  let sum = 0
  const lines = new Set(), lanes = new Set(), zones = new Set()
  pos.forEach((v, i) => {
    sum += Math.max(0, v - 10)
    if (v < 15) return
    lines.add(layers[i])
    if (routes[i] >= 0) lanes.add(routes[i])
    zones.add([0, 1, 2, 2, 2, 3][layers[i]])
  })
  sum += 3 * (lines.size + lanes.size)
  if ([2, 3, 4].filter(i => lines.has(i)).length >= 2) sum -= 3
  if (lanes.has(0) || lanes.has(1)) sum -= 3
  let n = zones.size
  if (zones.has(0) && n > 1) n += 2
  if (zones.has(1) && zones.has(3)) n = Math.max(n, 3)
  if (lines.has(2) && lines.has(4)) n = Math.max(n, 2)
  if (n >= 2) sum += n * n * (n + 1)
  return Math.max(0, Math.min(100, sum - 40))
}

function columnCA(raw, column, cost) {
  const fw = feet[column]
  const single = raw[24] === 100 || raw[25] === 100
  const foot = raw[25] === 100 ? raw[24] : raw[25]
  let total = fw * (single ? 1 : 2), count = single ? 1 : 2
  let sum = fw * (single ? foot : foot + raw[24])
  for (const row of weights) {
    const w = row[column + 1]
    if (!w) continue
    sum += w * raw[row[0]]
    total += w
    count++
  }
  const initial = Math.max(1, Math.floor((sum / total / 5 - 6) * 20))
  const threshold = 3.75 * total / count
  const excess = x => x > threshold ? x - threshold : x < -threshold ? x + threshold : 0
  let ca = initial
  for (let r = 0; r < 100; r++) {
    const base = ((ca - Math.min(Math.floor(cost / 3), Math.floor(ca / 4))) / 20 + 6) * 5
    let extra = 0
    for (const row of weights) extra += excess((raw[row[0]] - base) * row[column + 1] / 5)
    extra += excess((foot - base) * fw / 5)
    if (!single) extra += excess((raw[24] - base) * fw / 5)
    const error = base - (sum + extra * 3.75) / total
    // Only the sign affects the one-point step. Negative errors truncate toward zero.
    if (error < 0 && error > -0.5) break
    ca += error >= 0 ? -1 : 1
    if (ca <= 0) ca = initial
  }
  return ca
}

function model(pos) {
  const cost = positionCost(pos)
  const active = new Map()
  pos.forEach((v, i) => {
    const c = columns[i]
    if (v >= 2) active.set(c, Math.max(active.get(c) || 0, retention[v]))
  })
  const paid = weights.filter(row => [...active.keys()].some(c => row[c + 1])).map(row => row[0])
  function estimate(raw) {
    let best = 1
    for (const [column, factor] of active)
      best = Math.max(best, Math.round(columnCA(raw, column, cost) * factor))
    // Leave uncapped for allocation, so 200 is not confused with an overspend.
    return best
  }
  return { estimate, paid, cost }
}
module.exports = { model, positionCost }
