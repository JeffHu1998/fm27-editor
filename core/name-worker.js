'use strict'
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads')
const { indexNames, wantedNames, englishNames } = require('./game-db')

if (!isMainThread && require.main === module) {
  // Register before streaming, so a small save can send its IDs immediately.
  const wanted = new Promise(resolve => parentPort.once('message', resolve))
  Promise.all([indexNames(workerData), wanted])
    .then(([resolve, ids]) => parentPort.postMessage(resolve(ids)))
    .catch(() => parentPort.postMessage(null))
}

function startNames(dir) {
  if (!dir) return
  let thread
  try {
    thread = new Worker(__filename, { workerData: dir })
  } catch {
    return { lookup: players => englishNames(dir, players).catch(() => null), close() {} }
  }
  const result = new Promise(resolve => {
    thread.once('message', resolve)
    thread.once('error', () => resolve(null))
    thread.once('exit', () => resolve(null))
  })
  return {
    lookup(players) {
      const wanted = wantedNames(players)
      if (!wanted.size) return new Map()
      thread.postMessage(wanted)
      return result
    },
    close() { thread.terminate() },
  }
}
module.exports = { startNames }
