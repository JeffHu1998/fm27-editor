'use strict'
const { check } = require('./archive')
const latin = s => s && /\p{Script=Latin}/u.test(s) && !/[^\p{Script=Latin}\p{Mark}\p{P}\p{N}\s]/u.test(s)
const substitutions = { ø: 'o', ı: 'i', ł: 'l', đ: 'd', ß: 'ss', æ: 'ae', œ: 'oe' }
function fold(s) {
  if (/^[\x00-\x7f]*$/.test(s)) return s.toLowerCase()
  return s.normalize('NFKD').toLowerCase().replace(/[\p{M}øıłđßæœ]/gu, ch => substitutions[ch] || '')
}
function applyEnglish(players, original) {
  for (const p of players) {
    const name = [p.name, original.get(p.uid), p.simple, p.full].find(latin)
    p.english = name || ''
    p.englishSearch = name ? fold(name) : ''
  }
}
// The Chinese save summary can be localized even when the database retains
// the original names. Read only the relevant translations for the managed club.
function translations(data, club) {
  check(data.toString('ascii', 2, 6) === 'tad.')
  const first = new Map(), last = new Map(), whole = new Map(), common = new Map()
  const add = (map, key, value) => {
    if (!map.has(key)) map.set(key, new Set())
    if (value) map.get(key).add(value)
  }
  for (const p of club) {
    if (p.firstName) add(first, p.firstName)
    if (p.lastName) add(last, p.lastName)
    add(whole, p.firstName + '\0' + p.lastName)
    add(common, p.name)
  }
  let i = 8
  const str = () => {
    const size = data.readUInt32LE(i)
    check(size <= 1024 && i + 4 + size <= data.length)
    i += 4 + size
    return data.toString('utf8', i - size, i)
  }
  while (i < data.length - 4) {
    const zh = str(), f = str(), l = str(), c = str()
    i += 7
    if (c) {
      if (common.has(c)) add(common, c, zh)
    } else if (f && l) {
      if (whole.has(f + '\0' + l)) add(whole, f + '\0' + l, zh)
    } else if (f && first.has(f)) add(first, f, zh)
    else if (l && last.has(l)) add(last, l, zh)
  }
  check(i === data.length - 4 && data.readUInt32LE(i) === 0)
  const aliases = new Map()
  for (const p of club) {
    const f = p.firstName, l = p.lastName
    const names = new Set([...common.get(p.name), ...whole.get(f + '\0' + l)])
    for (const a of [f, ...(first.get(f) || [])])
      for (const b of [l, ...(last.get(l) || [])])
        if (a && b) names.add(a + '·' + b)
    aliases.set(p, names)
  }
  return aliases
}
module.exports = { applyEnglish, fold, translations }
