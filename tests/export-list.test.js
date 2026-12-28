'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { catalog } = require('../core/archive')
const { shortlist, importLists } = require('../core/collections')
const { encodeList, exportList } = require('../core/export-list')
const { Roster } = require('../core/roster')

test('FM27 archive contains metadata and UTF-8 shortlist with unsigned IDs', () => {
  const ids = [42, 3000000001, 0xfffffffe]
  const bytes = encodeList('中场.青年', ids)
  assert.deepEqual(catalog(bytes).entries.map(e => e.name), ['中场.青年.slf', 'details.aom'])
  assert.deepEqual(shortlist(bytes), { name: '中场.青年', ids: new Set(ids) })
  for (const bad of [[], [0], [-1], [0xffffffff], [undefined], [1.5]])
    assert.throws(() => encodeList('test', bad))
})

test('export includes every matching page in sort order, deduplicates and never overwrites', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-list-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const file = path.join(dir, '青年.fmf')
  const players = Array.from({ length: 110 }, (_, i) => ({
    eid: i + 1, uid: 1000 + Math.max(1, i), score: i, ca: i, age: i < 90 ? 18 : 26,
    pos: [], attrs: new Uint8Array(62).fill(10),
  }))
  const roster = new Roster(players)
  roster.setPool('squad', players.slice(0, 100).filter(p => p.eid !== 8))
  const query = { pool: 'squad', ranges: [{ key: 'age', max: 20 }], page: 1 }
  assert.throws(() => exportList(roster, { text: 'no-such-name' }, file))
  assert.throws(() => exportList(roster, query, file + '.fm'))
  assert.deepEqual(fs.readdirSync(dir), [])
  assert.deepEqual(exportList(roster, query, file), { file, count: 88 })
  const bytes = fs.readFileSync(file)
  assert.deepEqual([...shortlist(bytes).ids], players.slice(1, 90).filter(p => p.eid !== 8).reverse().map(p => p.uid))
  assert.equal(importLists([file], players).info.matched, 88)
  assert.throws(() => exportList(roster, {}, file), /已存在/)
  assert.ok(fs.readFileSync(file).equals(bytes))
})
