'use strict'
const fs = require('node:fs')
const z = require('node:zlib')
const magic = Buffer.from('0201666d662e080000', 'hex')
function check(condition, message = '存档损坏或格式不支持') {
  if (!condition) throw new Error(message)
}
function unpack(data, limit, exactSize = false) {
  try {
    // A single output chunk avoids concatenating a second copy of the DB.
    // Never preallocate a large buffer on the strength of a tiny frame.
    const direct = exactSize && limit >= 1024 * 1024 && limit <= 512 * 1024 * 1024 && limit <= data.length * 8
    const chunkSize = direct ? limit + 1 : limit >= 8 * 1024 * 1024 ? 1024 * 1024 : 16384
    return z.zstdDecompressSync(data, { maxOutputLength: limit, chunkSize })
  } catch {
    throw new Error('无法解压存档，请等游戏保存完毕后重试。')
  }
}
function catalog(data) {
  check(data.length > 44)
  const end = Number(data.readBigUInt64LE(9)) + 18
  check(end >= 35 && end < data.length)
  check(data.subarray(end - 9, end).equals(magic))
  const manifest = unpack(data.subarray(end), 32 * 1024 * 1024)
  let pos = 0
  const int = () => {
    const n = manifest.readUInt32LE(pos)
    pos += 4
    return n
  }
  function str() {
    const n = int()
    check(n <= 4096 && pos + n <= manifest.length)
    pos += n
    return manifest.toString('utf8', pos - n, pos)
  }
  const entries = []
  function directory(depth) {
    check(depth < 12)
    str()
    const count = int()
    for (let i = 0; i < count; i++) {
      let name = str()
      for (let j = 0; ; j++) {
        check(j < 16)
        const part = str()
        name += part
        if (part.startsWith('.')) break
      }
      const [offset, length, size] = [0, 8, 16].map((k) => Number(manifest.readBigUInt64LE(pos + k)))
      check(offset >= 0 && length > 0 && offset + length + 26 <= end - 9)
      entries.push({ name, pos, start: offset + 26, length, size })
      pos += 40
    }
    const kids = int()
    for (let i = 0; i < kids; i++) directory(depth + 1)
  }
  directory(0)
  return { manifest, entries, end }
}
function index(data) {
  check(data.subarray(0, 9).equals(magic), '请选择 FM27 的 .fm 存档。')
  const { manifest, entries, end } = catalog(data)
  const db = entries.find((x) => x.name === 'game_db.dat')
  const info = entries.find((x) => x.name === 'game_info.dat')
  check(db && info && db.size <= 1900000000)
  const version = unpack(data.subarray(info.start, info.start + info.length), 4e6)
  const build = version.toString('utf8', 12, 12 + version.readUInt32LE(8))
  check(/^27\./.test(build), '目前仅支持 FM27 存档')
  return { db, build, manifest, entries, end }
}
function open(data) {
  const meta = index(data),
    { db } = meta
  const bytes = unpack(data.subarray(db.start, db.start + db.length), db.size, true)
  check(bytes.length === db.size && bytes.toString('ascii', 2, 6) === 'tad.')
  return { ...meta, bytes }
}
// Preserve every other compressed member verbatim.
function saveCopy(data, bytes, file, youth) {
  const { db, manifest, entries, end } = index(data)
  check(bytes || youth, '尚未修改数据')
  const replacements = new Map()
  if (bytes) replacements.set(db, bytes)
  if (youth) {
    const matches = entries.filter(e => e.name === 'regeneration_manager.dat')
    check(matches.length === 1, '青训数据缺失或重复')
    replacements.set(matches[0], youth)
  }
  const sorted = [...entries].sort((a, b) => a.start - b.start)
  check(sorted.filter(e => e.name === 'game_db.dat').length === 1 &&
    sorted.every((e, i) => !i || e.start >= sorted[i - 1].start + sorted[i - 1].length),
    '存档数据重复或重叠，已取消保存')
  const pack = (buf) =>
    z.zstdCompressSync(buf, {
      params: {
        [z.constants.ZSTD_c_checksumFlag]: 1,
        [z.constants.ZSTD_c_compressionLevel]: 3,
      },
    })
  const header = Buffer.from(data.subarray(0, 26))
  const chunks = [header]
  let delta = 0, cursor = 26
  for (const entry of sorted) {
    if (delta) manifest.writeBigUInt64LE(BigInt(entry.start - 26 + delta), entry.pos)
    const replacement = replacements.get(entry)
    if (!replacement) continue
    check(replacement.length === entry.size)
    const frame = pack(replacement)
    chunks.push(data.subarray(cursor, entry.start), frame)
    cursor = entry.start + entry.length
    manifest.writeBigUInt64LE(BigInt(frame.length), entry.pos + 8)
    delta += frame.length - entry.length
  }
  header.writeBigUInt64LE(BigInt(end - 18 + delta), 9)
  chunks.push(data.subarray(cursor, end), pack(manifest))
  const fd = fs.openSync(file, 'wx')
  try {
    for (const chunk of chunks) fs.writeFileSync(fd, chunk)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
}
module.exports = { index, open, saveCopy, check, catalog, unpack }
