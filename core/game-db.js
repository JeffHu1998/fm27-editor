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
function record(b, start, end, tables, index, view) {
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
  // Keep only candidate UIDs and name references. The save supplies the exact
  // (birthday, UID) pairs later, so the two databases can be read concurrently.
  const limit = Math.min(end, d + 16384) - 8
  const row = index.length
  index.reserve(5 + limit - d)
  const data = index.data
  let next = row + 5
  for (let j = d + 32; j <= limit; j++) {
    const uid = view.getUint32(j, true)
    if (!uid || uid === 0xffffffff || uid !== view.getUint32(j + 4, true) ||
        b[j - 5] || b[j - 6] || b[j - 1] || b[j - 2] > 12) continue
    data[next++] = uid
  }
  if (next === row + 5) return
  data[row] = next
  data[row + 1] = b.readUInt32LE(d)
  for (let k = 0; k < 3; k++) data[row + 2 + k] = ids[k]
  if (d > i + 4) index.full.set(row, b.toString('utf8', i + 4, d))
  index.length = next
}
function wantedNames(players) {
  const wanted = new Map()
  for (const p of players) {
    if (!/\p{Script=Han}/u.test(p.name)) continue
    const year = Number(p.birth.slice(0, 4))
    const dob = year * 65536 + 1 + (Date.parse(p.birth) - Date.UTC(year, 0, 1)) / 86400000
    if (!wanted.has(dob)) wanted.set(dob, new Set())
    wanted.get(dob).add(p.uid)
  }
  return wanted
}
async function indexNames(dir) {
  const index = {
    data: new Uint32Array(1 << 20), length: 0, full: new Map(),
    reserve(n) {
      if (this.length + n <= this.data.length) return
      check(this.data.length < 1 << 24)
      const larger = new Uint32Array(this.data.length * 2)
      larger.set(this.data)
      this.data = larger
    },
  }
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
      const view = new DataView(b.buffer, b.byteOffset, b.length)
      let i = b.indexOf(marker)
      while (i >= 0) {
        const next = b.indexOf(marker, i + marker.length)
        if (next < 0) break
        record(b, i, next, pools, index, view)
        i = next
      }
      carry = b.subarray(i < 0 ? -marker.length : i)
      check(carry.length <= 1024 * 1024)
    }
    if (carry.subarray(0, marker.length).equals(marker))
      record(carry, 0, carry.length, pools, index, new DataView(carry.buffer, carry.byteOffset, carry.length))
  } finally {
    input.destroy()
    stream.destroy()
  }
  return function resolve(wanted) {
    const found = new Map(), data = index.data
    for (let row = 0; row < index.length; row = data[row]) {
      const ids = wanted.get(data[row + 1])
      if (!ids) continue
      for (let j = row + 5; j < data[row]; j++) {
        const uid = data[j]
        if (!ids.has(uid)) continue
        const [first, last, common] = pools.map((table, k) => table.get(data[row + 2 + k]))
        const simple = first != null && last != null && [first, last].filter(Boolean).join(' ')
        const name = common || simple || index.full.get(row)
        if (name && !/[\p{Cc}�]/u.test(name)) found.set(uid, name)
        break
      }
    }
    return found
  }
}
async function englishNames(dir, players) {
  const wanted = wantedNames(players)
  return wanted.size ? (await indexNames(dir))(wanted) : new Map()
}
module.exports = { findDatabase, databaseAt, readTable, englishNames, indexNames, wantedNames }
