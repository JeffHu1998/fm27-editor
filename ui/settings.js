'use strict'
function initSettings() {
  let scope, model, changed, saving
  const modal = $('templateDialog')
  const builtIn = () => model.id === scope
  const models = () => [...schema.defaults, ...schema.settings.custom]
  const canLeave = () => !saving && (!changed || confirm('放弃未保存的模板修改？'))
  const rows = () => [...$('weights').children]
  const entries = () => rows().map(el => [+el.dataset.id, el.querySelector('input').valueAsNumber])
    .filter(([, w]) => w > 0)
  function filterWeights() {
    const term = $('findWeight').value.trim()
    for (const el of rows()) el.hidden = !schema.names[el.dataset.id].includes(term) ||
      ($('onlyUsed').checked && !el.querySelector('input').valueAsNumber)
  }
  function chart() {
    const items = entries()
    const total = items.reduce((s, [, w]) => s + w, 0)
    const max = Math.max(0.1, ...items.map(([, w]) => w))
    for (const el of rows()) {
      const w = Math.max(0, el.querySelector('input').valueAsNumber || 0)
      el.style.setProperty('--share', 100 * w / max + '%')
      el.querySelector('small').textContent = model.mode === 'curve'
        ? '×' + w.toFixed(1) : (total ? w * 100 / total : 0).toFixed(1) + '%'
    }
    $('modelStats').textContent = items.length
      ? items.length + ' 项属性　·　' + (model.mode === 'curve' ? '分段曲线' : '权值合计 ' + total.toFixed(1))
      : '请至少设置一项正权值'
    $('applyModel').disabled = !items.length || saving
  }
  function show(next, draft) {
    scope = next
    const list = models().filter(m => m.scope === scope)
    const active = schema.settings.active[scope]
    model = draft ?? list.find(m => m.id === active)
    changed = !list.includes(model)
    if (changed) list.push(model)
    for (const el of $('scopeTabs').children) el.setAttribute('aria-pressed', String(el.dataset.scope === scope))
    $('modelList').replaceChildren(...list.map(m => new Option((m.id === active ? '使用中 · ' : '') + m.name, m.id)))
    $('modelList').value = model.id
    $('removeModel').disabled = builtIn() || changed
    $('modelName').value = model.name
    $('modelName').readOnly = builtIn()
    $('onlyUsed').checked = false
    $('findWeight').value = ''
    $('modelHelp').textContent = (builtIn() ? '内置模板只读，复制后可调整。' : '输入 0 可停用，支持 0–100，至多一位小数。') +
      (model.mode === 'curve' ? '倍率作用于各段正负增益。新建可改用 62 项线性权重。' : '按权值分配占比，等级加权平均 × 5 得到评分。')
    const values = new Map(model.rows)
    const ids = model.mode === 'curve' ? schema.defaults.find(m => m.id === 'field').rows.map(r => r[0])
      : [...new Set([...values.keys(), ...schema.names.keys()])]
    $('weights').innerHTML = ids.filter(i => !builtIn() || values.has(i)).map(i =>
      '<label data-id="' + i + '"><span>' + schema.names[i] + '</span><i></i><small></small>' +
      '<input aria-label="' + schema.names[i] + '" type="number" min="0" max="100" step="0.1" required value="' +
      (values.get(i) ?? 0) + '" ' + (builtIn() ? 'readonly' : '') + '></label>').join('')
    $('templateForm').classList.toggle('short', builtIn() && scope === 'keeper')
    $('weights').scrollTop = 0
    chart()
  }
  $('templates').onclick = () => {
    show(person?.best === 0 ? 'keeper' : 'field')
    modal.showModal()
    $('modelList').focus()
  }
  $('closeTemplate').onclick = () => { if (canLeave()) modal.close() }
  modal.oncancel = e => { if (!canLeave()) e.preventDefault() }
  $('scopeTabs').onclick = e => {
    const next = e.target.dataset.scope
    if (next && next !== scope && canLeave()) show(next)
  }
  $('modelList').onchange = e => {
    if (canLeave()) show(scope, models().find(m => m.id === e.target.value))
    else e.target.value = model.id
  }
  $('weights').addEventListener('invalid', e => {
    $('findWeight').value = ''
    $('onlyUsed').checked = false
    filterWeights()
    e.target.scrollIntoView({ block: 'center' })
  }, true)
  $('weights').oninput = () => { changed = true; chart() }
  $('weights').onfocusin = e => e.target.select()
  $('modelName').oninput = () => { changed = true }
  $('findWeight').oninput = $('onlyUsed').onchange = filterWeights
  $('findWeight').onkeydown = e => { if (e.key === 'Enter') e.preventDefault() }
  function create(copy) {
    if (!canLeave()) return
    const base = copy ? model.name.slice(0, 23) + ' 副本' : '新模板'
    let name = base, n = 1
    while (models().some(m => m.name === name)) name = base + ' ' + ++n
    show(scope, { id: crypto.randomUUID(), scope, name, mode: copy ? model.mode : 'linear', rows: copy ? model.rows : [] })
    $('modelName').select()
  }
  $('newModel').onclick = () => create(false)
  $('cloneModel').onclick = () => create(true)
  $('defaultModel').onclick = () => { if (canLeave()) show(scope, models().find(m => m.id === scope)) }
  async function apply(remove) {
    if (saving) return
    const { active, custom } = structuredClone(schema.settings)
    if (remove) {
      if (!confirm('删除「' + model.name + '」？如正在使用，将恢复默认评分。')) return
      if (active[scope] === model.id) active[scope] = scope
      custom.splice(custom.findIndex(m => m.id === model.id), 1)
    } else {
      active[scope] = model.id
      if (!builtIn()) {
        const item = { ...model, name: $('modelName').value.trim(), rows: entries() }
        const index = custom.findIndex(m => m.id === model.id)
        if (index < 0) custom.push(item)
        else custom[index] = item
      }
    }
    saving = true
    $('templateForm').inert = true
    $('modelStats').textContent = '正在保存并重算评分…'
    try {
      schema.settings = await call('templates', { active, custom })
      modal.close()
      await refresh(page, person?.eid)
    } finally {
      saving = false
      $('templateForm').inert = false
      chart()
    }
  }
  $('removeModel').onclick = () => apply(true)
  $('templateForm').onsubmit = e => { e.preventDefault(); apply(false) }
  initUpdates()
  if (schema.warning) notice(schema.warning, '设置读取异常')
}

function initUpdates() {
  const status = $('updateStatus'), get = $('getUpdate'), check = $('checkUpdate')
  const auto = $('autoUpdate')
  let tag, ready
  $('updateTitle').textContent = '版本更新 · v' + schema.version
  $('updates').onclick = () => $('updateDialog').showModal()
  $('releasePage').onclick = () => call('releases')
  auto.checked = schema.settings.autoUpdate
  auto.onchange = async () => {
    try { schema.settings.autoUpdate = await call('autoUpdate', auto.checked) }
    finally { auto.checked = schema.settings.autoUpdate }
  }
  async function run(automatic, download) {
    check.disabled = get.disabled = true
    try {
      if (!download) {
        get.hidden = true
        status.textContent = '正在检查 GitHub 正式版…'
        tag = await call('checkUpdate')
        if (!tag) {
          status.textContent = '当前已是最新版本。'
          return
        }
        $('updates').textContent = '发现 ' + tag
        status.textContent = '可更新至 ' + tag
        get.textContent = '下载并解压'
        get.hidden = false
        if (!automatic || !auto.checked) return
      }
      status.textContent = '正在下载并校验 ' + tag + '，可继续使用工作台。'
      $('cancelUpdate').hidden = false
      const file = await call('installUpdate', tag)
      ready = true
      status.textContent = '已更新，请从新目录启动。' + file
      $('updates').textContent = tag + ' 已就绪'
      get.textContent = '打开所在目录'
    } catch (err) {
      status.textContent = err.message + ' 可稍后重试或访问发布页。'
    } finally {
      $('cancelUpdate').hidden = true
      check.disabled = !!ready
      get.disabled = false
    }
  }
  $('cancelUpdate').onclick = () => call('cancelUpdate')
  check.onclick = () => run(false, false)
  get.onclick = () => ready ? call('showUpdate') : run(false, true)
  if (auto.checked) run(true, false)
}
