'use strict'
// Offline integration test. The Python reference runs in a separate process.
// node --expose-gc tests/cross-check.js one.fm two.fm ...
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { humanManager } = require('../core/collections')
const { open } = require('../core/archive')
const { parse } = require('../core/reader')
const { regeneration } = require('../core/intake')

function reference(file) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-check-'))
  const out = path.join(tmp, 'reference.json')
  try {
    execFileSync(process.env.PYTHON || 'python3', [path.join(__dirname, 'reference.py'), file, out], { stdio: 'inherit' })
    return JSON.parse(fs.readFileSync(out, 'utf8'))
  } finally {
    if (fs.existsSync(out)) fs.unlinkSync(out)
    fs.rmdirSync(tmp)
  }
}

function compare(file, ref = reference(file)) {
  const raw = fs.readFileSync(file)
  assert.equal(ref.version, '0.23.0')
  assert.equal(ref.sha256, createHash('sha256').update(raw).digest('hex'))
  const { bytes, entries } = open(raw)
  const { players, date, stats, members, intake } =
    parse(bytes, undefined, humanManager(raw, entries), regeneration(raw, entries))
  assert.ok(stats.verified)
  // The reference join key is the preceding person header, NOT the game UID.
  // Check one-to-one correspondence, then compare the closing UID separately.
  const byHeader = new Map(ref.rows.map(row => [row[0], row]))
  assert.equal(byHeader.size, ref.rows.length)
  const counts = { players: players.length, intake: intake.length, noTerms: 0, noUid: 0,
    noIdentity: 0, noRegistration: 0, contracts: 0, loaned: 0, placeholders: 0 }
  for (const p of players) {
    const id = bytes.readUInt32LE(p.p - 54)
    const row = byHeader.get(id)
    assert.ok(row && byHeader.delete(id), 'unmatched player header')
    const [, uid, name, birth, nation, ca, pa, team, , value, employer, wage, expiry, loan,
      loanEnd, height, , chain] = row
    const eq = (a, b, key) => assert.equal(a, b, key + ' for EID ' + p.eid)
    if (uid == null) counts.noUid++
    else eq(p.uid, uid, 'UID')
    if (birth == null) counts.noIdentity++
    else {
      eq(p.birth, birth, 'birth')
      eq(p.nationId, nation, 'nation')
      eq(p.name, name, 'name')
    }
    eq(p.ca, ca, 'CA')
    eq(p.pa, pa, 'PA')
    eq(p.height, height, 'height')
    eq(bytes.readUInt32LE(p.p - 23), team ?? 0xffffffff, 'registration')
    if (team == null) counts.noRegistration++
    else assert.ok(members.get(team)?.has(p.eid), 'missing team backlink')
    if (p.value === 300000000) counts.placeholders++
    eq(p.value === 0 || p.value === 300000000 ? null : p.value, value, 'valuation')
    // The reference can also return dates from outside a contract, or
    // registrations without terms. Do not silently promote those to wages.
    if (!chain.some(r => r[4]) && (employer != null || expiry != null)) {
      counts.noTerms++
      eq(p.team, null, 'unverified employer')
      eq(p.wage, null, 'unverified wage')
      eq(p.expiry, null, 'unverified expiry')
    } else {
      eq(p.team, employer, 'contract team')
      eq(p.wage, wage, 'wage')
      eq(p.expiry, expiry, 'expiry')
      if (employer != null) counts.contracts++
    }
    eq(p.onLoan, loan === true, 'loan')
    eq(p.loanExpiry, loanEnd, 'loan end')
    if (loan) counts.loaned++
  }
  for (const row of byHeader.values()) assert.equal(row[5], 0, 'missing positive CA player')
  return { date, ...counts, zeroCA: byHeader.size }
}

if (require.main === module) {
  const files = process.argv.slice(2)
  assert.ok(files.length, '请传入需要交叉验证的存档路径')
  for (const file of files) {
    console.log(compare(file))
    global.gc?.()
  }
}
module.exports = { compare }
