'use strict'
// Local check with three snapshots of one career. No fixtures or names are exported.
// node --expose-gc tests/intake-saves.js before.fm preview.fm arrived.fm
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { open } = require('../core/archive')
const { humanManager } = require('../core/collections')
const { regeneration } = require('../core/intake')
const { parse } = require('../core/reader')
const { names } = require('../core/schema')

function read(file, arrived = false) {
  const raw = fs.readFileSync(file)
  const { bytes, entries } = open(raw)
  const manager = humanManager(raw, entries)
  const { players, date, managedClub, intake } = parse(bytes, undefined, manager, regeneration(raw, entries))
  assert.ok(manager && managedClub?.roster)
  const members = new Map()
  if (arrived) {
    for (const p of players) if (managedClub.roster.has(p.eid)) members.set(p.uid, p)
  } else {
    const ids = new Set(intake.map(p => p.uid))
    assert.equal(players.some(p => ids.has(p.uid)), false)
  }
  return { date, manager, club: managedClub.uid, intake, members }
}

const [first, second, third] = process.argv.slice(2)
assert.ok(third, '请依次提供名单生成前、预览期和报到后的存档')
const before = read(first)
global.gc?.()
const preview = read(second)
global.gc?.()
const after = read(third, true)
assert.ok(before.date < preview.date && preview.date < after.date)
for (const other of [before, after]) {
  assert.equal(other.club, preview.club)
  assert.equal(other.manager, preview.manager)
  assert.equal(other.intake.length, 0)
}
assert.ok(preview.intake.length)
const changes = {}
for (const p of preview.intake) {
  const actual = after.members.get(p.uid)
  assert.ok(actual, '待报到球员未出现在全梯队')
  for (const key of ['name', 'birth', 'pa']) assert.equal(actual[key], p[key], key)
  const compare = (name, a, b) => {
    if (a !== b) changes[name] = (changes[name] || 0) + 1
  }
  for (const key of ['ca', 'height', 'nation', 'best']) compare(key, p[key], actual[key])
  p.attrs.forEach((v, i) => compare(names[i], v, actual.attrs[i]))
}
console.log(before.date, preview.date, after.date, 'UID / 姓名 / 生日 / PA 一致', preview.intake.length, '变化', changes)
