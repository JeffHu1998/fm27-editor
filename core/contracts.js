'use strict'
// FM27. Dates are day-of-year pairs. Some timestamps carry flags in the high bits.
const u = (b, i) => b.readUInt32LE(i)
const w = (b, i) => b.readUInt16LE(i)
const DAY = 86400000
const MAX_FEE = 2000000000
function stamp(b, i, packed = false) {
  const year = w(b, i + 2)
  const day = w(b, i) & (packed ? 511 : 65535)
  if (year < 1900 || year > 3000 || day < 1 || day > 366) return null
  const ms = Date.UTC(year, 0, day)
  return ms < Date.UTC(year + 1, 0, 1) ? ms / DAY : null
}
const label = (day) => (day == null ? null : new Date(day * DAY).toISOString().slice(0, 10))

// A 29-byte repeating record between expiry and the wage anchor is absent
// at career start. Verify the serialized count, not just a plausible date.
function findDates(b, anchor, start, today) {
  for (let n = 0; n <= 200; n++) {
    const d = anchor - 43 - 29 * n
    if (d < start + 33) break
    if (u(b, d + 14) !== n) continue
    const expiry = stamp(b, d, true)
    const joined = stamp(b, d + 4, true)
    const indefinite = w(b, d + 2) === 1900
    if (
      expiry == null ||
      joined == null ||
      (!indefinite && (expiry < today - 3660 || expiry > today + 7305))
    )
      continue
    return { d, expiry: indefinite ? null : expiry }
  }
  return null
}

// FM27 money rows are amount (i32), parameter (u16), type (u16).
// The 0x26 immediately before some releases belongs to the previous bonus.
function clauses(b, start, d) {
  for (let i = d - 33; i >= Math.max(start + 15, d - 1800); i--) {
    const count = b[i]
    if (
      count > 32 ||
      i + 8 * count > d - 33 ||
      b[i - 1] ||
      b[i - 2] ||
      b[i - 3] ||
      u(b, i - 7) !== 0xffffffff ||
      u(b, i - 11) !== 0xffffffff ||
      !stamp(b, i - 15, true)
    )
      continue
    let release = null,
      conditional = null,
      valid = true
    for (let j = 0; j < count; j++) {
      const k = i + 1 + 8 * j
      const amount = b.readInt32LE(k),
        parameter = w(b, k + 4),
        type = w(b, k + 6)
      if (type > 128) {
        valid = false
        break
      }
      if (amount <= 0 || amount > MAX_FEE) continue
      if (type === 0 && parameter === 65535) release = Math.min(release ?? Infinity, amount)
      if ([16, 18].includes(type)) conditional = Math.min(conditional ?? Infinity, amount)
    }
    if (valid) return { release, conditional }
  }
  return { release: null, conditional: null }
}

// A separately saved amount may survive a transfer. Never infer a current
// listing from it. Vector length differs across saves and across players.
function storedAmount(b, p) {
  const count = u(b, p + 90)
  const k = p + 94 + count
  if (count > 64 || k + 6 > b.length || w(b, k + 4) !== 0x070c) return null
  const amount = b.readInt32LE(k)
  return amount > 0 && amount <= MAX_FEE ? amount : null
}

function offer(b, start, end, owner, since, today) {
  if (!owner || since == null) return null
  let latest = null
  for (let i = start + 140; i + 12 <= end; i++) {
    if (
      b[i - 1] !== 1 ||
      b[i - 2] !== 1 ||
      b[i - 3] ||
      b[i - 4] ||
      b[i - 5] ||
      u(b, i + 4) !== owner.id
    )
      continue
    const amount = u(b, i)
    if (!amount || amount > MAX_FEE) continue
    const day = stamp(b, i + 8, true)
    if (day == null || day < since || day > today + 6) continue
    if (!latest || latest.day < day) latest = { day, amount }
    else if (latest.day === day && amount !== latest.amount) latest.amount = null
  }
  return latest
}

// Contract identity, event counts and the signature of the terms block
// distinguish a real contract from a loan or secondary registration.
// Dates are in game days. The printed join date can predate a renewal.
function contractChain(b, eid, end, p, teams, today, controlling) {
  const records = []
  for (let t = p + 100; t + 19 <= end; t++) {
    if (b[t] !== (eid & 255) || u(b, t) !== eid || u(b, t + 8) || u(b, t + 12) >= 10000000) continue
    const team = u(b, t + 4)
    const start = stamp(b, t - 24, true)
    if (team === 0xffffffff || start == null || start > today || w(b, t - 22) === 1900 || !stamp(b, t - 5, true)) continue
    if (u(b, t - 5) !== 0x076c0001 && !teams.has(team)) continue
    const block = findDates(b, t, p, today)
    if (!block) continue
    const { d, expiry } = block
    const terms = !w(b, d - 28) && b[d - 25] === 3 && u(b, d - 24) === 4
    records.push({ t, d, team, start, expiry, terms, wage: u(b, t + 12), owner: controlling?.get(team) || teams.get(team) })
  }
  return records
}

function activeTerms(records, current, today) {
  const terms = records.filter(r => r.terms)
  if (!terms.length) return null
  if (terms.length === 1) return terms[0]
  const live = terms.filter(r => r.expiry == null || r.expiry >= today)
  const latest = (a, b) => b.start - a.start || (b.expiry ?? b.start) - (a.expiry ?? a.start)
  if (!live.length || !current) return terms.sort(latest)[0]
  const here = live.filter(r => r.owner === current)
  if (here.length) return here.sort(latest)[0]
  // Away from the parent club: use the earliest active employer and
  // its most recent renewal. Later offers from other clubs can coexist.
  const filled = live.filter(r => r.expiry != null || r.wage)
  const first = (filled.length ? filled : live).sort((a, b) => latest(b, a))[0]
  return live.filter(r => r.owner === first.owner).sort(latest)[0]
}

function readContract(b, eid, end, p, teams, today, controlling) {
  const storedAsk = storedAmount(b, p)
  const id = u(b, p - 23)
  const current = controlling?.get(id) || teams.get(id)
  const records = contractChain(b, eid, end, p, teams, today, controlling)
  const selected = activeTerms(records, current, today)
  if (selected) {
    const { team, t, d, expiry, owner } = selected
    const loan = current && owner && current !== owner
      ? records.filter(r => r.owner === current).sort((a, b) => b.start - a.start || b.t - a.t)[0]
      : null
    const onLoan = !!loan && !loan.terms && u(b, loan.d - 4) === 0xffffffff &&
      loan.expiry != null && loan.expiry >= today
    const flags = b[d + 11] & 3
    const since = stamp(b, t - 5, true)
    const listed =
      !!(flags & 1) &&
      [5, 6].includes(b[d + 12]) &&
      since != null &&
      since >= today - 3653 &&
      since <= today + 6
    const loanListed = !!(flags & 2)
    const active = listed ? offer(b, p, d - 33, owner, since, today) : null
    const { release, conditional } = clauses(b, p, d)
    return {
      team,
      wage: u(b, t + 12),
      contractStart: label(selected.start),
      expiry: label(expiry),
      daysLeft: expiry == null ? null : expiry - today,
      listed,
      loanListed,
      onLoan,
      listedSince: listed ? label(since) : null,
      loanTeam: onLoan ? loan.team : null,
      loanExpiry: onLoan ? label(loan.expiry) : null,
      status: listed
        ? loanListed
          ? '可售可租'
          : '挂牌出售'
        : onLoan
          ? '租借中'
          : loanListed
            ? '可租借'
            : flags & 1
              ? '待确认'
              : '未挂牌',
      owner: owner?.name || '',
      release,
      conditional,
      storedAsk,
      asking: active?.amount ?? null,
      offerDate: active?.amount ? label(active.day) : null,
    }
  }
  return {
    team: null,
    wage: null,
    contractStart: null,
    expiry: null,
    daysLeft: null,
    listed: false,
    loanListed: false,
    onLoan: false,
    listedSince: null,
    loanTeam: null,
    loanExpiry: null,
    status: '状态未知',
    owner: '',
    release: null,
    conditional: null,
    storedAsk,
    asking: null,
    offerDate: null,
  }
}
module.exports = { readContract, findDates, clauses, storedAmount, offer, stamp }
