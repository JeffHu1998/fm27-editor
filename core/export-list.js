'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomBytes, createCipheriv } = require('node:crypto')
const { zstdCompressSync } = require('node:zlib')
const { check } = require('./archive')
const { shortlist } = require('./collections')

function uint(value, width = 4) {
  const b = Buffer.alloc(width)
  b.writeUInt32LE(value)
  return b
}
function str(text) {
  const b = Buffer.from(text)
  return Buffer.concat([uint(b.length), b])
}

// FM27 AFE members each carry a fresh key and counter before the Zstd frame.
function member(bytes) {
  const key = randomBytes(16), counter = randomBytes(16)
  const cipher = createCipheriv('aes-128-ctr', key, counter)
  return Buffer.concat([uint(16), uint(16), key, counter,
    cipher.update(zstdCompressSync(bytes)), cipher.final()])
}
function entry(name, ext, offset, frame, raw) {
  const timestamp = Buffer.from('00096e88f1ffffff', 'hex')
  return Buffer.concat([str(name), str(ext), uint(offset, 8), uint(frame.length, 8),
    uint(raw.length, 8), timestamp, timestamp])
}
function encodeList(name, ids) {
  check(name.trim() && Buffer.byteLength(name) <= 4096 && !/[\x00-\x1f]/.test(name), '名单名称无效。')
  check(ids.length && ids.length <= 500000, '请筛选出 1 至 50 万名球员。')
  const rows = Buffer.alloc(ids.length * 4)
  ids.forEach((id, i) => {
    check(Number.isInteger(id) && id > 0 && id < 0xffffffff, '有球员缺少有效 ID，未导出名单。')
    rows.writeUInt32LE(id, i * 4)
  })
  const list = Buffer.concat([Buffer.from('0301666c732e020001b89c1600', 'hex'),
    str(name), uint(ids.length), rows, Buffer.alloc(1)])
  // Anonymous author metadata. Do not embed the user's account identifiers.
  const details = Buffer.concat([Buffer.from('03016d6f612e0400', 'hex'),
    str('PLAYER_SHORTLIST_TYPE_HANDLER'), str(name), Buffer.alloc(10), Buffer.alloc(16, 255),
    str('FM27Editor'), Buffer.from('0200010002', 'hex'), Buffer.alloc(16), Buffer.from([40])])
  const aom = member(details), slf = member(list)
  const manifest = Buffer.concat([
    str(name), uint(1), entry(name, '.slf', aom.length, slf, list),
    uint(1), str('_data'), uint(1), entry('details', '.aom', 0, aom, details),
    uint(0),
  ])
  return Buffer.concat([Buffer.from('02016166652e080000', 'hex'), uint(17 + aom.length + slf.length, 8),
    uint(17, 8), Buffer.from([3]), aom, slf, Buffer.from('0201666d662e080000', 'hex'),
    zstdCompressSync(manifest)])
}

function exportList(roster, query, file) {
  check(/\.fmf$/i.test(file), '请使用 .fmf 扩展名。')
  roster.query(query)
  const ids = [...new Set(roster.result.map(p => p.uid))]
  const name = path.parse(file).name
  const bytes = encodeList(name, ids)
  const read = shortlist(bytes)
  check(read.name === name && read.ids.size === ids.length && ids.every(id => read.ids.has(id)),
    '候选名单校验失败，未写入文件。')
  try {
    fs.writeFileSync(file, bytes, { flag: 'wx' })
  } catch (err) {
    if (err.code === 'EEXIST') throw Error('同名名单已存在，请换个文件名。')
    throw err
  }
  return { file, count: ids.length }
}
module.exports = { encodeList, exportList }
