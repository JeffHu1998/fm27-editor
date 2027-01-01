'use strict'
const { app, BrowserWindow, dialog, ipcMain, net, shell } = require('electron')
const { Client } = require('./core/client')
const { gameFolder, discover, latestSave, shortlistFolder } = require('./core/files')
const { createSession, watchSession } = require('./core/session')
const { defaults, validateSettings } = require('./core/ratings')
const { readSettings, writeSettings } = require('./core/settings')
const { checkLatest, install, releases } = require('./core/updates')
const session = createSession()
for (const key of ['userData', 'sessionData', 'crashDumps', 'logs']) app.setPath(key, session.profile)
app.commandLine.appendSwitch('disable-http-cache')
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')
watchSession(session.dir)
const fs = require('node:fs')
const path = require('node:path')
const { databaseAt } = require('./core/game-db')
const gamePathFile = path.join(app.getPath('appData'), 'FM27Editor', 'game-path.txt')
const configFile = path.join(app.getPath('appData'), 'FM27Editor', 'settings.json')
let settings, warning, available, installed, updating = false
try { settings = readSettings(configFile) }
catch (err) { settings = validateSettings(); warning = err.message }
function persist(data) {
  if (warning && fs.existsSync(configFile))
    fs.copyFileSync(configFile, configFile + '.' + Date.now() + '.bak', fs.constants.COPYFILE_EXCL)
  settings = writeSettings(configFile, data)
  warning = null
}
const { names, groups, codes, positions } = require('./core/schema')
app.setAppUserModelId('io.github.jeffhu1998.fm27editor')
let win,
  worker,
  source,
  dirty = false,
  loading = false
function request(op, arg) {
  if (!worker) throw Error('请先读取存档')
  return worker.request(op, arg)
}
function confirmDiscard() {
  return (
    !dirty ||
    dialog.showMessageBoxSync(win, {
      type: 'warning',
      message: '有修改尚未保存，确定放弃？',
      buttons: ['返回', '放弃修改'],
      defaultId: 0,
      cancelId: 0,
    }) === 1
  )
}
const filters = [{ name: 'FM27 存档', extensions: ['fm'] }]
const actions = {
  init() {
    const folder = gameFolder(app.getPath('documents'), 'games')
    return { names, groups, positions, codes, defaults, settings, warning, version: app.getVersion(), auto: !!latestSave(folder) }
  },
  async templates(input) {
    if (loading) throw Error('请等当前操作完成。')
    loading = true
    const before = settings
    try {
      persist({ ...input, autoUpdate: settings.autoUpdate, scoreMode: settings.scoreMode })
      if (worker) {
        try { await request('rescore', settings) }
        catch (error) { persist(before); throw error }
      }
      return settings
    } finally { loading = false }
  },
  scoreMode(mode) {
    if (loading) throw Error('请等当前操作完成。')
    persist({ ...settings, scoreMode: mode })
    return settings.scoreMode
  },
  autoUpdate(enabled) {
    if (loading) throw Error('请等当前操作完成。')
    persist({ ...settings, autoUpdate: enabled })
    return settings.autoUpdate
  },
  async checkUpdate() {
    if (updating) throw Error('正在更新。')
    available = await checkLatest((url, init) => net.fetch(url, init), app.getVersion())
    return available?.tag
  },
  async installUpdate(tag) {
    if (updating || !available || tag !== available.tag) throw Error('请重新检查更新。')
    updating = new AbortController()
    try {
      const parent = app.isPackaged ? path.dirname(path.dirname(process.execPath)) : app.getPath('downloads')
      installed = await install((url, init) => net.fetch(url, init), available, parent, updating.signal)
      return installed
    } finally { updating = false }
  },
  cancelUpdate() { if (updating) updating.abort() },
  showUpdate() { if (installed) shell.showItemInFolder(installed) },
  releases() { return shell.openExternal(releases + '/latest') },
  async open(auto) {
    if (loading || !confirmDiscard()) return
    loading = true
    let next
    try {
      const documents = app.getPath('documents')
      const folder = gameFolder(documents, 'games')
      let file
      if (auto === true && !source) file = latestSave(folder)
      else {
        const result = await dialog.showOpenDialog(win, {
          title: '读取 FM27 存档', filters, properties: ['openFile', 'dontAddToRecent'],
          defaultPath: source ? path.dirname(source) : fs.existsSync(folder) ? folder : documents,
        })
        if (result.canceled) return
        file = result.filePaths[0]
      }
      if (!file) return
      next = new Client(session.profile)
      const meta = await next.request('load', { file, settings, gamePathFile })
      worker?.close()
      worker = next
      next = null
      source = file
      dirty = false
      return { ...meta, file: path.basename(file), path: file }
    } finally {
      next?.close()
      loading = false
    }
  },
  async chooseDatabase() {
    if (loading || !source) return
    loading = true
    try {
      const result = await dialog.showOpenDialog(win, {
        title: '选择 FM27 安装目录',
        properties: ['openDirectory', 'dontAddToRecent'],
      })
      if (result.canceled) return
      const dir = databaseAt(result.filePaths[0])
      if (!dir) throw Error('未找到数据库。请选择 FM27 安装目录或 2700_fm 文件夹。')
      const names = await request('english', dir)
      fs.mkdirSync(path.dirname(gamePathFile), { recursive: true })
      fs.writeFileSync(gamePathFile, dir, 'utf8')
      return names
    } finally { loading = false }
  },
  async exportList(query) {
    if (loading || !source) return
    loading = true
    try {
      const folder = shortlistFolder(source, app.getPath('documents'))
      fs.mkdirSync(folder, { recursive: true })
      const now = new Date()
      const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
        .toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '')
      const { filePath, canceled } = await dialog.showSaveDialog(win, {
        title: '导出候选名单（全部筛选结果）',
        defaultPath: path.join(folder, '球探名单 ' + stamp + '.fmf'),
        filters: [{ name: 'FM27 候选名单', extensions: ['fmf'] }],
        properties: ['dontAddToRecent'],
      })
      if (!canceled) return await request('exportList', { query, file: filePath })
    } finally { loading = false }
  },
  async shortlist(pick) {
    if (loading || !source) return
    const folder = shortlistFolder(source, app.getPath('documents'))
    const exists = fs.existsSync(folder)
    const candidates = pick ? [] : discover(folder, /\.(fmf|slf)$/i)
    loading = true
    try {
      let files = candidates
      if (files.length !== 1) {
        const dialogResult = await dialog.showOpenDialog(win, {
          title: '选择引援名单（可多选）',
          defaultPath: exists ? folder : path.dirname(source),
          filters: [{ name: 'FM27 引援名单', extensions: ['fmf', 'slf'] }],
          properties: ['openFile', 'multiSelections', 'dontAddToRecent'],
        })
        if (dialogResult.canceled) return
        files = dialogResult.filePaths
      }
      return await request('shortlist', files)
    } finally {
      loading = false
    }
  },
  async save() {
    if (loading || !source) return
    loading = true
    try {
      const { filePath, canceled } = await dialog.showSaveDialog(win, {
        title: '另存副本', filters, properties: ['dontAddToRecent'],
        defaultPath: source.slice(0, -3) + ' - 球探编辑.fm',
      })
      if (canceled) return
      if (!/\.fm$/i.test(filePath)) throw Error('请使用 .fm 扩展名')
      const result = await request('save', filePath)
      dirty = false
      return result
    } finally {
      loading = false
    }
  },
  query: (q) => request('query', q),
  youthBudget: (q) => request('youthBudget', q),
  allocate: (q) => request('allocate', q),
  preview: (q) => request('preview', q),
  plan: (q) => request('plan', q),
  detail: (id) => request('detail', id),
  async edit(q) {
    if (loading) throw Error('请等当前操作完成。')
    loading = true
    try {
      const d = await request('edit', q)
      dirty = d.editCount > 0
      return d
    } finally { loading = false }
  },
}
app.whenReady().then(() => {
  ipcMain.handle('call', async (e, op, arg) => {
    try {
      if (e.sender !== win.webContents || !Object.hasOwn(actions, op)) throw Error('未知操作')
      return { value: await actions[op](arg) }
    } catch (err) {
      return { error: err.message }
    }
  })
  win = new BrowserWindow({
    width: 1560,
    height: 1000,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#f4f6f7',
    autoHideMenuBar: true,
    title: 'FM27 球探工作台',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      partition: 'fm27-memory',
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  win.removeMenu()
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.on('close', (e) => {
    if (loading || !confirmDiscard()) return e.preventDefault()
    if (updating) {
      e.preventDefault()
      dialog.showMessageBox(win, { message: '请等更新完成，或取消下载后再退出。' })
    }
  })
  win.loadFile(path.join(__dirname, 'ui', 'index.html'))
})
app.on('window-all-closed', () => {
  worker?.close()
  app.quit()
})
