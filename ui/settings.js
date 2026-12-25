'use strict'
function initSettings() {
  let scope, model, changed, saving
  const modal = $('templateDialog')
  const builtIn = () => model.id === scope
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
        ? items.length + ' 项属性　·　' + (isCurve() ? items.length * 5 + ' 个区间增益' : '权值合计 ' + total.toFixed(1))
        : isCurve() ? '请保留非零的区间增益和倍率' : '请至少设置一项正权值'
    $('applyModel').disabled = !total || saving
  }
  function renderWeights() {
    const curve = isCurve()
    $('templateForm').classList.toggle('curves', curve)
    $('templateForm').classList.toggle('builtin', builtIn())
    $('curveColumns').hidden = !curve
    $('modelHelp').textContent = curve
      ? builtIn()
        ? '外场权重 v20261225 · 分段线性累加，弱势脚取左右脚较低值。复制后可编辑。'
        : '每段增益可填 −100 到 100，倍率为 0 可停用该属性。满分占比按曲线最高与最低贡献之差计算。'
      : (builtIn() ? '内置模板只读，复制后可调整。' : '输入 0 可停用，支持 0–100，至多一位小数。') +
        '按权值分配占比，等级加权平均 × 5 得到评分。'
    const values = new Map(model.rows.map(row => [row[0], row]))
    const ids = curve ? field.rows.map(r => r[0]) : [...new Set([...values.keys(), ...schema.names.keys()])]
    const intervals = ['1–4', '4–8', '8–12', '12–16', '16–20']
    const number = (name, cls, n) =>
      `<input class="${cls}" aria-label="${name}" type="number" min="${cls === 'gain' ? -100 : 0}" max="100" step="0.1" required value="${n}" ${builtIn() ? 'readonly tabindex="-1"' : ''}>`
    $('weights').innerHTML = ids.filter(i => !builtIn() || values.has(i)).map(i => {
      const name = label(i)
      const [, w = 0, gains] = values.get(i) || []
      const control = number(name + (curve ? '倍率' : '权值'), 'weight', w)
      if (!curve) return `<label data-id="${i}"><span>${name}</span><i></i><small></small>${control}</label>`
      const segments = gains ?? field.rows.find(row => row[0] === i)[2]
      const cells = segments.map((n, j) => number(name + ' ' + intervals[j] + ' 级增益', 'gain', n.toFixed(1))).join('')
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
    $('modelList').replaceChildren(...list.map(m => new Option((m.id === active ? '使用中 · ' : '') + m.name, m.id)))
    $('modelList').value = model.id
    $('removeModel').disabled = builtIn() || changed
    $('modelName').value = model.name
    $('modelName').readOnly = builtIn()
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
    const base = copy ? model.name.slice(0, 23) + ' 副本' : '新模板'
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
