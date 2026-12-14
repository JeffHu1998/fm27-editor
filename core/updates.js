'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { pipeline } = require('node:stream/promises')
const repo = 'JeffHu1998/fm27-editor'
const releases = 'https://github.com/' + repo + '/releases'
const api = 'https://api.github.com/repos/' + repo + '/releases/latest'
const stable = /^v(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
function candidate(data, current) {
  const tag = data.tag_name
  if (data.draft || data.prerelease || !stable.test(tag)) throw Error('无法识别正式版版本号。')
  const old = current.split('.').map(Number)
  const parts = tag.slice(1).split('.').map(Number)
  const i = parts.findIndex((v, n) => v !== old[n])
  if (i < 0 || parts[i] < old[i]) return null
  const name = 'FM27Editor-' + tag + '-win-x64.zip'
  const asset = data.assets?.find(a => a.name === name)
  if (!asset || !/^sha256:[0-9a-f]{64}$/.test(asset.digest) || !Number.isSafeInteger(asset.size) ||
      asset.size <= 0 || asset.size > 512 * 1024 * 1024) throw Error('新版暂缺可校验的 Windows 便携包。')
  return { tag, name, url: releases + '/download/' + tag + '/' + name, size: asset.size, digest: asset.digest }
}
async function checkLatest(fetch, current) {
  const result = await fetch(api, { signal: AbortSignal.timeout(15000), cache: 'no-store' })
  if (!result.ok) throw Error('GitHub 检查失败（' + result.status + '）')
  return candidate(await result.json(), current)
}
async function download(fetch, asset, file, cancel) {
  const timeout = AbortSignal.timeout(600000)
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout
  const response = await fetch(asset.url, { signal })
  if (!response.ok) throw Error('下载失败（' + response.status + '）')
  const hash = createHash('sha256')
  let size = 0
  await pipeline(response.body, async function* (chunks) {
    for await (const chunk of chunks) {
      size += chunk.length
      if (size > asset.size) throw Error('下载超出预期大小。')
      hash.update(chunk)
      yield chunk
    }
  }, fs.createWriteStream(file, { flags: 'wx' }), { signal })
  if (size !== asset.size || 'sha256:' + hash.digest('hex') !== asset.digest)
    throw Error('更新包校验失败，已取消解压。')
}
// Use a separate version directory so running processes and edits are untouched.
async function install(fetch, asset, parent, cancel) {
  parent = path.resolve(parent)
  const target = path.join(parent, 'FM27Editor-' + asset.tag)
  const exe = path.join(target, 'FM27Editor.exe')
  if (fs.existsSync(target)) throw Error('目标目录已存在，请检查 ' + target)
  const stage = fs.mkdtempSync(path.join(parent, '.fm27-update-'))
  const zip = path.join(stage, asset.name)
  const unpacked = path.join(stage, 'FM27Editor')
  try {
    await download(fetch, asset, zip, cancel)
    const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe')
    const run = (...args) => promisify(execFile)(tar, args, { cwd: stage, windowsHide: true })
    const { stdout } = await run('-tf', zip)
    for (const name of stdout.trim().split(/\r?\n/)) {
      if (!name.startsWith('FM27Editor/') || /[:\\]/.test(name) || name.split('/').includes('..'))
        throw Error('更新包目录不符合要求。')
    }
    await run('-xf', zip)
    const pkg = JSON.parse(fs.readFileSync(path.join(unpacked, 'resources/app/package.json'), 'utf8'))
    if (pkg.name !== 'fm27-editor' || 'v' + pkg.version !== asset.tag ||
        !fs.statSync(path.join(unpacked, 'FM27Editor.exe')).isFile()) throw Error('更新包版本不符。')
    fs.renameSync(unpacked, target)
    return exe
  } finally {
    fs.rmSync(stage, { recursive: true, force: true, maxRetries: 3 })
  }
}
module.exports = { candidate, checkLatest, download, install, releases }
