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
  for (let n = 0; n <= 32; n++) {
    const d = anchor - 43 - 29 * n
    if (d < start + 33) break
    if (u(b, d + 14) !== n || b[d + 8] > 40 || b[d + 12] > 12) continue
    const expiry = stamp(b, d, true)
    const joined = stamp(b, d + 4, true)
    const indefinite = w(b, d + 2) === 1900
    if (
      expiry == null ||
      joined == null ||
      (!indefinite && (expiry < joined || expiry < today - 3660 || expiry > today + 7305))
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
      u(b, i + 4) !== owner.id + 1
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

function readContract(b, eid, end, p, teams, today) {
  const storedAsk = storedAmount(b, p)
  let loan = null
  for (let t = end - 23; t >= Math.max(p + 100, end - 1800); t--) {
    if (b[t + 16] !== 1 || u(b, t) !== eid || u(b, t + 8) || b[t + 18] || u(b, t + 12) >= 10000000)
      continue
    const team = u(b, t + 4)
    const marker = u(b, t + 19)
    if (b[t + 17] === 0 && marker === 0x00ffffff) {
      loan = { team, expiry: findDates(b, t, p, today)?.expiry }
      continue
    }
    // Some parent contracts use a zero type followed by a link to the loan.
    // Require the paired record so unrelated secondary jobs cannot match.
    if (b[t + 17] !== 11 && (b[t + 17] !== 0 || (marker !== 0xffffffff && !(marker === 1 && loan))))
      continue
    const dates = findDates(b, t, p, today)
    if (!dates) continue
    const { d, expiry } = dates,
      owner = teams.get(team)
    const flags = b[d + 11] & 3
    const since = stamp(b, t - 5, true)
    const listed =
      !!(flags & 1) &&
      [5, 6].includes(b[d + 12]) &&
      since != null &&
      since >= today - 3653 &&
      since <= today + 6
    const loanListed = !!(flags & 2)
    const onLoan = !!loan?.team && loan.team !== team && b[t + 19] === 1
    const active = listed ? offer(b, p, d - 33, owner, since, today) : null
    const { release, conditional } = clauses(b, p, d)
    return {
      team,
      wage: u(b, t + 12),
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
          ? '出售及出租'
          : '出售挂牌'
        : onLoan
          ? '租借中'
          : loanListed
            ? '可租借'
            : flags & 1
              ? '状态待核'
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
