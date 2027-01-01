'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { zstdCompressSync } = require('node:zlib')
const { regeneration, decodeIntake } = require('../core/intake')

const club = { id: 42, ids: [56, 78] }
const lookup = (table, id) => [{ 12: 'Sam' }, { 31: 'Lee' }, { 4: 'Jo' }][table][id]
const decode = (data, date = '2026-12-20') => decodeIntake(data, club, date, lookup)
const start = 120
function sample(countries = 0) {
  const end = start + 2 * 164
  const b = Buffer.alloc(end + 9 + countries * 7)
  b.write('tad.', 2)
  b.writeUInt16LE(47, 6)
  b.writeUInt32LE(1, start - 12)
  b.writeUInt32LE(club.id, start - 8)
  b.writeUInt32LE(2, start - 4)
  for (const i of [start, start + 164]) {
    b.writeUInt32LE(56, i + 4)
    b.writeUInt32LE(42, i + 8)
    b.fill(1, i + 27, i + 42)
    b[i + 30] = 20
    b.fill(42, i + 42, i + 96)
    b[i + 42] = 2
    b[i + 95] = 100
    b.writeUInt16LE(139, i + 108)
    b.writeUInt32LE(12, i + 116)
    b.writeUInt32LE(31, i + 120)
    b.writeUInt32LE(i === start ? 0xffffffff : 4, i + 125)
    b.writeUInt16LE(359, i + 133)
    b.writeUInt16LE(2010, i + 135)
    b.writeUInt16LE(74, i + 139)
    b.writeUInt16LE(151, i + 141)
    b.writeUInt16LE(183, i + 156)
    b.writeUInt32LE(2000000000 + i, i + 160)
  }
  b[end] = 1
  b.writeUInt32LE(countries, end + 5)
  return b
}

test('intake uses the save date, names, positions and 54 available attributes', () => {
  const b = sample(), copy = Buffer.from(b)
  const rows = decode(b)
  assert.deepEqual(rows.map(p => p.name), ['Sam Lee', 'Jo'])
  const { attrs, ...person } = rows[0]
  assert.deepEqual(person, { uid: 2000000120, name: 'Sam Lee', birth: '2010-12-25', age: 15, nation: '英格兰',
    height: 183, ca: 74, pa: 151, best: 3 })
  assert.deepEqual(attrs, [1, ...Array(52).fill(8), 20])
  assert.equal(decode(b, '2026-12-25')[0].age, 16)
  assert.deepEqual(decode(sample(66)), rows)
  assert.deepEqual(b, copy)
})

test('intake requires an unambiguous appointment and a complete coherent vector', () => {
  assert.deepEqual(decodeIntake(sample(), null, '2026-12-20', lookup), [])
  assert.deepEqual(decodeIntake(sample(), club, '2026-12-20', () => ''), [])
  for (const offset of [6, start - 12, start - 8, start - 4, start + 164 + 8,
    start + 4, start + 27, start + 42, start + 135, start + 141, start + 156, start + 328]) {
    const b = sample()
    b[offset] = 0
    assert.deepEqual(decode(b), [], 'offset ' + offset)
  }
  const duplicate = sample()
  duplicate.copy(duplicate, start + 164 + 160, start + 160, start + 164)
  assert.deepEqual(decode(duplicate), [])
  for (const length of [0, 8, start + 164, sample().length - 1])
    assert.deepEqual(decode(sample().subarray(0, length)), [])
})

test('optional archive data is bounded and never blocks roster loading', () => {
  const data = sample()
  const compressed = zstdCompressSync(data)
  const entry = { name: 'regeneration_manager.dat', start: 0, length: compressed.length, size: data.length }
  assert.deepEqual(regeneration(compressed, [entry]), data)
  assert.equal(regeneration(compressed, []), undefined)
  assert.equal(regeneration(Buffer.alloc(1), [entry]), undefined)
  for (const size of [data.length - 1, data.length + 1, 64 * 1024 * 1024])
    assert.equal(regeneration(compressed, [{ ...entry, size }]), undefined)
})

test('winter ID lists can grow while the preview stays the same', () => {
  const b = sample(2), end = start + 328
  const lists = Buffer.alloc(24)
  lists.writeUInt32LE(2, 4)
  const winter = Buffer.concat([b.subarray(0, end + 5), lists, b.subarray(end + 5)])
  winter.writeUInt32LE(2, end + 1)
  assert.deepEqual(decode(winter), decode(b))
  winter.writeUInt32LE(0xffffffff, end + 9)
  assert.deepEqual(decode(winter), [])
})

test('intake edits preserve untouched fifths and reject invalid updates atomically', () => {
  const { IntakeEdits } = require('../core/intake')
  const data = sample(), rows = decode(data), edits = new IntakeEdits(rows)
  const id = rows[0].uid
  edits.edit(id, { ca: 90, pa: 190, a0: 1, a1: 8, a53: 19 })
  for (const values of [{ ca: 152 }, { pa: 201 }, { ca: 0 }, { a0: 1.5 }, { a54: 5 }, { a01: 2 }, { value: 2 }])
    assert.throws(() => edits.edit(id, values))
  assert.throws(() => edits.edit(999, {}))
  const expected = sample()
  expected[start + 139] = 90
  expected[start + 141] = 190
  expected[start + 95] = 95
  assert.deepEqual(edits.patched(data), expected)
  assert.deepEqual(data, sample())
  assert.equal(edits.edit(id, {}).changed, false)
  assert.equal(edits.patched(data), undefined)
})

test('allocation samples the same position near target CA and skips feet and hidden traits', () => {
  const { allocate } = require('../core/intake')
  const p = decode(sample())[0]
  const pool = Array.from({ length: 30 }, (_, i) => ({ ...p, ca: 50 + i }))
  pool.push({ ...p, best: 0, ca: 80 })
  const { attrs, sampleCA } = allocate(p, 80, pool, () => 0)
  assert.deepEqual(sampleCA, [79, 79])
  assert.equal(Object.keys(attrs).length, 47)
  for (const i of [24, 25, 41, 44, 47, 48, 49]) assert.ok(!('a' + i in attrs))
  assert.ok(Object.values(attrs).every(v => Number.isInteger(v) && v >= 1 && v <= 20))
  assert.throws(() => allocate(p, 0, pool))
  assert.ok(Math.abs(allocate(p, 80, []).rca - 80) <= 1)
})

test('RCA reproduces community examples for feet, familiarity and position combinations', () => {
  const { model } = require('../core/ability')
  const raw = Array(54).fill(65), pos = Array(15).fill(1)
  raw[24] = 100
  raw[25] = 50
  pos[12] = 20
  assert.equal(model(pos).estimate(raw), 135)
  raw[25] = 100
  assert.equal(model(pos).estimate(raw), 151)
  raw[25] = 50
  pos[3] = 20
  assert.equal(model(pos).cost, 25)
  assert.equal(model(pos).estimate(raw), 144)
  pos[3] = 1
  pos[12] = 15
  assert.equal(model(pos).estimate(raw), 130)
  for (const i of [41, 44, 47, 48, 49]) raw[i] = 100
  assert.equal(model(pos).estimate(raw), 130)
})

test('allocation accounts for locked inputs, custom reserve and raw fifths across all positions', () => {
  const { allocate, budget, IntakeEdits } = require('../core/intake')
  for (let slot = 0; slot < 15; slot++) {
    const data = sample()
    data[start + 30] = 1
    data[start + 27 + slot] = 20
    data[start + 42 + 25] = 100
    const [p] = decode(data)
    const levels = [...p.attrs]
    levels[38] = 19
    levels[44] = 16
    const locked = [24, 25, 38, 44]
    for (const ca of [55, 117, 200]) {
      const q = { levels, locked, reserve: 5 }
      const { attrs, rca } = allocate(p, ca, [], () => .35, q)
      assert.ok(Math.abs(rca + 5 - ca) <= 1)
      for (const i of locked) assert.ok(!('a' + i in attrs))
      assert.ok('a47' in attrs)
      const edits = new IntakeEdits([p])
      edits.edit(p.uid, { ...attrs, a38: 19, a44: 16, ca, pa: 200 })
      const [after] = decode(edits.patched(data))
      assert.equal(after.attrs[38], 19)
      assert.equal(after.attrs[44], 16)
      assert.equal(budget(after, after.attrs).rca, rca)
    }
  }
})

test('infeasible rolls do not mutate inputs', () => {
  const { allocate } = require('../core/intake')
  const [p] = decode(sample())
  const levels = Array(54).fill(20)
  const locked = levels.map((_, i) => i)
  const roll = reserve => allocate(p, 60, [], Math.random, { locked, levels, reserve })
  assert.throws(() => roll(0), /全部属性/)
  locked.pop()
  assert.throws(() => roll(0), /原输入/)
  assert.throws(() => roll(60), /低于/)
  assert.deepEqual(levels, Array(54).fill(20))
})
