'use strict'
function initSettings() {
  let scope, model, changed, saving
  const modal = $('templateDialog')
  const builtIn = () => model.id === scope
  const displayName = m => {
    if (m.id === 'field' || m.id === 'keeper') return '默认模板'
    return m.name === '默认模板' ? '默认模板（自定义）' : m.name
  }
  const models = () => [...schema.defaults, ...schema.settings.custom]
  const canLeave = () => !saving && (!changed || confirm('放弃未保存的模板修改？'))
  const rows = () => [...$('weights').children]
  const field = schema.defaults.find(m => m.id === 'field')
  const isCurve = () => model.mode === 'curve'
  const label = i => model.weakFoot && i === 24 ? '弱势脚' : schema.names[i]
  const weight = el => el.querySelector('.weight').valueAsNumber
  const entries = () => rows().map(el => {
    const row = [+el.dataset.id, weight(el)]
    if (isCurve()) row.push([...el.querySelectorAll('.gain')].map(input => input.valueAsNumber))
    return row
  }).filter(([, w]) => w > 0)
  function filterWeights() {
    const term = $('findWeight').value.trim()
    for (const el of rows()) {
      const id = +el.dataset.id
      const text = model.weakFoot && id === 24 ? '弱势脚 左脚 右脚' : label(id)
      el.hidden = !text.includes(term) || ($('onlyUsed').checked && !weight(el))
    }
  }
  function chart() {
    const items = entries()
    // The piecewise linear curve reaches its extremes at the six knots.
    const shares = new Map(items.map(([id, w, gains]) => {
      if (!gains) return [id, w]
      const values = [0]
      for (const gain of gains) values.push(values.at(-1) + gain)
      return [id, w * (Math.max(...values) - Math.min(...values)) || 0]
    }))
    const total = [...shares.values()].reduce((s, n) => s + n, 0)
    const max = Math.max(0.01, ...shares.values())
    for (const el of rows()) {
      const value = shares.get(+el.dataset.id) || 0
      el.style.setProperty('--share', 100 * value / max + '%')
      el.querySelector('small').textContent = (total ? value * 100 / total : 0).toFixed(isCurve() ? 2 : 1) + '%'
      for (const input of el.querySelectorAll('.gain'))
        input.classList.toggle('negative', input.valueAsNumber < 0)
    }
    $('modelStats').textContent = isCurve() && builtIn()
      ? items.length + ' 项属性　·　' + [...shares.values()].filter(Boolean).length + ' 项计分　·　满分 ' + total.toFixed(1)
      : total
        ? items.length + ' 项属性　·　' + (isCurve() ? '每项分 5 段' : '权重合计 ' + total.toFixed(1))
        : isCurve() ? '请设置至少一项属性的分数和倍率' : '请给至少一项属性分配权重'
    $('applyModel').disabled = !total || saving
  }
  function renderWeights() {
    const curve = isCurve()
    $('templateForm').classList.toggle('curves', curve)
    $('templateForm').classList.toggle('builtin', builtIn())
    $('curveColumns').hidden = !curve
    $('modelHelp').textContent = curve
      ? builtIn()
        ? '例如，速度从 1 级升到 4 级加 16 分。弱势脚取左右脚较低值。复制后可编辑。'
        : '每段填 −100 到 100，负数表示扣分。倍率填 0 可停用该属性。切换到「百分比」查看结果。'
      : (builtIn() ? '复制后可调整权重。' : '权重填 0–100，最多一位小数。填 0 可停用。') +
        '按权重计算平均等级，再换算成百分比。' + (scope === 'field' ? '切换到「百分比」查看结果。' : '')
    const values = new Map(model.rows.map(row => [row[0], row]))
    const ids = curve ? field.rows.map(r => r[0]) : [...new Set([...values.keys(), ...schema.names.keys()])]
    const intervals = ['1–4', '4–8', '8–12', '12–16', '16–20']
    const number = (name, cls, n) =>
      `<input class="${cls}" aria-label="${name}" type="number" min="${cls === 'gain' ? -100 : 0}" max="100" step="0.1" required value="${n}" ${builtIn() ? 'readonly tabindex="-1"' : ''}>`
    $('weights').innerHTML = ids.filter(i => !builtIn() || values.has(i)).map(i => {
      const name = label(i)
      const [, w = 0, gains] = values.get(i) || []
      const control = number(name + (curve ? '倍率' : '权重'), 'weight', w)
      if (!curve) return `<label data-id="${i}"><span>${name}</span><i></i><small></small>${control}</label>`
      const segments = gains ?? field.rows.find(row => row[0] === i)[2]
      const cells = segments.map((n, j) => number(name + ' ' + intervals[j] + ' 级加分', 'gain', n.toFixed(1))).join('')
      return `<div class="curveRow" data-id="${i}"><span>${name}</span>${cells}${control}<div class="portion"><i></i><small></small></div></div>`
    }).join('')
    $('templateForm').classList.toggle('short', builtIn() && scope === 'keeper')
    $('weights').scrollTop = 0
    chart()
  }
  function show(next, draft) {
    scope = next
    const list = models().filter(m => m.scope === scope)
    const active = schema.settings.active[scope]
    model = draft ?? list.find(m => m.id === active)
    changed = !list.includes(model)
    if (changed) list.push(model)
    for (const el of $('scopeTabs').children) el.setAttribute('aria-pressed', String(el.dataset.scope === scope))
    $('modelList').replaceChildren(...list.map(m => new Option((m.id === active ? '使用中 · ' : '') + displayName(m), m.id)))
    $('modelList').value = model.id
    $('removeModel').disabled = builtIn() || changed
    $('modelName').value = displayName(model)
    $('modelName').hidden = builtIn()
    $('modelName').readOnly = builtIn()
    $('newModel').textContent = scope === 'field' ? '新建分段模板' : '新建模板'
    $('newLinear').hidden = scope !== 'field'
    $('onlyUsed').checked = false
    $('findWeight').value = ''
    renderWeights()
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
  function create(copy, linear = false) {
    if (!canLeave()) return
    const base = copy ? displayName(model).slice(0, 23) + ' 副本' : '新模板'
    let name = base, n = 1
    while (models().some(m => m.name === name)) name = base + ' ' + ++n
    const source = copy ? model : !linear && scope === 'field' ? field : null
    show(scope, { id: crypto.randomUUID(), scope, name, mode: source?.mode ?? 'linear',
      weakFoot: source?.weakFoot, rows: source?.rows ?? [] })
    $('modelName').select()
  }
  $('newModel').onclick = () => create(false)
  $('newLinear').onclick = () => create(false, true)
  $('cloneModel').onclick = () => create(true)
  $('defaultModel').onclick = () => { if (canLeave()) show(scope, models().find(m => m.id === scope)) }
  async function apply(remove) {
    if (saving) return
    const { active, custom } = structuredClone(schema.settings)
    if (remove) {
      if (!confirm('删除「' + model.name + '」？若已启用，将改用默认模板。')) return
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
  if (schema.warning) notice(schema.warning, '无法读取设置')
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
        status.textContent = '正在检查更新…'
        tag = await call('checkUpdate')
        if (!tag) {
          status.textContent = '已是最新版。'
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
      status.textContent = '已解压，请运行 ' + file
      $('updates').textContent = tag + ' 已就绪'
      get.textContent = '打开文件夹'
    } catch (err) {
      status.textContent = err.message + ' 请稍后重试，或到 GitHub 下载。'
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
