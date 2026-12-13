'use strict'
const { fork } = require('node:child_process')
const path = require('node:path')

// Each save owns a process. Closing it releases the compressed archive,
// decompressed database, indexes and edits together, even after a failed load.
class Client {
  constructor(profile) {
    this.pending = new Map()
    this.serial = 0
    this.child = fork(path.join(__dirname, 'worker.js'), [profile], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    this.child.on('message', ({ id, value, error }) => {
      const task = this.pending.get(id)
      if (!task) return
      this.pending.delete(id)
      if (error) task.reject(Error(error))
      else task.resolve(value)
    })
    this.child.on('error', (err) => this.close(err))
    this.child.on('exit', () => this.close())
  }
  request(op, arg) {
    return new Promise((resolve, reject) => {
      if (!this.child?.connected) return reject(Error('数据进程已停止，请重新读档。'))
      const id = ++this.serial
      this.pending.set(id, { resolve, reject })
      try {
        this.child.send({ op, arg, id }, (err) => {
          if (err && this.pending.delete(id)) reject(err)
        })
      } catch (err) {
        this.pending.delete(id)
        reject(err)
      }
    })
  }
  close(error = Error('数据进程已停止，请重新读档。')) {
    const child = this.child
    this.child = null
    for (const task of this.pending.values()) task.reject(error)
    this.pending.clear()
    if (child && child.exitCode === null && !child.killed) child.kill()
  }
}
module.exports = { Client }
