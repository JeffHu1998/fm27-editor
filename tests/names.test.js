'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { matchSquad } = require('../core/collections')
const { translations, applyEnglish, fold } = require('../core/player-names')
const { Roster } = require('../core/roster')

function str(text) {
  const b = Buffer.from(text), len = Buffer.alloc(4)
  len.writeUInt32LE(b.length)
  return Buffer.concat([len, b])
}
function table(rows) {
  return Buffer.concat([Buffer.from('03017461642eae0e', 'hex'),
    ...rows.flatMap(row => [...row.map(str), Buffer.from('ffffffff8b0000', 'hex')]), Buffer.alloc(4)])
}
test('mixed-language summary: recover 16 of 25 without including reserves or another team', () => {
  const first = Array.from({ length: 9 }, (_, i) => ({ name: '本地球员' + i }))
  const rows = [['多米尼克', 'Dominic', '', ''], ['索兰克', '', 'Solanke', ''],
    ['萨维尼奥', 'Sávio', 'Moreira de Oliveira', 'Sávio']]
  const foreign = [{ name: 'Dominic Solanke', firstName: 'Dominic', lastName: 'Solanke' },
    { name: 'Sávio', firstName: 'Sávio', lastName: 'Moreira de Oliveira' }]
  const summary = [...first.map(p => p.name), '多米尼克·索兰克', '萨维尼奥']
  for (let i = 0; i < 14; i++) {
    rows.push(['名字' + i, 'Given' + i, '', ''], ['姓氏' + i, '', 'Family' + i, ''])
    foreign.push({ name: 'Given' + i + ' Family' + i, firstName: 'Given' + i, lastName: 'Family' + i })
    summary.push('名字' + i + '·姓氏' + i)
  }
  const club = [...first, ...foreign, { name: 'Reserve' }]
  assert.equal(matchSquad(summary, club).first.length, 9)
  const resolved = matchSquad(summary, club, translations(table(rows), club))
  assert.deepEqual(resolved.first, [...first, ...foreign])
  assert.deepEqual(resolved.missing, [])
})
test('reject ambiguous translations and prefer exact matches, accept aliases without accents', () => {
  const one = { name: 'Jack', firstName: 'Jack', lastName: 'Hunt' }
  const two = { name: 'Jack Hunt', firstName: 'Jack', lastName: 'Hunt' }
  const three = { name: '谢什科', english: 'Benjamin Šeško' }
  const club = [one, two, three]
  const aliases = translations(table([['杰克', 'Jack', '', ''], ['亨特', '', 'Hunt', '']]), club)
  const result = matchSquad(['杰克·亨特', 'Jack Hunt', 'Benjamin Sesko', 'Unknown'], club, aliases)
  assert.deepEqual(result.first, [two, three])
  assert.deepEqual(result.missing, ['杰克·亨特', 'Unknown'])
  assert.throws(() => translations(table([['杰克', 'Jack', '', '']]).subarray(0, 20), club))
})
test('English display and search in both rows and details, never invent a missing name', () => {
  const players = ['谢什科', '未知', 'Jack Hunt'].map((name, i) => ({
    name, uid: 1 + i, eid: i + 10, search: name.toLowerCase(), score: 70, ca: 150,
    value: 30000, best: 1, pos: [], attrs: new Uint8Array(62).fill(10),
  }))
  applyEnglish(players, new Map([[1, 'Benjamin Šeško']]))
  const roster = new Roster(players)
  assert.equal(roster.query({ text: 'BEN sesko' }).rows[0].english, 'Benjamin Šeško')
  assert.equal(roster.query({ text: 'Šeško' }).count, 1)
  assert.equal(roster.detail(10).english, 'Benjamin Šeško')
  assert.equal(roster.detail(11).english, '')
  assert.equal(roster.detail(12).english, 'Jack Hunt')
  assert.equal(fold('Ødegaard'), 'odegaard')
})
