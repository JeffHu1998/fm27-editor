'use strict'
// node tests/intake-edit-save.js preview.fm
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const { Client } = require('../core/client')
const { index } = require('../core/archive')

async function verify(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm27-preview-'))
  const client = new Client(dir)
  const call = (op, arg) => client.request(op, arg)
  const original = fs.readFileSync(file)
  const entries = index(original).entries
  try {
    const { intake } = await call('load', file)
    assert.ok(intake.length)
    const { uid } = intake[0]
    const levels = [...intake[0].attrs]
    levels[44] = 18
    levels[53] = 19
    const { attrs, sampleCA, rca } = await call('allocate', {
      uid, ca: 95, levels, locked: [24, 25, 44, 53], reserve: 4,
    })
    assert.ok(Math.abs(rca - 91) <= 1)
    assert.equal(attrs.a44, undefined)
    const youth = await call('edit', { id: uid, intake: true, values: { ...attrs, ca: 95, pa: 191, a53: 19, a44: 18 } })
    assert.equal(youth.editCount, 1)
    const first = path.join(dir, 'first.fm'), both = path.join(dir, 'both.fm')
    await call('save', first)
    await assert.rejects(call('save', first))
    const id = (await call('query', {})).rows[0].eid
    const originalPlayer = await call('detail', id)
    const pinned = [...originalPlayer.attrs]
    pinned[38] = pinned[38] === 20 ? 18 : 20
    pinned[58] = 19
    const roll = await call('allocate', { id, levels: pinned, locked: [24, 25, 38, 58], reserve: 3 })
    assert.equal(roll.attrs.a58, undefined)
    assert.ok(Math.abs(roll.rca + 3 - originalPlayer.ca) <= 1)
    const values = { ...roll.attrs, a38: pinned[38], a58: pinned[58] }
    const applied = await call('edit', { id, values })
    assert.equal(applied.editCount, 2)
    await call('save', both)
    for (const copy of [first, both]) {
      const raw = fs.readFileSync(copy)
      const next = index(raw).entries
      assert.equal(entries.length, next.length)
      entries.forEach((e, i) => {
        const n = next[i]
        assert.equal(e.name, n.name)
        if (e.name === 'regeneration_manager.dat' || (copy === both && e.name === 'game_db.dat')) return
        assert.ok(original.subarray(e.start, e.start + e.length).equals(raw.subarray(n.start, n.start + n.length)))
      })
      const rows = (await call('load', copy)).intake
      assert.equal(await call('youthBudget', { uid, levels: rows[0].attrs }), rca)
      assert.equal(rows[0].attrs[44], 18)
      assert.deepEqual(rows.slice(1), intake.slice(1))
      assert.deepEqual(rows[0], { ...intake[0], attrs: youth.attrs, ca: 95, pa: 191 })
      const read = await call('detail', id)
      for (const key of ['ca', 'pa', 'value']) assert.equal(read[key], originalPlayer[key])
      assert.deepEqual(read.attrs, copy === both ? applied.attrs : originalPlayer.attrs)
      if (copy === both) {
        const preview = await call('preview', { id, attrs: read.attrs, value: read.value, withBudget: true })
        assert.equal(preview.rca, roll.rca)
      }
    }
    assert.ok(original.equals(fs.readFileSync(file)))
    console.log('OK', intake.length, 'youth, sample CA', sampleCA, entries.length, 'members')
  } finally {
    client.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
verify(process.argv[2])
