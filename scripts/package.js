'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { NtExecutable, NtExecutableResource, Data, Resource } = require('resedit')
const pkg = require('../package.json')
if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('请使用 Windows x64 构建便携包。')
const root = path.resolve(__dirname, '..')
const dist = path.join(root, 'dist')
const electron = require('electron')
const runtime = path.dirname(electron)
if (fs.readFileSync(path.join(runtime, 'version'), 'utf8').trim() !== pkg.devDependencies.electron)
  throw Error('Electron 版本不匹配，请执行 npm ci。')

function brand(target) {
  const exe = NtExecutable.from(fs.readFileSync(electron))
  const res = NtExecutableResource.from(exe)
  const icons = Data.IconFile.from(fs.readFileSync(path.join(__dirname, 'app.ico')))
  for (const group of Resource.IconGroupEntry.fromEntries(res.entries))
    Resource.IconGroupEntry.replaceIconsForResource(
      res.entries, group.id, group.lang, icons.icons.map((i) => i.data),
    )
  for (const vi of Resource.VersionInfo.fromEntries(res.entries)) {
    vi.setFileVersion(pkg.version, 1033)
    vi.setProductVersion(pkg.version, 1033)
    vi.setStringValues({ lang: 1033, codepage: 1200 }, {
      FileDescription: pkg.productName,
      ProductName: pkg.productName,
      OriginalFilename: 'FM27Editor.exe',
      InternalName: pkg.name,
      CompanyName: pkg.author,
    })
    vi.outputToResourceEntries(res.entries)
  }
  res.outputResource(exe)
  fs.writeFileSync(target, Buffer.from(exe.generate()))
}

fs.mkdirSync(dist, { recursive: true })
const stage = fs.mkdtempSync(path.join(dist, 'package-'))
const folder = path.join(stage, 'FM27Editor')
const app = path.join(folder, 'resources', 'app')
const name = 'FM27Editor-v' + pkg.version + '-win-x64.zip'
try {
  fs.cpSync(runtime, folder, {
    recursive: true,
    filter: (src) => !['electron.exe', 'default_app.asar'].includes(path.basename(src)),
  })
  // Electron ships its own LICENSE. Keep both notices in the portable archive.
  fs.renameSync(path.join(folder, 'LICENSE'), path.join(folder, 'LICENSE.electron.txt'))
  brand(path.join(folder, 'FM27Editor.exe'))
  fs.mkdirSync(app, { recursive: true })
  const { name: id, version, productName, main, license } = pkg
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: id, version, productName, main, license }))
  // Limit the application payload to runtime source files. Never copy the workspace.
  for (const file of ['main.js', 'preload.js'])
    fs.copyFileSync(path.join(root, file), path.join(app, file))
  for (const dir of ['core', 'ui']) {
    fs.mkdirSync(path.join(app, dir))
    for (const file of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (file.isFile() && (/\.(?:js|css|html)$/.test(file.name) || (dir === 'core' && file.name === 'scan.wasm')))
        fs.copyFileSync(path.join(root, dir, file.name), path.join(app, dir, file.name))
    }
  }
  for (const file of ['LICENSE', 'README.md', 'CHANGELOG.md', 'NOTICE.md'])
    fs.copyFileSync(path.join(root, file), path.join(folder, file))
  // Keep the offline README images available without shipping other captures.
  const gallery = path.join('docs', 'screenshots')
  fs.mkdirSync(path.join(folder, gallery), { recursive: true })
  for (const file of ['attributes.png', 'recruitment.png', 'goalkeeper.png', 'templates.png', 'field.png'])
    fs.copyFileSync(path.join(root, gallery, file), path.join(folder, gallery, file))
  const zip = path.join(stage, name)
  execFileSync('tar.exe', ['-a', '-cf', zip, 'FM27Editor'], { cwd: stage })
  const digest = createHash('sha256').update(fs.readFileSync(zip)).digest('hex')
  fs.renameSync(zip, path.join(dist, name))
  fs.writeFileSync(path.join(dist, name + '.sha256'), digest + '  ' + name + '\n')
  console.log(name, digest)
} finally {
  if (path.dirname(stage) === dist && path.basename(stage).startsWith('package-'))
    fs.rmSync(stage, { recursive: true, force: true, maxRetries: 4 })
}
