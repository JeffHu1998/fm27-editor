'use strict'
const fs = require('node:fs')
const path = require('node:path')

function gameFolder(documents, kind) {
  return path.join(documents, 'Sports Interactive', 'Football Manager 27', kind)
}
function discover(folder, pattern) {
  try {
    return fs.readdirSync(folder, { withFileTypes: true })
      .filter((item) => item.isFile() && pattern.test(item.name))
      .map((item) => path.join(folder, item.name))
  } catch {
    // Redirected Documents and offline cloud folders may be unavailable.
    return []
  }
}
function latestSave(folder) {
  let latest = null, time = -Infinity
  for (const file of discover(folder, /\.fm$/i)) {
    if (/overwrite backup/i.test(path.basename(file))) continue
    try {
      const stat = fs.statSync(file)
      if (stat.size > 0 && stat.mtimeMs > time) {
        latest = file
        time = stat.mtimeMs
      }
    } catch { /* A rotating save may have disappeared. */ }
  }
  return latest
}
function shortlistFolder(source, documents) {
  const dir = path.dirname(source)
  if (path.basename(dir).toLowerCase() === 'games') {
    const local = path.join(dir, '..', 'shortlists')
    try {
      if (fs.statSync(local).isDirectory()) return local
    } catch { /* Fall back to the standard Documents folder. */ }
  }
  return gameFolder(documents, 'shortlists')
}
module.exports = { gameFolder, discover, latestSave, shortlistFolder }
