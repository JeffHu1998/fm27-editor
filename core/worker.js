'use strict'
process.on('disconnect', () => process.exit())
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { open, saveCopy, check } = require('./archive')
const { currency } = require('./currency')
const { compile } = require('./ratings')
const { parse } = require('./reader')
const { regeneration, IntakeEdits, allocate, budget } = require('./intake')
const { Roster } = require('./roster')
const { humanManager, managedSquad, importLists } = require('./collections')
const { exportList } = require('./export-list')
const { savedCandidates } = require('./candidates')
const { englishNames, findDatabase } = require('./game-db')
const { startNames } = require('./name-worker')
const { applyEnglish } = require('./player-names')
let roster, data, youth, intake
const handlers = {
  async load(input) {
    const file = typeof input === 'string' ? input : input.file
    const scoring = compile(input.settings)
    const start = performance.now()
    const stat = fs.statSync(file)
    check(stat.isFile() && stat.size > 44 && stat.size < 0x80000000, '请选择小于 2 GB 的有效存档。')
    const database = input.database || (input.gamePathFile && findDatabase(input.gamePathFile))
    const names = startNames(database)
    let raw, archive, parsed, originals
    try {
      raw = fs.readFileSync(file)
      archive = open(raw)
      youth = regeneration(raw, archive.entries)
      parsed = parse(archive.bytes, scoring, humanManager(raw, archive.entries), youth)
      intake = new IntakeEdits(parsed.intake)
      const lookup = names?.lookup(parsed.players)
      roster = new Roster(parsed.players, archive.bytes, scoring)
      originals = await lookup
    } finally {
      names?.close()
    }
    const { build, entries } = archive
    const { players, firstTeams, clubs, managedClub, date, stats } = parsed
    applyEnglish(players, originals || new Map())
    const team = managedSquad(raw, entries, players, firstTeams, database, clubs, managedClub)
    if (team) for (const p of team.club) p.loanedOut = p.onLoan && p.clubUid !== team.clubUid
    const candidates = savedCandidates(raw, entries, roster.byId)
    for (const group of candidates) roster.setPool(group.info.pool, group.members)
    if (team) {
      roster.setPool('squad', team.first)
      roster.setPool('club', team.club)
    }
    data = raw
    return {
      currency: currency(archive.bytes),
      count: players.length,
      nameSource: originals ? 'game' : 'save',
      englishCount: players.filter(p => p.english).length,
      build,
      date,
      stats,
      intake: parsed.intake,
      candidates: candidates.map((group) => group.info),
      team: team && {
        name: team.name,
        location: team.location,
        source: team.source,
        missing: team.missing,
        loanedOut: team.first.filter(p => p.loanedOut).length,
        manager: team.manager,
        total: team.total,
        matched: team.first.length,
        clubCount: team.club.length,
        clubMissing: team.clubMissing,
        verified: stats.verified,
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
  exportList: ({ query, file }) => exportList(roster, query, file),
  shortlist(files) {
    check(roster, '请先读取存档')
    const { members, info } = importLists(files, roster.players)
    roster.setPool('shortlist', members)
    return info
  },
  rescore: (settings) => roster.rescore(settings),
  query(q) {
    const result = roster.query(q)
    roster.warmSearch()
    return result
  },
  detail: (id) => roster.detail(id),
  preview: (q) => roster.preview(q),
  youthBudget({ uid, levels, reserve }) {
    const { rca } = budget(intake.rows.get(uid), levels, reserve)
    return rca
  },
  allocate: q => q.id != null ? roster.allocate(q) : allocate(intake.rows.get(q.uid), q.ca, roster.players, Math.random, q),
  edit(q) {
    const result = q.intake ? intake.edit(q.id, q.values) : roster.edit(q)
    return { ...result, editCount: roster.changes.size + intake.changes.size }
  },
  plan: (q) => roster.plan(q),
  save(file) {
    check(!fs.existsSync(file), '文件已存在，请换个文件名。')
    const patched = roster.changes.size ? roster.patched() : null
    const preview = intake.patched(youth)
    const temp = path.join(process.argv[2], '.fm27-' + randomUUID() + '.tmp')
    try {
      saveCopy(data, patched, temp, preview)
      const raw = fs.readFileSync(temp)
      const result = open(raw)
      if (preview) check(regeneration(raw, result.entries)?.equals(preview), '青训副本校验失败')
      check(result.bytes.equals(patched || roster.bytes), '副本校验失败，未创建文件。')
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
      error: err.code === 'EEXIST' ? '文件已存在，请换个文件名。' : err.message,
    })
  }
})
