'use strict'
process.on('disconnect', () => process.exit())
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { open, saveCopy, check } = require('./archive')
const { compile } = require('./ratings')
const { parse } = require('./reader')
const { Roster } = require('./roster')
const { managedSquad, importLists } = require('./collections')
const { savedCandidates } = require('./candidates')
const { englishNames, findDatabase } = require('./game-db')
const { applyEnglish } = require('./player-names')
let roster, data
const handlers = {
  async load(input) {
    const file = typeof input === 'string' ? input : input.file
    const scoring = compile(input.settings)
    const start = performance.now()
    const stat = fs.statSync(file)
    check(stat.isFile() && stat.size > 44 && stat.size < 0x80000000, '文件为空、过大或不是有效存档。')
    const raw = fs.readFileSync(file)
    const { bytes, build, entries } = open(raw)
    const { players, firstTeams, clubs, date, stats } = parse(bytes, scoring)
    const database = input.database || (input.gamePathFile && findDatabase(input.gamePathFile))
    let originals
    if (database) {
      try { originals = await englishNames(database, players) }
      catch { /* An incompatible installation must not block the save. */ }
    }
    applyEnglish(players, originals || new Map())
    const team = managedSquad(raw, entries, players, firstTeams, database, clubs)
    if (team) for (const p of team.first) p.loanedOut = p.onLoan && p.clubUid !== team.clubUid
    roster = new Roster(players, bytes, scoring)
    const candidates = savedCandidates(raw, entries, roster.byId)
    for (const group of candidates) roster.setPool(group.info.pool, group.members)
    if (team) {
      roster.setPool('squad', team.first)
      roster.setPool('club', team.club)
    }
    data = raw
    return {
      count: players.length,
      nameSource: originals ? 'game' : 'save',
      englishCount: players.filter(p => p.english).length,
      build,
      date,
      stats,
      candidates: candidates.map((group) => group.info),
      team: team && {
        name: team.name,
        source: team.source,
        missing: team.missing,
        loanedOut: team.first.filter(p => p.loanedOut).length,
        manager: team.manager,
        total: team.total,
        matched: team.first.length,
        clubCount: team.club.length,
      },
      seconds: ((performance.now() - start) / 1000).toFixed(2),
    }
  },
  async english(dir) {
    const originals = await englishNames(dir, roster.players)
    applyEnglish(roster.players, originals)
    roster.last = null
    return { nameSource: 'game', englishCount: roster.players.filter(p => p.english).length }
  },
  shortlist(files) {
    check(roster, '请先读取存档')
    const { members, info } = importLists(files, roster.players)
    roster.setPool('shortlist', members)
    return info
  },
  rescore: (settings) => roster.rescore(settings),
  query: (q) => roster.query(q),
  detail: (id) => roster.detail(id),
  preview: (q) => roster.preview(q),
  edit: (q) => roster.edit(q),
  plan: (q) => roster.plan(q),
  save(file) {
    check(!fs.existsSync(file), '为保护现有存档，请换一个新文件名。')
    const patched = roster.patched()
    const temp = path.join(process.argv[2], '.fm27-' + randomUUID() + '.tmp')
    try {
      saveCopy(data, patched, temp)
      const result = open(fs.readFileSync(temp))
      check(result.bytes.equals(patched), '副本校验失败，未创建文件。')
      fs.copyFileSync(temp, file, fs.constants.COPYFILE_EXCL)
      return file
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(temp)
    }
  },
}
process.on('message', async ({ id, op, arg }) => {
  try {
    process.send({ id, value: await handlers[op](arg) })
  } catch (err) {
    process.send({
      id,
      error: err.code === 'EEXIST' ? '为保护现有存档，请换一个新文件名。' : err.message,
    })
  }
})
