'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const z = require('node:zlib')
const { candidateLists, savedCandidates } = require('../core/candidates')
const defaultList = (human, scout) => candidateLists(human, scout).find((x) => !x.name)?.ids ?? null

function fixture(ids, extra = 0, name = '') {
  const length = Buffer.byteLength(name)
  const human = Buffer.alloc(14)
  const scout = Buffer.alloc(100 + length + extra + 22 * ids.length)
  for (const b of [human, scout]) b.write('tad.', 2)
  human.writeUInt16LE(1, 8)
  human.writeUInt32LE(88888, 10)
  scout.writeUInt16LE(31, 6)
  scout.writeUInt32LE(88888, 15)
  scout[19] = 1
  scout.writeUInt32LE(length, 47)
  scout.write(name, 51)
  scout.write('frlptlif', 54 + length)
  const k = 75 + extra + length
  scout[k - 2] = 1
  scout.write('rSrP', k)
  scout.writeUInt32LE(ids.length, k + 5)
  ids.forEach((eid, i) => {
    const start = k + 9 + i * 22
    scout[start] = 2
    scout.writeUInt32LE(eid, start + 1)
    scout.writeUInt32LE(0xffffffff, start + 17)
  })
  return { human, scout, k }
}
test('only the default human list is read, including an empty list before other scout records', () => {
  const { human, scout } = fixture([])
  const other = fixture([123, 456], 437).scout
  other.writeUInt32LE(3, 20)
  assert.deepEqual([...defaultList(human, Buffer.concat([scout, other]))], [])
  const malformed = Buffer.from(scout)
  malformed[75] = 0
  assert.equal(defaultList(human, Buffer.concat([malformed, other])), null)
})
test('wrong owner, duplicate IDs, truncated records, impossible counts and wrong types fail closed', () => {
  const { human, scout, k } = fixture([17, 23])
  for (const pos of [15, 20, 54, k - 2, k + 9, k + 9 + 21]) {
    const damaged = Buffer.from(scout)
    damaged[pos]++
    assert.equal(defaultList(human, damaged), null)
  }
  assert.equal(defaultList(human, fixture([17, 17]).scout), null)
  assert.equal(defaultList(human, scout.subarray(0, k + 9 + 43)), null)
  scout.writeUInt32LE(0xffffffff, k + 5)
  assert.equal(defaultList(human, scout), null)
})
function archive(human, scout) {
  const first = z.zstdCompressSync(human),
    second = z.zstdCompressSync(scout)
  const raw = Buffer.concat([first, second])
  const entries = [
    { name: 'humans.dat', start: 0, size: human.length, length: first.length },
    { name: 'scout_man.dat', start: first.length, size: scout.length, length: second.length },
  ]
  return { raw, entries }
}
test('saved candidates resolve by entity ID and report incomplete matches without external files', () => {
  const { human, scout } = fixture([71, 72, 73], 437)
  const { raw, entries } = archive(human, scout)
  const one = { eid: 71, uid: 73 },
    two = { eid: 72, uid: 71 }
  const people = new Map([
    [71, one],
    [72, two],
    [74, { eid: 74, uid: 72 }],
  ])
  assert.deepEqual(savedCandidates(raw, entries, people), [
    {
      members: [one, two],
      info: { pool: 'candidates', name: '默认', total: 3, matched: 2, combined: false },
    },
  ])
  assert.deepEqual(savedCandidates(raw, [], people), [])
  assert.deepEqual(savedCandidates(raw.subarray(0, entries[0].length), entries, people), [])
})
test('named lists before and after default, Unicode, empty, overlapping and duplicate names', () => {
  const { human, scout } = fixture([71, 72], 0, '-10')
  const other = fixture([79], 0, '球探任务').scout
  other.writeUInt32LE(3, 20)
  const bytes = Buffer.concat([
    scout,
    fixture([72, 73], 437).scout,
    other,
    fixture([], 0, '门将 ⭐').scout,
    fixture([74], 0, '-10').scout,
  ])
  const { raw, entries } = archive(human, bytes)
  const players = new Map([71, 72, 73, 74, 79].map((id) => [id, { eid: id }]))
  const groups = savedCandidates(raw, entries, players)
  assert.deepEqual(
    groups.map((g) => g.info.name),
    ['默认', '-10', '门将 ⭐', '-10', '全部候选（去重）'],
  )
  assert.deepEqual(
    groups.map((g) => g.members.map((p) => p.eid)),
    [[72, 73], [71, 72], [], [74], [72, 73, 71, 74]],
  )
  assert.equal(new Set(groups.map((g) => g.info.pool)).size, 5)
})
test('corrupt list names and truncated records cannot consume a neighboring list', () => {
  const { human, scout, k } = fixture([781], 0, '-10')
  const next = fixture([782]).scout
  for (const offset of [47, k + 5]) {
    const bad = Buffer.from(scout)
    bad.writeUInt32LE(0xffffffff, offset)
    const groups = candidateLists(human, Buffer.concat([bad, next]))
    assert.deepEqual(groups, [{ name: '', ids: new Set([782]) }])
  }
})

test('unnamed duplicates have different pools and a deduplicated union', () => {
  const { human, scout } = fixture([71])
  const { raw, entries } = archive(human, Buffer.concat([scout, scout]))
  const groups = savedCandidates(raw, entries, new Map([[71, { eid: 71 }]]))
  assert.equal(new Set(groups.map((g) => g.info.pool)).size, 3)
  assert.equal(groups.at(-1).info.total, 1)
})
