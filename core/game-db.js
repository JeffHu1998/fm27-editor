'use strict'
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const { catalog, unpack, check } = require('./archive')

function databaseAt(root) {
  for (const dir of [path.join(root, 'shared/data/database/db/2700/2700_fm'), root]) {
    if (['lang', 'client', 'people'].every(k => fs.existsSync(path.join(dir, k + '_db.dat')))) return dir
  }
}
function findDatabase(config) {
  const libraries = new Set()
  try {
    const saved = fs.readFileSync(config, 'utf8').trim()
    const dir = path.isAbsolute(saved) && databaseAt(saved)
    if (dir) return dir
  } catch { /* First launch. */ }
  if (process.platform !== 'win32') return
  for (const base of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]) {
    if (!base) continue
    const steam = path.join(base, 'Steam')
    libraries.add(steam)
    try {
      const vdf = fs.readFileSync(path.join(steam, 'steamapps/libraryfolders.vdf'), 'utf8')
      for (const [, folder] of vdf.matchAll(/"path"\s*"([A-Za-z]:\\[^"]+)"/gi))
        libraries.add(path.normalize(folder))
    } catch { /* Steam may be installed elsewhere. */ }
  }
  for (const drive of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    libraries.add(drive + ':\\SteamLibrary')
    libraries.add(drive + ':\\Steam')
  }
  for (const lib of libraries) {
    const dir = databaseAt(path.join(lib, 'steamapps/common/Football Manager 27'))
    if (dir) return dir
  }
}
function readTable(dir, key) {
  const file = path.join(dir, key + '_db.dat')
  check(fs.statSync(file).size < 160 * 1024 * 1024)
  const raw = fs.readFileSync(file).subarray(12)
  const { entries } = catalog(raw)
  return name => {
    const e = entries.find(e => e.name === name + '.dat')
    check(e && e.size <= 40 * 1024 * 1024)
    const d = unpack(raw.subarray(e.start, e.start + e.length), e.size)
    check(d.length === e.size && d.toString('ascii', 2, 6) === 'tad.')
    return d
  }
}
function namePool(data) {
  const n = data.readUInt32LE(8)
  check(n && n < 2000000)
  const offsets = new Uint32Array(n)
  const extra = new Map()
  for (let i = 12; i < data.length;) {
    const id = data.readUInt32LE(i), size = data.readUInt32LE(i + 4)
    check(id < n && size <= 512 && i + 8 + size <= data.length)
    offsets[id] = i + 8
    i += 8 + size
  }
  return {
    extra,
    get(id) {
      if (id === 0xffffffff) return ''
      const j = offsets[id]
      return j ? data.toString('utf8', j, j + data.readUInt32LE(j - 4)) : extra.get(id)
    },
  }
}
// FM27 2700: three name references (with optional inline definitions), full
// name, birthday, variable data, then the repeated UID at the record boundary.
const marker = Buffer.from('01006c0701006c07ffffffffffffffff01006c07', 'hex')
function record(b, start, end, tables, wanted, found) {
  let i = start + 29
  if (i + 40 > end) return
  const ids = []
  for (let k = 0; k < 3; k++) {
    if (i + 9 > end) return
    const id = b.readUInt32LE(i), inline = b[i + 4]
    ids.push(id)
    i += 5
    if (inline === 1) {
      const size = b.readUInt32LE(i)
      if (size > 512 || i + size + 20 > end || b.readUInt32LE(i + 4 + size) !== id) return
      tables[k].extra.set(id, b.toString('utf8', i + 4, i + 4 + size))
      i += size + 20
    } else if (inline) return
  }
  if (i + 4 > end) return
  const d = i + 4 + b.readUInt32LE(i)
  if (d > i + 516 || d + 40 > end || b[d + 13] !== 2) return
  const idsForDate = wanted.get(b.readUInt32LE(d))
  if (!idsForDate) return
  for (let j = d + 32; j + 8 <= Math.min(end, d + 16384); j++) {
    if (b[j - 5] || b[j - 6] || b[j - 1] || b[j - 2] > 12 || b[j] !== b[j + 4] ||
        b[j + 1] !== b[j + 5] || b[j + 2] !== b[j + 6] || b[j + 3] !== b[j + 7]) continue
    const uid = b.readUInt32LE(j)
    if (!idsForDate.has(uid)) continue
    const [first, last, common] = ids.map((id, k) => tables[k].get(id))
    const simple = first != null && last != null && [first, last].filter(Boolean).join(' ')
    const name = common || simple || b.toString('utf8', i + 4, d)
    if (name && !/[\p{Cc}�]/u.test(name)) found.set(uid, name)
    return
  }
}
async function englishNames(dir, players) {
  const wanted = new Map(), found = new Map()
  for (const p of players) {
    if (!/\p{Script=Han}/u.test(p.name)) continue
    const year = Number(p.birth.slice(0, 4))
    const dob = year * 65536 + 1 + (Date.parse(p.birth) - Date.UTC(year, 0, 1)) / 86400000
    if (!wanted.has(dob)) wanted.set(dob, new Set())
    wanted.get(dob).add(p.uid)
  }
  if (!wanted.size) return found
  const table = readTable(dir, 'client')
  const pools = [0, 1, 2].map(k => namePool(table('name_table_extra_' + k)))
  // Avoid holding another ~430 MiB alongside the open save. Keep the incomplete
  // person until the next marker, including markers split between chunks.
  const file = path.join(dir, 'people_db.dat')
  check(fs.statSync(file).size < 160 * 1024 * 1024)
  const input = fs.createReadStream(file, { start: 12, highWaterMark: 512 * 1024 })
  const stream = zlib.createZstdDecompress({ chunkSize: 1024 * 1024 })
  input.on('error', err => stream.destroy(err))
  let carry = Buffer.alloc(0), size = 0
  try {
    for await (const chunk of input.pipe(stream)) {
      size += chunk.length
      check(size <= 768 * 1024 * 1024)
      const b = Buffer.concat([carry, chunk])
      let i = b.indexOf(marker)
      while (i >= 0) {
        const next = b.indexOf(marker, i + marker.length)
        if (next < 0) break
        record(b, i, next, pools, wanted, found)
        i = next
      }
      carry = b.subarray(i < 0 ? -marker.length : i)
      check(carry.length <= 1024 * 1024)
    }
    if (carry.subarray(0, marker.length).equals(marker))
      record(carry, 0, carry.length, pools, wanted, found)
  } finally {
    input.destroy()
    stream.destroy()
  }
  return found
}
module.exports = { findDatabase, databaseAt, readTable, englishNames }
