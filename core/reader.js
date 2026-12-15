'use strict'
const { check } = require('./archive')
const { nations } = require('./schema')
const { rate } = require('./ratings')
const { readContract } = require('./contracts')
const { scanner } = require('./scan')
const u = (b, i) => b[i] + b[i + 1] * 256 + b[i + 2] * 65536 + b[i + 3] * 16777216
const w = (b, i) => b[i] + b[i + 1] * 256
function range(b, i, n, high) {
  for (let k = i; k < i + n; k++) if (!b[k] || b[k] > high) return false
  return true
}
// Index the UTF-8 slices rather than allocating a million strings per save.
function pools(b, scan) {
  const view = new DataView(b.buffer, b.byteOffset, b.length)
  const tables = []
  let i = 0,
    begin = 0
  while (i < b.length - 8) {
    if (scan) {
      i = scan.pool(i, b.length - 8)
      if (i >= b.length - 8) break
    }
    if (view.getUint32(i + 4, true) > 251 || !b[i + 4] || b[i + 3]) {
      i++
      continue
    }
    let j = i,
      last = -1,
      n = 0
    while (
      j < b.length - 8 &&
      u(b, j) > last &&
      u(b, j) < 4000000 &&
      u(b, j + 4) > 0 &&
      u(b, j + 4) < 252
    ) {
      last = u(b, j)
      j += 8 + b[j + 4]
      n++
    }
    if (n > 10000) {
      if (!tables.length) begin = i
      const table = new Uint32Array(last + 1)
      for (let k = i; k < j; k += 8 + b[k + 4]) table[u(b, k)] = k + 8
      tables.push(table)
      if (tables.length === 3) return { tables, begin, end: j }
    }
    i = n > 32 ? j : i + 1
  }
  throw Error('未找到完整的 FM27 姓名表')
}
function clubIndex(b, end, managerId, scan) {
  const appointments = new Map()
  const view = new DataView(b.buffer, b.byteOffset, b.length)
  const clubs = new Map(),
    teams = new Map(),
    squads = new Map(),
    firstTeams = new Map()
  for (let i = 0; i < end - 50; i++) {
    if (scan) {
      i = scan.club(i, end - 50)
      if (i >= end - 50) break
    }
    if (
      view.getUint32(i + 17, true) !== 0xffffffff ||
      b[i + 12] ||
      u(b, i + 4) !== u(b, i + 8) ||
      u(b, i + 13) > 500 ||
      u(b, i + 13) !== u(b, i + 25) ||
      !u(b, i + 4)
    )
      continue
    const len = u(b, i + 39),
      p = i + 43 + len
    if (!len || len > 300 || !u(b, p) || u(b, p) > 200) continue
    const name = b.toString('utf8', p + 4, p + 4 + u(b, p)),
      full = b.toString('utf8', i + 43, p)
    if (/[\x00-\x1f�]/.test(name + full)) continue
    clubs.set(u(b, i), { id: u(b, i), uid: u(b, i + 4), name, full })
  }
  for (let i = 4; i < end - 60; i++) {
    if (scan) {
      i = scan.team(i, end - 60)
      if (i >= end - 60) break
    }
    // A nonzero byte at +13 excludes ten possible starts of the zero run.
    if (b[i + 13]) { i += 9; continue }
    if (b[i - 4] > 1 || view.getUint32(i + 4, true) || view.getUint32(i + 8, true) || b[i + 12]) continue
    const type = b[i - 3],
      team = u(b, i + 14) + 1,
      club = clubs.get(u(b, i))
    if (
      !club ||
      u(b, i + 18) !== u(b, i + 22) ||
      (![18, 19, 21].includes(type) && club.uid !== u(b, i + 18))
    )
      continue
    teams.set(team, club)
    // FM27: the senior team's manager EID is 33 bytes after the team ID.
    // Only trust a unique club, never a youth coach or an arbitrary ID hit.
    if (managerId && type === 100 && u(b, i + 39) === 0xffffffff && u(b, i + 47) === managerId)
      appointments.set(club.uid, club)
    for (let j = i + 26; j < i + 140; j++) {
      if (b[j] !== 255 || u(b, j) !== 4294967295) continue
      const n = w(b, j + 4)
      if (n < 1 || n > 140) continue
      const ids = new Set()
      for (let k = 0; k < n; k++) {
        const id = u(b, j + 6 + 4 * k)
        if (!id || id > 3000000) break
        ids.add(id)
      }
      const a = u(b, j + 6 + 4 * n),
        v = u(b, j + 10 + 4 * n)
      if (ids.size !== n || (!ids.has(a) && a !== 4294967295) || (!ids.has(v) && v !== 4294967295))
        continue
      // Keep the official senior squad separate from the current-club index.
      // A loaned player can belong to both the owner's and borrower's squads.
      if (type === 100 && club.uid === u(b, i + 18)) {
        firstTeams.set(club.uid, firstTeams.has(club.uid) ? null : ids)
      } else if ([18, 19, 21].includes(type)) {
        // A player on a second team can have a different current club (loan).
        club.youth ??= new Set()
        for (const id of ids) club.youth.add(id)
      }
      for (const id of ids) if (type === 100 || !squads.has(id)) squads.set(id, club)
      break
    }
  }
  const managedClub = appointments.size === 1 ? appointments.values().next().value : null
  return { teams, squads, clubs, firstTeams, managedClub }
}
function iso(year, day) {
  return new Date(Date.UTC(year, 0, day)).toISOString().slice(0, 10)
}
function identity(b, view, start, end, tables, year, dates, scan) {
  const [first, last, common] = tables
  const read = (p) => (p ? b.toString('utf8', p, p + b[p - 4]) : '')
  for (let i = start; i < end - 40; i++) {
    if (scan) {
      i = scan.identity(i, end - 40, year)
      if (i >= end - 40) break
    }
    if (view.getUint32(i + 15, true) > 200 || (b[i + 4] | b[i + 9] | b[i + 14])) continue
    const d = i + 19 + b[i + 15]
    if (d + 30 > end) continue
    const y = w(b, d + 2), day = w(b, d), country = w(b, d + 14)
    if (!day || day > 366 || y < year - 80 || y > year - 12 || country > 500) continue
    const a = first[u(b, i)],
      s = last[u(b, i + 5)],
      c = common[u(b, i + 10)]
    if ((!a && !s && !c) || (!u(b, i) && !u(b, i + 5))) continue
    const full = b.toString('utf8', i + 19, d).replace(/\s+/g, ' '),
      firstName = read(a), lastName = read(s),
      simple = [firstName, lastName].filter(Boolean).join(' ')
    const name = (read(c) || simple || full).replace(/\s+/g, ' ')
    if (!name || /[\x00-\x1f�]/.test(name + full)) continue
    let hidden = 0
    for (let k = d + 14; k < Math.min(end - 15, d + 220); k++) {
      if (w(b, k) === country && !u(b, k + 2) && !w(b, k + 6) && range(b, k + 8, 8, 20)) {
        hidden = k + 8
        break
      }
    }
    if (!hidden) continue
    const stamp = view.getUint32(d, true)
    if (!dates.has(stamp)) dates.set(stamp, iso(y, day))
    return {
      name,
      full: full || simple || name,
      simple,
      firstName,
      lastName,
      nation: nations[country] ?? '地区 ' + country,
      birth: dates.get(stamp),
      hidden,
      i,
    }
  }
}
function parse(b, scoring = rate, managerId) {
  const view = new DataView(b.buffer, b.byteOffset, b.length)
  const dates = new Map()
  const year = w(b, 52),
    day = w(b, 50) & 511
  check(year >= 2025 && year < 3000 && day >= 1 && day <= 366, '不支持此日期布局，请检查 FM27 版本')
  const date = iso(year, day)
  const today = Date.UTC(year, 0, day) / 86400000
  const scan = scanner(b)
  const { begin, end, tables } = pools(b, scan)
  const { teams, squads, clubs, firstTeams, managedClub } = clubIndex(b, begin, managerId, scan)
  const players = [],
    known = new Set()
  let blocks = 0
  for (let p = end + 62; p < b.length - 100; p++) {
    if (scan) {
      p = scan.player(p, b.length - 100)
      if (p >= b.length - 100) break
    }
    // The ability object and the person object have adjacent entity IDs.
    if (
      (b[p - 59] | b[p - 60] | b[p - 61]) ||
      !b[p - 39] ||
      b[p - 39] > 200 ||
      !b[p - 37] ||
      b[p - 37] > 200 ||
      !u(b, p - 54) ||
      u(b, p - 54) !== u(b, p - 50) ||
      !range(b, p - 15, 15, 20) ||
      !range(b, p, 54, 100)
    )
      continue
    const eid = u(b, p - 58) + 1
    if (eid < 2 || eid > 4000000) continue
    blocks++
    let q = p + 90
    const limit = Math.min(p + 200000, b.length - 16)
    while (q < limit) {
      if (scan) {
        q = scan.person(q, limit, eid)
        if (q >= limit) break
      }
      if (
        view.getUint32(q, true) === eid &&
        !b[q - 1] &&
        !b[q - 2] &&
        !b[q - 3] &&
        u(b, q + 4) > 0 &&
        u(b, q + 4) !== 4294967295 &&
        u(b, q + 4) === u(b, q + 8)
      )
        break
      q++
    }
    if (q >= limit || known.has(eid)) continue
    const person = identity(b, view, p + 84, q, tables, year, dates, scan)
    if (!person) continue
    const { name, full, simple, nation, birth, hidden } = person
    const contract = readContract(b, eid, person.i, p, teams, today)
    const loanClub = teams.get(contract.loanTeam)
    const club = loanClub || squads.get(eid) || teams.get(contract.team)
    const attrs = new Uint8Array(62)
    for (let k = 0; k < 54; k++) attrs[k] = Math.max(1, Math.round(b[p + k] / 5))
    if (hidden) attrs.set(b.subarray(hidden, hidden + 8), 54)
    const pos = b.subarray(p - 15, p)
    let best = 0
    for (let i = 1; i < 15; i++) if (pos[i] > pos[best]) best = i
    const age = year - Number(birth.slice(0, 4)) - (birth.slice(5) > date.slice(5) ? 1 : 0)
    const uid = u(b, q + 4),
      value = u(b, p + 54)
    if (!club && !contract.team && value === 0) contract.status = '疑似自由身'
    const { score, used } = scoring(attrs, false, best)
    players.push({
      name,
      firstName: person.firstName,
      lastName: person.lastName,
      simple,
      full,
      nation,
      birth,
      age,
      uid,
      eid,
      club: club?.name || '',
      clubUid: club?.uid,
      loanClub: loanClub?.name || '',
      clubFull: club?.full,
      team: contract.team,
      wage: contract.wage,
      expiry: contract.expiry,
      daysLeft: contract.daysLeft,
      listed: contract.listed,
      loanListed: contract.loanListed,
      onLoan: contract.onLoan,
      listedSince: contract.listedSince,
      loanTeam: contract.loanTeam,
      loanExpiry: contract.loanExpiry,
      status: contract.status,
      owner: contract.owner,
      release: contract.release,
      conditional: contract.conditional,
      storedAsk: contract.storedAsk,
      asking: contract.asking,
      offerDate: contract.offerDate,
      score,
      used,
      search: null,
      english: '', englishSearch: '',
      benchmark: null, bargain: null, feeBenchmark: null, transferIndex: null,
      costBenchmark: null, costIndex: null,
      fee: null, source: null, weekly: null, salary: null, cost: null, plan: null,
      height: w(b, p + 82),
      value: value <= 1000000000 ? value : null,
      ca: b[p - 39],
      pa: b[p - 37],
      best,
      pos,
      attrs,
      p,
      hidden,
    })
    known.add(eid)
    p = q + 11
  }
  check(players.length > 0, '没有识别到完整球员记录')
  return { players, firstTeams, clubs, managedClub, date, stats: { blocks, clubs: clubs.size, teams: teams.size, squads: squads.size } }
}
module.exports = { parse, clubIndex }
