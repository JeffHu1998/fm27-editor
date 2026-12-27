'use strict'
const priceKeys = ['value', 'fee', 'cost', 'asking', 'release', 'storedAsk']
const scoreKeys = ['rawScore', 'score']
const scoreKey = () => $('position').value === '0' ? 'score' : schema.settings.scoreMode
const useRaw = p => schema.settings.scoreMode === 'rawScore' && p.rawScore != null
const scoreText = p => useRaw(p) ? p.rawScore.toFixed(2) : p.score.toFixed(1) + '%'

function currencyLabels() {
  const { name, fallback } = meta.currency
  for (const key of priceKeys) fields[key] = titles[key] + ' (万' + name + ')'
  fields.wage = '周薪 (' + name + ')'
  $('priceUnits').textContent = '价格单位为万' + name + '，周薪单位为' + name + '。'
  return fallback ? '未找到币种或汇率，按英镑显示' : '游戏币种 · ' + name
}

// Keep comparisons, budgets and save data in the original units. Round only
// the display boundary and preserve the original integer on unchanged inputs.
const localAmount = v => v == null ? null : Math.round(v * meta.currency.rate)
function storedAmount(v, previous, limit) {
  if (previous != null && v === localAmount(previous)) return previous
  if (limit != null && v === localAmount(limit)) return limit
  return Math.round(v / meta.currency.rate)
}
function storedLimit(key, v, upper) {
  if (v == null || (key !== 'wage' && !priceKeys.includes(key))) return v
  const units = Math.round(v * (key === 'wage' ? 1 : 10000))
  // Inclusive filters compare against exactly the integers shown in tooltips.
  return upper
    ? Math.ceil((units + 0.5) / meta.currency.rate) - 1
    : Math.max(0, Math.ceil((units - 0.5) / meta.currency.rate))
}
function money(value) {
  const v = localAmount(value)
  if (v == null) return '—'
  return meta.currency.symbol + (v >= 1e8
    ? +(v / 1e8).toFixed(2) + '亿'
    : v >= 1e4
      ? +(v / 1e4).toFixed(v >= 1e6 ? 0 : 1) + '万'
      : num(v))
}
const exact = v => v == null ? '未知' : meta.currency.symbol + num(localAmount(v))
const valuation = v => v === 300000000 ? '待确认' : money(v)
