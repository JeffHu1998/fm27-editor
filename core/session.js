'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const signature = 'fm27-editor-session-v1'
const pattern = /^fm27-editor-(\d+)-[a-zA-Z0-9]{6}$/

function removeSession(dir) {
  if (!pattern.test(path.basename(dir))) return false
  try {
    if (!fs.lstatSync(dir).isDirectory()) return false
    const marker = path.join(dir, '.owner')
    if (fs.readFileSync(marker, 'utf8') !== signature) return false
    // Leave the marker until the locked profile has gone, so a later
    // launch can safely retry after an interrupted shutdown.
    fs.rmSync(path.join(dir, 'profile'), { recursive: true, force: true })
    fs.unlinkSync(marker)
    fs.rmdirSync(dir)
    return true
  } catch { return false }
}
function createSession(root = os.tmpdir()) {
  let entries = []
  try { entries = fs.readdirSync(root) } catch { /* Temp may be write-only. */ }
  for (const name of entries) {
    const match = pattern.exec(name)
    if (!match) continue
    try { process.kill(Number(match[1]), 0) }
    catch (err) {
      if (err.code === 'ESRCH') removeSession(path.join(root, name))
    }
  }
  const dir = fs.mkdtempSync(path.join(root, 'fm27-editor-' + process.pid + '-'))
  const profile = path.join(dir, 'profile')
  fs.writeFileSync(path.join(dir, '.owner'), signature, { flag: 'wx' })
  fs.mkdirSync(profile)
  return { dir, profile }
}
// Chromium keeps profile files locked until after Electron's quit event.
// The IPC pipe closes on normal shutdown and if the parent is killed.
function watchSession(dir) {
  const { fork } = require('node:child_process')
  const watcher = fork(__filename, [dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    windowsHide: true,
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  watcher.once('error', () => {}) // Startup sweep is the fallback.
  watcher.unref()
  watcher.channel?.unref()
}
if (require.main === module && process.send) {
  const dir = process.argv[2]
  function onDisconnect() {
    if (path.dirname(dir) !== os.tmpdir()) return
    let attempts = 0
    function retry() {
      if (!removeSession(dir) && fs.existsSync(dir) && ++attempts < 30)
        setTimeout(retry, 250)
    }
    setTimeout(retry, 250)
  }
  if (process.connected) process.once('disconnect', onDisconnect)
  else onDisconnect()
}
module.exports = { createSession, removeSession, watchSession }
