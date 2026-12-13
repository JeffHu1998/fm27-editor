'use strict'
const { ValueIndex } = require('./value-index')
const { check } = require('./archive')

// Values are in pounds. Manual inputs describe a possible deal, never a save edit.
function validatePlan(input) {
  const result = {}
  for (const key of ['fee', 'weekly', 'signing', 'agent']) {
    if (input[key] == null) continue
    const n = input[key]
    check(
      Number.isSafeInteger(n) && n >= 0 && n <= (key === 'weekly' ? 10000000 : 2000000000),
      '预算金额超出范围',
    )
    result[key] = n
  }
  return Object.keys(result).length ? result : null
}

function costs(p, plan = null) {
  const expired = p.daysLeft != null && p.daysLeft < 0
  // A zero valuation is not evidence of free agency. A common £300M
  // placeholder cannot substitute for the club's asking price either.
  const ordinary = p.value > 0 && p.value !== 300000000 && p.value <= 1000000000
  let fee = null,
    source = '待确认'
  if (plan?.fee != null) {
    fee = plan.fee
    source = '手动报价'
  } else if (!expired && !p.onLoan && p.team != null) {
    if (p.listed && p.asking > 0) {
      fee = p.asking
      source = '挂牌参考'
    } else if (ordinary) {
      fee = p.value
      source = '身价估算'
    }
    if (p.release > 0 && p.daysLeft != null && (fee == null || p.release < fee)) {
      fee = p.release
      source = '解约金'
    }
  }
  // A missing wage and a recorded zero wage have different meanings.
  const weekly = plan?.weekly ?? p.wage ?? null
  const salary = weekly == null ? null : weekly * 156
  const cost =
    fee == null || salary == null ? null : fee + salary + (plan?.signing ?? 0) + (plan?.agent ?? 0)
  return { fee, source, weekly, salary, cost, plan }
}

class Recruitment {
  constructor(players) {
    for (const p of players) Object.assign(p, costs(p))
    this.transfer = new ValueIndex(players, 'fee', 'transferIndex', 'feeBenchmark')
    this.package = new ValueIndex(players, 'cost', 'costIndex', 'costBenchmark')
  }
  update(p, plan = p.plan) {
    const c = costs(p, plan)
    const transfer = this.transfer.evaluate(p.score, c.fee)
    const total = this.package.evaluate(p.score, c.cost)
    Object.assign(p, c, {
      transferIndex: transfer.bargain,
      feeBenchmark: transfer.benchmark,
      costIndex: total.bargain,
      costBenchmark: total.benchmark,
    })
  }
}
module.exports = { Recruitment, costs, validatePlan }
