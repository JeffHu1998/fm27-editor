'use strict'
const { check } = require('./archive')
const { model } = require('./ability')

const defaults = [24, 25, 41, 44, 47, 48, 49]

function budget(player, levels, reserve = 0) {
  const count = player.attrs.length
  check(Array.isArray(levels) && levels.length === count &&
    Array.from(levels).every(v => Number.isInteger(v) && v >= 1 && v <= 20), '请填写全部属性（1–20）')
  check(Number.isInteger(reserve) && reserve >= 0 && reserve < 200, '隐藏预留须为 0–199 的整数')
  const { estimate, paid } = model(player.pos)
  // Both save writers retain internal fifths for unchanged values. The extra
  // eight personality traits are direct 1–20 values with no RCA weight.
  const score = values => estimate(values.slice(0, 54).map((v, i) =>
    v === Math.max(1, Math.round(player.raw[i] / 5)) ? player.raw[i] : v * 5))
  return { score, paid, rca: score(levels), reserve }
}

function allocate(player, ca, players, random = Math.random, options = {}) {
  check(player && Number.isInteger(ca) && ca >= 1 && ca <= 200, '请输入有效的 CA')
  const { levels = [...player.attrs], locked = defaults.concat(
    Array.from({ length: player.attrs.length - 54 }, (_, i) => 54 + i)), reserve = 0 } = options
  const { score, paid } = budget(player, levels, reserve)
  check(Array.isArray(locked) && locked.every(i => Number.isInteger(i) && i >= 0 && i < levels.length), '固定属性无效')
  const fixed = new Set(locked)
  const target = ca - reserve
  check(target > 0, '隐藏预留须低于目标 CA')
  check(fixed.size < levels.length, '已固定全部属性，请先取消部分固定')

  // Sample a realistic shape, then fit its paid attributes to the full nonlinear budget.
  const distance = p => Math.abs(p.ca - target) + Math.max(0, p.age - 19) * 0.6
  const candidates = players.filter(p => p.best === player.best && p.ca > 0)
    .sort((a, b) => distance(a) - distance(b)).slice(0, 24)
  const draw = () => candidates[Math.floor(random() * candidates.length)] || player
  const a = draw(), b = draw()
  const values = levels.map((v, i) => {
    if (fixed.has(i)) return v
    const level = (2 * a.attrs[i] + b.attrs[i]) / 3
    return Math.max(1, Math.min(20, Math.round(level + random() * 2 - 1)))
  })
  const adjustable = paid.filter(i => !fixed.has(i))
  // A natural foot remains at full strength when the pair is randomized.
  const freeFeet = [24, 25].filter(i => !fixed.has(i))
  if (freeFeet.length) {
    const strong = freeFeet.length === 2 ? (levels[24] >= levels[25] ? 24 : 25) : freeFeet[0]
    const weak = 49 - strong
    if (!fixed.has(weak) || levels[weak] < 20) values[strong] = 20
    else adjustable.push(strong)
    if (!fixed.has(weak)) {
      values[weak] = Math.min(a.attrs[24], a.attrs[25])
      adjustable.push(weak)
    }
  }

  // Search the ordered sequence of single-level increases. Equal offsets are
  // shuffled so repeated rolls don't always favour the first attribute.
  const steps = []
  for (const i of adjustable) {
    for (let v = 2; v <= 20; v++) steps.push({ i, v, order: v - values[i] + random() })
    values[i] = 1
  }
  steps.sort((x, y) => x.order - y.order)
  function at(n) {
    const result = values.slice()
    for (let k = 0; k < n; k++) result[steps[k].i] = steps[k].v
    return { result, rca: score(result) }
  }
  let lo = 0, hi = steps.length
  let best = at(0)
  const error = x => Math.abs(x.rca - target)
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const attempt = at(mid)
    if (error(attempt) <= error(best)) best = attempt
    if (attempt.rca === target && target !== 1) break
    if (attempt.rca === target) { lo = mid + 1; continue }
    if (attempt.rca < target) lo = mid + 1
    else hi = mid - 1
  }
  // Heavy attributes can jump several CA points. Try other increments locally.
  for (const i of adjustable) {
    if (!error(best)) break
    const result = best.result.slice()
    result[i] += Math.sign(target - best.rca)
    if (result[i] < 1 || result[i] > 20) continue
    const attempt = { result, rca: score(result) }
    if (error(attempt) < error(best)) best = attempt
  }
  check(error(best) <= 1, '本次分配最接近的 RCA 为 ' + best.rca + '，目标为 ' + target +
    '。请减少固定项或调整预留额度。原输入已保留。')
  const attrs = {}
  best.result.forEach((v, i) => { if (!fixed.has(i)) attrs['a' + i] = v })
  return { attrs, rca: best.rca, reserve, sampleCA: [a.ca, b.ca] }
}

module.exports = { allocate, budget }
