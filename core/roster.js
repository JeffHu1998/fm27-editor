'use strict'
const allocation = require('./allocation')
const { fold } = require('./player-names')
const { rate, compile } = require('./ratings')
const { check } = require('./archive')
const { names, positions, codes } = require('./schema')
const { ValueIndex, marketValue } = require('./value-index')
const { Recruitment, validatePlan } = require('./recruitment')
const fields = new Set([
  'age',
  'ca',
  'pa',
  'score',
  'rawScore',
  'bargain',
  'height',
  'wage',
  'value',
  'fee',
  'cost',
  'transferIndex',
  'costIndex',
  'release',
  'asking',
  'storedAsk',
  'daysLeft',
  'contractStart',
  'expiry',
  'listedSince',
  'loanExpiry',
])
const benchmarks = { bargain: 'benchmark', transferIndex: 'feeBenchmark', costIndex: 'costBenchmark' }
const byStatus = new Intl.Collator('zh-CN').compare
const attrKey = (k) => /^a(?:0|[1-9]\d?)$/.test(k) && Number(k.slice(1)) < names.length
function get(p, k) {
  return attrKey(k) ? p.attrs[Number(k.slice(1))] : p[k]
}
function summary(p, changed) {
  const { name, nation, age, uid, eid, club, best, ca, pa, score, value, wage, height } = p
  return {
    name,
    english: p.english,
    gender: p.gender,
    loanedOut: p.loanedOut,
    nation,
    age,
    uid,
    eid,
    club,
    best,
    ca,
    pa,
    score,
    rawScore: p.rawScore,
    value,
    wage,
    height,
    changed,
    bargain: p.bargain,
    benchmark: p.benchmark,
    status: p.status,
    listed: p.listed,
    loanListed: p.loanListed,
    onLoan: p.onLoan,
    listedSince: p.listedSince,
    contractStart: p.contractStart,
    expiry: p.expiry,
    daysLeft: p.daysLeft,
    loanExpiry: p.loanExpiry,
    asking: p.asking,
    release: p.release,
    storedAsk: p.storedAsk,
    fee: p.fee,
    cost: p.cost,
    transferIndex: p.transferIndex,
    costIndex: p.costIndex,
    source: p.source,
    hasPlan: !!p.plan,
  }
}
function searchText(p) {
  if (p.search != null) return p.search
  const parts = [p.name, p.simple, p.full, p.uid, p.nation, p.club, p.clubFull, p.owner]
  for (let i = 0; i < p.pos.length; i++) if (p.pos[i] >= 15) parts.push(positions[i], codes[i])
  p.search = fold(parts.join(' '))
  return p.search
}
function predicate(
  {
    text = '',
    position = '',
    gender = '',
    ranges = [],
    club = '',
    nation = '',
    edited = false,
    transfer = '',
    pricing = '',
  },
  edits,
) {
  check(['', 'female', 'male'].includes(gender), '性别筛选无效')
  const clubKey = club.toLowerCase()
  const words = fold(text.trim()).split(/\s+/).filter(Boolean)
  const filters = ranges.map(({ key, min, max }) => {
    check(fields.has(key) || attrKey(key), '筛选项目无效')
    const i = attrKey(key) ? Number(key.slice(1)) : -1
    return (p) => {
      const n = key === 'value' ? marketValue(p.value) : i < 0 ? p[key] : p.attrs[i]
      return n != null && (min == null || n >= min) && (max == null || n <= max)
    }
  })
  return (p) => {
    if (gender && p.gender !== gender) return false
    if (transfer) {
      if (
        transfer === 'listed'
          ? !p.listed
          : transfer === 'loanListed'
            ? !p.loanListed
            : transfer === 'onLoan'
              ? !p.onLoan
              : transfer === 'unlisted'
                ? p.status !== '未挂牌'
                : transfer === 'free'
                  ? p.status !== '疑似自由身'
                  : transfer === 'ending'
                    ? p.daysLeft == null || p.daysLeft < 0 || p.daysLeft > 180
                    : transfer === 'unknown'
                      ? !['状态未知', '待确认'].includes(p.status)
                      : true
      )
        return false
    }
    if (
      pricing &&
      (pricing === 'plans'
        ? !p.plan
        : pricing === 'hasRelease'
          ? p.release == null
          : pricing === 'hasAsk'
            ? p.asking == null
            : pricing === 'hasStored'
              ? p.storedAsk == null
              : p.source !== pricing)
    )
      return false
    if (edited && !edits.has(p.eid)) return false
    if (position !== '') {
      const keeper = position === '0' || position === 0
      if (keeper !== (p.best === 0)) return false
      if (!keeper && position !== 'outfield' && !(p.pos[Number(position)] >= 15)) return false
    }
    if (clubKey && !p.club.toLowerCase().includes(clubKey)) return false
    if (nation && !p.nation.includes(nation)) return false
    for (const f of filters) if (!f(p)) return false
    for (const w of words) if (!p.englishSearch?.includes(w) && !searchText(p).includes(w)) return false
    return true
  }
}
class Roster {
  constructor(players, bytes, scoring = rate) {
    this.rate = scoring
    this.players = players
    this.pools = new Map([['all', players]])
    this.market = new ValueIndex(players)
    this.recruitment = new Recruitment(players)
    this.bytes = bytes
    this.byId = new Map(players.map((x) => [x.eid, x]))
    this.changes = new Map()
    this.original = new Map()
  }
  rescore(settings) {
    const next = compile(settings)
    // Rebuild all three comparison populations using the original save, then
    // overlay pending player edits and manual budgets without changing pools.
    const plans = new Map()
    for (const p of this.players) {
      if (p.plan) plans.set(p.eid, p.plan)
      const base = this.original.get(p.eid)
      if (base) p.value = base.value
      const r = next(base?.attrs ?? p.attrs, false, p.best)
      p.score = r.score
      p.rawScore = r.rawScore
      p.used = r.used
    }
    this.rate = next
    this.market = new ValueIndex(this.players)
    this.recruitment = new Recruitment(this.players)
    for (const id of new Set([...this.changes.keys(), ...plans.keys()])) {
      const p = this.byId.get(id)
      p.value = this.changes.get(id)?.value ?? p.value
      Object.assign(p, this.preview({ id, attrs: p.attrs, value: p.value }))
      this.recruitment.update(p, plans.get(id) ?? null)
    }
    this.last = null
  }
  setPool(key, players) {
    this.pools.set(key, players)
    this.last = null
  }
  // Start after the first query. Yield between batches so edits and paging
  // stay responsive. A search can always compute any remaining keys itself.
  warmSearch() {
    if (this.warming) return
    this.warming = true
    let i = 0
    const batch = () => {
      const end = Math.min(i + 512, this.players.length)
      while (i < end) searchText(this.players[i++])
      if (i < this.players.length) setImmediate(batch)
    }
    setImmediate(batch)
  }
  query(q) {
    const { sort = 'score', desc = true, page = 0 } = q
    check(fields.has(sort) || attrKey(sort) || sort === 'status', '排序项目无效')
    check(Number.isSafeInteger(page) && page >= 0, '页码无效')
    const key = JSON.stringify({ ...q, page: 0, focus: null })
    if (key !== this.last) {
      const pool = this.pools.get(q.pool || 'all')
      check(pool, '请先读取这份名单')
      const items = pool.filter(predicate(q, this.changes))
      const direction = desc ? -1 : 1
      const idx = attrKey(sort) ? Number(sort.slice(1)) : -1
      const basis = benchmarks[sort]
      items.sort((x, y) => {
        const a = sort === 'value' ? marketValue(x.value) : idx < 0 ? x[sort] : x.attrs[idx],
          b = sort === 'value' ? marketValue(y.value) : idx < 0 ? y[sort] : y.attrs[idx]
        if (a == null || b == null) return (a == null) - (b == null)
        if (sort === 'status') return direction * byStatus(a, b) || y.score - x.score
        if (sort === 'contractStart' || sort === 'expiry' || sort === 'listedSince' || sort === 'loanExpiry')
          return direction * ((a > b) - (a < b)) || y.score - x.score
        if (basis && a === b) {
          const gap = x.score - x[basis] - (y.score - y[basis])
          return direction * gap || y.score - x.score || x.eid - y.eid
        }
        return direction * (a - b) || y.ca - x.ca || x.eid - y.eid
      })
      this.result = items
      this.last = key
    }
    const focusedIndex = q.focus ? this.result.indexOf(this.byId.get(q.focus)) : -1
    const currentPage = focusedIndex < 0 ? page : Math.floor(focusedIndex / 80)
    const start = currentPage * 80
    return {
      page: currentPage,
      count: this.result.length,
      changes: this.changes.size,
      rows: this.result
        .slice(start, start + 80)
        .map((p) => ({ ...summary(p, this.changes.has(p.eid)), extra: get(p, sort) })),
    }
  }
  detail(id) {
    const p = this.byId.get(id)
    check(p, '找不到这名球员')
    return {
      ...summary(p, this.changes.has(id)),
      full: p.full,
      birth: p.birth,
      attrs: [...p.attrs],
      pos: [...p.pos],
      rating: this.rate(p.attrs, true, p.best),
      salary: p.salary,
      weekly: p.weekly,
      plan: p.plan,
      feeBenchmark: p.feeBenchmark,
      costBenchmark: p.costBenchmark,
      owner: p.owner,
      loanClub: p.loanClub,
      offerDate: p.offerDate,
      conditional: p.conditional,
      changes: this.changes.get(id) || {},
    }
  }
  plan({ id, values }) {
    const p = this.byId.get(id)
    check(p, '球员记录无效')
    this.recruitment.update(p, validatePlan(values))
    this.last = null
    return this.detail(id)
  }
  allocationProfile(id) {
    const p = this.byId.get(id)
    check(p, '找不到这名球员')
    return { attrs: p.attrs, best: p.best, ca: p.ca, pos: p.pos, raw: this.bytes.subarray(p.p, p.p + 54) }
  }
  allocate(q) {
    const player = this.allocationProfile(q.id)
    return allocation.allocate(player, player.ca, this.players, Math.random, q)
  }
  preview({ id, attrs, value, withBudget = false }) {
    const player = this.byId.get(id)
    check(id == null || player, '球员记录无效')
    const { score, rawScore } = this.rate(attrs, false, player?.best)
    const result = { score, rawScore, ...this.market.evaluate(score, value) }
    if (withBudget) result.rca = allocation.budget(this.allocationProfile(id), attrs).rca
    return result
  }
  edit({ id, values }) {
    const p = this.byId.get(id)
    check(p, '球员记录无效')
    const initial = this.original.get(id) || { attrs: p.attrs.slice(), value: p.value }
    const attrs = initial.attrs.slice()
    let value = initial.value
    const changes = {}
    for (const [key, v] of Object.entries(values)) {
      check(Number.isInteger(v), '只能输入整数')
      if (key === 'value') {
        check(initial.value != null && v >= 0 && (v <= 300000000 || v === initial.value), '身价超出存档允许范围')
        value = v
      } else {
        check(attrKey(key) && v >= 1 && v <= 20, '属性须为 1 到 20 的整数')
        attrs[Number(key.slice(1))] = v
      }
      if (v !== get(initial, key)) changes[key] = v
    }
    if (Object.keys(changes).length) {
      this.changes.set(id, changes)
      this.original.set(id, initial)
    } else {
      this.changes.delete(id)
      this.original.delete(id)
    }
    Object.assign(p, { attrs, value, ...this.preview({ id, attrs, value }) })
    this.recruitment.update(p)
    this.last = null
    return { ...this.detail(id), editCount: this.changes.size }
  }
  patched() {
    check(this.changes.size, '尚未修改数据')
    const b = Buffer.from(this.bytes)
    for (const [id, changes] of this.changes) {
      const { p, hidden } = this.byId.get(id)
      check(Number.isSafeInteger(p) && p >= 0 && p + 58 <= b.length, '无法定位球员资料，已取消保存')
      for (const [key, v] of Object.entries(changes)) {
        if (key === 'value') b.writeUInt32LE(v, p + 54)
        else {
          const i = Number(key.slice(1))
          if (i < 54) b[p + i] = v * 5
          else {
            check(Number.isSafeInteger(hidden) && hidden >= p + 58 && hidden + 8 <= b.length, '无法定位隐藏属性，已取消保存')
            b[hidden + i - 54] = v
          }
        }
      }
    }
    return b
  }
}
module.exports = { Roster, predicate }
