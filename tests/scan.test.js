'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { scanner } = require('../core/scan')
const { startNames } = require('../core/name-worker')

test('scan keeps the first possible person and identity across SIMD blocks and tails', () => {
  if (process.env.FM27_JS_SCAN === '1') return
  const b = Buffer.alloc(256, 0xff)
  const id = 0x112233
  b.writeUInt32LE(id, 87)
  b.writeUInt32LE(id, 140)
  const i = 103
  for (const offset of [4, 9, 14, 15, 16, 17, 18]) b[i + offset] = 0
  b.writeUInt16LE(2000, i + 21)
  const scan = scanner(b)
  assert.ok(scan)
  for (let start = 0; start <= 87; start++) {
    assert.equal(scan.person(start, 200, id), 87)
    assert.equal(scan.identity(start, 200, 2026), i)
    assert.ok(scan.person(start, 88, id) <= 87)
    // The identity requires a 19-byte header and 30 bytes before the person
    // boundary. The exclusive scan bound is 40 bytes before that boundary.
    assert.ok(scan.identity(start, i + 9, 2026) <= i)
  }
})

test('missing optional name database cannot block loading a save', async () => {
  const worker = startNames(__filename)
  try {
    assert.equal(await worker.lookup([{ name: '名', birth: '1999-01-01', uid: 123 }]), null)
  } finally { worker.close() }
})
