'use strict'
// FM27 serializes the internal ID and two identifiers AFTER each body.
// Team IDs, club IDs and player EIDs belong to separate namespaces.
const u = (b, i) => b.readUInt32LE(i)
const w = (b, i) => b.readUInt16LE(i)
const valid = id => id > 0 && id < 0xffffffff

// The previous table ends with an empty list, a flag and its last UID.
// The next starts with a row count and a zero byte.
function* headers(b, tag, limit, scan) {
  const end = limit - 64
  for (let i = 18; i < end; i++) {
    if (scan?.header) {
      i = scan.header(i, end, tag)
      if (i >= end) break
    }
    if (b[i] !== tag || b[i - 1] || b[i - 10] !== 1 || u(b, i - 14)) continue
    const count = u(b, i - 5)
    if (count && count <= 1000000 && valid(u(b, i - 9)) && u(b, i - 9) === u(b, i - 18))
      yield { start: i, count }
  }
}
function footer(b, i, limit, last) {
  if (i + 9 > limit) return false
  const at = i + 4 + 12 * u(b, i)
  return at + 5 <= limit && b[at] === 1 && u(b, at + 1) === last
}

// Each optional label is [u32 byte length, bytes, one opaque byte].
// Locating the IDs only needs the lengths. A translation, invalid UTF-8,
// or an unfamiliar suffix must not invalidate unrelated teams' rosters.
function teamTrailer(b, start, limit) {
  let j = start
  for (let field = 0; field < 2; field++) {
    if (j + 5 > limit) return -1
    j += 5 + u(b, j)
  }
  return j + 12 <= limit ? j : -1
}

function readTeams(b, { start, count }, limit) {
  if (count * 86 > limit - start) return
  const rows = new Array(count), sizes = new Map()
  let i = start, last
  for (let k = 0; k < count; k++) {
    const tag = b[i]
    if (tag !== 10 && tag !== 11) return
    // National sides have an extra counted block. Consume their whole
    // records without treating their country references as club IDs.
    if (i + (tag === 10 ? 86 : 140) > limit) return
    const q = i + (tag === 10 ? 30 : 84 + 10 * b[i + 54])
    if (q + 56 > limit) return
    const n = w(b, q + 4), link = q + 30 + 4 * n
    if (link + 26 > limit || b[link - 5] !== tag - 10 || b[link - 4] > 1) return
    const j = teamTrailer(b, link + 4, limit)
    if (j < 0) return
    const id = u(b, j), uid = u(b, j + 4)
    if (!valid(uid) || id >= count || rows[id]) return
    const club = tag === 10 ? u(b, link) : null
    if (club !== null) sizes.set(club, (sizes.get(club) || 0) + 1)
    rows[id] = { club, uid, secondary: u(b, j + 8), type: b[link - 6],
      maxAgeCode: b[link - 3], manager: u(b, q - 9), q, n }
    last = uid
    i = j + 12
  }
  if (footer(b, i, limit, last)) return { start, rows, sizes }
}
function labelAt(b, i, limit) {
  if (b[i] !== 0 || i + 35 > limit) return
  const full = i + 31, short = full + u(b, full - 4) + 4
  if (short > limit || short <= full + 4 || short > full + 304) return
  const end = short + u(b, short - 4)
  if (end > limit || end <= short || end > short + 200) return
  const name = b.toString('utf8', short, end), long = b.toString('utf8', full, short - 4)
  if (!/[\x00-\x1f�]/.test(name + long)) return { name, full: long, end }
}
// Walk the two byte-counted ID lists, three u16-counted ID lists and
// remaining 16- and 28-byte entries to find the club's own trailer.
function closing(b, y, limit) {
  let p = y + 1 + 4 * b[y]
  if (p >= limit) return -1
  p += 1 + 4 * b[p]
  for (let k = 0; k < 3; k++) {
    if (p + 2 > limit) return -1
    p += 2 + 4 * w(b, p)
  }
  if (p >= limit) return -1
  p += 1 + 16 * b[p]
  if (p + 2 > limit) return -1
  p += 2 + 28 * w(b, p)
  return p + 12 <= limit ? p : -1
}
function readClubs(b, { start, count }, table) {
  const { rows, sizes, start: limit } = table
  if (count < sizes.size || count * 83 > limit - start) return
  const clubs = new Map(), seen = new Set()
  let i = start, last, linked = 0
  for (let k = 0; k < count; k++) {
    const special = b[i] === 12
    const label = special ? null : labelAt(b, i, limit)
    if (!special && !label) return
    // Variable fields before the team list are not fully decoded. Bound
    // the search and require an exact set of independently read back-links.
    const first = special ? i + 60 : label.end + 66
    let bound = Math.min(limit - 22, special ? first + 1 : first + 65536)
    let found
    for (let y = first; y < bound; y++) {
      const n = b[y]
      if (n) {
        const t = rows[u(b, y + 1)]
        if (!t || sizes.get(t.club) !== n) continue
      }
      const j = closing(b, y, limit)
      if (j < 0 || (found && j >= found.j)) continue
      const id = u(b, j), uid = u(b, j + 4), secondary = u(b, j + 8)
      if (id >= count || seen.has(id) || !valid(uid) || (sizes.get(id) || 0) !== n) continue
      if (!n && uid !== secondary) continue
      if (k + 1 < count && b[j + 12] !== 12 && !labelAt(b, j + 12, limit)) continue
      let main = null
      const ids = []
      for (let m = 0; m < n; m++) {
        const key = u(b, y + 1 + m * 4), t = rows[key]
        if (!t || t.club !== id || ids.includes(key)) break
        ids.push(key)
        if (t.uid === uid && t.secondary === secondary) main = key
      }
      if (ids.length !== n || (!special && n && main === null)) continue
      found = { j, id, uid, main, ids, affiliateAt: y + 1 + 4 * n }
      // A bogus length can jump over whole records. Prefer the earliest
      // confirmed boundary, even if the vector starts later.
      bound = Math.min(bound, j - 10)
    }
    if (!found) return
    const { id, uid, main, ids, j, affiliateAt } = found
    seen.add(id)
    if (ids.length) linked++
    if (label) {
      const club = { id, uid, name: label.name, full: label.full, main, ids }
      // The second counted list references teams stored by other clubs.
      // Keep them separate from the club's own verified roster.
      if (b[affiliateAt]) club.affiliates = Array.from({ length: b[affiliateAt] },
        (_, m) => u(b, affiliateAt + 1 + 4 * m))
      clubs.set(id, club)
    }
    last = uid
    i = j + 12
  }
  if (linked === sizes.size && footer(b, i, limit, last)) return clubs
}

function indexTables(b, rows, clubs, managerId) {
  const teams = new Map(), members = new Map(), firstTeams = new Map(), squads = new Map()
  const jobs = []
  for (const club of clubs.values()) {
    for (const key of club.ids) {
      const t = rows[key]
      teams.set(key, club)
      const senior = key === club.main && t.type === 0
      if (managerId && senior && t.manager === managerId) jobs.push(club)
      if (!t.n) continue
      const ids = new Set()
      for (let m = 0; m < t.n; m++) {
        const eid = u(b, t.q + 6 + m * 4)
        if (!valid(eid) || ids.has(eid)) return
        ids.add(eid)
      }
      members.set(key, ids)
      if (senior) firstTeams.set(club.uid, firstTeams.has(club.uid) ? null : ids)
      club.roster ??= new Set()
      for (const eid of ids) {
        club.roster.add(eid)
        // Only a unique club can serve as a fallback for a missing player field.
        if (!squads.has(eid)) squads.set(eid, club)
        else if (squads.get(eid) !== club) squads.set(eid, null)
      }
    }
  }
  const controlling = new Map()
  for (const club of clubs.values()) {
    if (!club.affiliates) continue
    for (const key of club.affiliates) {
      if (teams.has(key) && teams.get(key) !== club)
        controlling.set(key, controlling.has(key) ? null : club)
    }
  }
  return { teams, members, squads, clubs, controlling, firstTeams,
    managedClub: jobs.length === 1 ? jobs[0] : null }
}
function relations(b, end, managerId, scan) {
  for (const header of headers(b, 11, end, scan)) {
    const table = readTeams(b, header, end)
    if (!table) continue
    for (const h of headers(b, 0, table.start, scan)) {
      if (!labelAt(b, h.start, table.start)) continue
      const clubs = readClubs(b, h, table)
      if (clubs) return indexTables(b, table.rows, clubs, managerId)
    }
  }
}
module.exports = { relations, teamTrailer }
