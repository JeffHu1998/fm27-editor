'use strict'
const { check } = require('./archive')
const { nations } = require('./schema')
const { rate } = require('./ratings')
const { readContract } = require('./contracts')
const { scanner } = require('./scan')
const { relations, teamTrailer } = require('./relations')
const { decodeIntake } = require('./intake')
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
      // Some saves append generated names after an empty slot. Once the
      // dense prefix is established, use the declared count and exact IDs.
      const count = i >= 4 ? u(b, i - 4) : 0
      if (last + 1 === n && count > n && count <= 4000000) {
        let next = j
        for (let id = n; id < count; id++) {
          if (next + 8 > b.length || u(b, next) !== id) break
          const size = u(b, next + 4)
          if (size > 251 || next + 8 + size > b.length) break
          next += 8 + size
          if (id + 1 === count) {
            j = next
            last = id
          }
        }
      }
      const table = new Uint32Array(last + 1)
      for (let k = i; k < j; k += 8 + b[k + 4]) if (b[k + 4]) table[u(b, k)] = k + 8
      tables.push(table)
      if (tables.length === 3) return { tables, begin, end: j }
    }
    i = n > 32 ? j : i + 1
  }
  throw Error('未找到完整的 FM27 姓名表')
}
const NONE = 0xffffffff
function trailer(b, i) {
  const uid = u(b, i + 4)
  return uid && uid !== NONE && uid === u(b, i + 8) && u(b, i) < 1000000
}
function clubHeader(b, i) {
  if (b[i + 12] !== 0) return false
  for (let k = i + 13; k <= i + 25; k += 4) {
    const country = u(b, k)
    if (country > 500 && country !== NONE) return false
  }
  return true
}
function clubLabel(b, i, end) {
  if (i + 47 > end) return null
  const len = u(b, i + 39), p = i + 43 + len
  if (!len || len > 300 || p + 4 > end) return null
  const short = u(b, p)
  if (!short || short > 200 || p + 4 + short > end) return null
  const name = b.toString('utf8', p + 4, p + 4 + short),
    full = b.toString('utf8', i + 43, p)
  return /[\x00-\x1f�]/.test(name + full) ? null : { name, full, end: p + 4 + short }
}
// Both tables store [internal ID, UID, UID] at the END of each record.
// Only close a pending name at its own trailer. Country references can
// differ for clubs competing abroad. Tag 12 starts an unnamed record.
function readClubs(b, end, scan) {
  const clubs = new Map()
  let pending = null
  for (let i = 0; i + 12 <= end; i++) {
    if (scan && i < end - 12) i = scan.club(i, end - 12)
    if (i + 12 < end && b[i + 12] !== 0 && b[i + 12] !== 12) continue
    if (!trailer(b, i)) continue
    const header = i + 29 <= end && clubHeader(b, i)
    if (!header && i + 12 !== end && b[i + 12] !== 12) continue
    const id = u(b, i), uid = u(b, i + 4)
    const label = header && clubLabel(b, i, end)
    if (id === 0 && label) {
      // The first body follows the table count instead of another trailer.
      for (let k = i - 47; k >= Math.max(0, i - 65536); k--) {
        if (b[k + 11] || !u(b, k + 7) || u(b, k + 7) > 1000000 || !clubHeader(b, k)) continue
        const first = clubLabel(b, k, i)
        if (first) {
          clubs.set(0, { id, uid, name: first.name, full: first.full })
          break
        }
      }
    }
    if (pending && pending.id === id && pending.end <= i) {
      clubs.set(id, { id, uid, name: pending.name, full: pending.full })
      pending = null
    }
    if (label) pending = { id: id + 1, ...label }
  }
  return clubs
}

// q precedes the counted member vector. Share the framing with the full reader.
function teamRecord(b, q, end, expected) {
  if (q + 56 > end) return null
  const count = w(b, q + 4), link = q + 30 + 4 * count
  if (count > 500 || link + 26 > end || b[link - 5] || b[link - 4] > 1) return null
  const j = teamTrailer(b, link + 4, end)
  if (j < 0 || u(b, j) !== expected || !trailer(b, j)) return null
  return { count, link, uid: u(b, j + 4), named: j !== link + 14 }
}
function clubIndex(b, end, managerId, scan) {
  const appointments = new Map(), clubs = readClubs(b, end, scan),
    teams = new Map(), squads = new Map(), firstTeams = new Map()
  const limit = end - (42 + 56) + 1
  for (let i = 0; i < limit; i++) {
    if (scan) {
      i = scan.team(i, limit)
      if (i >= limit) break
    }
    const tag = b[i + 12]
    if (tag !== 10 || !trailer(b, i)) continue
    const team = u(b, i) + 1
    const q = i + 42
    const record = teamRecord(b, q, end, team)
    if (!record) continue
    const { count, link, uid, named } = record
    const type = b[link - 6], club = clubs.get(u(b, link))
    if (!club || (!named && uid !== club.uid)) continue
    teams.set(team, club)
    const senior = type === 0 && uid === club.uid
    if (managerId && senior && u(b, q - 17) === NONE && u(b, q - 9) === managerId)
      appointments.set(club.uid, club)
    if (!count) continue
    const ids = new Set()
    for (let k = 0; k < count; k++) {
      const id = u(b, q + 6 + 4 * k)
      if (!id || id > 3000000) break
      ids.add(id)
    }
    const a = u(b, link - 24), v = u(b, link - 20)
    if (ids.size !== count || (!ids.has(a) && a !== NONE) || (!ids.has(v) && v !== NONE))
      continue
    if (senior) {
      firstTeams.set(club.uid, firstTeams.has(club.uid) ? null : ids)
    } else if ([9, 10, 11, 12, 18].includes(type)) {
      club.youth ??= new Set()
      for (const id of ids) club.youth.add(id)
    }
    // An all-star selection can share the player with a regular senior team.
    // Keep both official lists, but don't overwrite a club with a selection
    // that has neither competition reference. Explicit loans still take priority.
    const regular = senior && (u(b, i + 17) !== NONE || u(b, i + 21) !== NONE)
    for (const id of ids) if (regular || !squads.has(id)) squads.set(id, club)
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
    const commonId = u(b, i + 10)
    if ([u(b, i), u(b, i + 5), commonId].some(id => id !== NONE && id >= 4000000)) continue
    const a = first[u(b, i)],
      s = last[u(b, i + 5)],
      c = common[commonId] || first[commonId] || last[commonId]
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
      nationId: country,
      firstName,
      lastName,
      nation: nations[country] ?? '地区 ' + country,
      birth: dates.get(stamp),
      hidden,
      i,
    }
  }
}
function personGender(bytes, closingEid) {
  // FM27 stores gender in bit 4 of the person flags. Other bits vary independently.
  return bytes[closingEid - 7] & 0x10 ? 'female' : 'male'
}

function parse(b, scoring = rate, managerId, regeneration) {
  const view = new DataView(b.buffer, b.byteOffset, b.length)
  const dates = new Map()
  const year = w(b, 52),
    day = w(b, 50) & 511
  check(year >= 2025 && year < 3000 && day >= 1 && day <= 366, '无法读取存档日期，请检查 FM27 版本')
  const date = iso(year, day)
  const today = Date.UTC(year, 0, day) / 86400000
  const scan = scanner(b)
  const { begin, end, tables } = pools(b, scan)
  const index = relations(b, begin, managerId, scan) || clubIndex(b, begin, managerId, scan)
  const { teams, members, squads, clubs, firstTeams, managedClub } = index
  const intake = decodeIntake(regeneration, managedClub, date, (table, id) => {
    const p = tables[table][id] || (table === 2 && (tables[0][id] || tables[1][id]))
    return p ? b.toString('utf8', p, p + b[p - 4]) : ''
  })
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
      (u(b, p - 54) !== u(b, p - 50) && b[p - 46] !== 2) ||
      !range(b, p - 15, 15, 20) ||
      !range(b, p, 54, 100)
    )
      continue
    const eid = u(b, p - 58) + 1
    if (eid < 2 || eid > 4000000) continue
    const current = u(b, p - 23)
    const direct = members?.get(current)?.has(eid) ? teams.get(current) : null
    // Some generated players have different identifiers. Require the
    // player's own team to confirm its EID before accepting this layout.
    const extended = b[p - 46] === 2 && direct
    if (!extended && u(b, p - 54) !== u(b, p - 50)) continue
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
        (u(b, q + 4) === u(b, q + 8) ||
          (extended && u(b, q + 4) === u(b, p - 54) + 1 && u(b, q + 8) !== 0))
      )
        break
      q++
    }
    if (q >= limit || known.has(eid)) continue
    const person = identity(b, view, p + 84, q, tables, year, dates, scan)
    if (!person) continue
    const { name, full, simple, nation, birth, hidden } = person
    const contract = readContract(b, eid, person.i, p, teams, today, index.controlling)
    const loanClub = teams.get(contract.loanTeam)
    const club = direct || loanClub || squads.get(eid) || teams.get(contract.team)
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
    const { score, rawScore, used } = scoring(attrs, false, best)
    players.push({
      name,
      firstName: person.firstName,
      gender: personGender(b, q),
      lastName: person.lastName,
      simple,
      full,
      nation,
      nationId: person.nationId,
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
      contractStart: contract.contractStart,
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
      rawScore,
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
  check(players.length > 0, '未找到资料完整的球员')
  return { players, firstTeams, clubs, managedClub, members, date, intake,
    stats: { blocks, clubs: clubs.size, teams: teams.size, squads: squads.size, verified: !!members } }
}
module.exports = { parse, clubIndex, personGender }
