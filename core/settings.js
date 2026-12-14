'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { validateSettings } = require('./ratings')

function readSettings(file) {
  try {
    return validateSettings(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch (err) {
    if (err.code === 'ENOENT') return validateSettings()
    throw Error('无法读取评分设置，已使用默认值。原文件保留在 ' + file)
  }
}
function writeSettings(file, settings) {
  const data = validateSettings(settings)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(temp, JSON.stringify(data, null, 2), { flag: 'wx' })
    fs.renameSync(temp, file)
  } finally {
    fs.rmSync(temp, { force: true })
  }
  return data
}
module.exports = { readSettings, writeSettings }
