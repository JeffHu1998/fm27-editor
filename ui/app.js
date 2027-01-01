'use strict'
let schema,
  meta,
  person,
  tab = 0,
  view = 'players',
  page = 0,
  count = 0,
  serial = 0,
  selection = 0,
  timer
const defaults = () => ({
  pool: 'all',
  ranges: [],
  club: '',
  nation: '',
  transfer: '',
  pricing: '',
  sort: view === 'contracts' ? 'expiry' : scoreKey(),
  desc: view !== 'contracts',
  edited: false,
})
let query
const fields = {
  rawScore: '评分（满分 374.5）',
  score: '评分（%）',
  ...dealFields,
  bargain: '身价性价比',
  ca: '当前能力 CA',
  pa: '潜在能力 PA',
  age: '年龄',
  height: '身高 (cm)',
  value: '身价',
  wage: '周薪',
}
function notice(message, title = '操作未完成') {
  $('noticeTitle').textContent = title
  $('message').textContent = message
  $('notice').showModal()
}
async function call(op, arg) {
  const { value, error } = await window.fm.call(op, arg)
  if (error) throw Error(error)
  return value
}
window.addEventListener('unhandledrejection', (e) => notice(e.reason.message))
async function busy(message, fn) {
  $('loading').hidden = false
  $('busyText').textContent = message
  try {
    await fn()
  } finally {
    $('loading').hidden = true
  }
}
async function openFile(auto = false) {
  clearTimeout(timer)
  await busy('正在读档…', async () => {
    const result = await call('open', auto)
    if (!result) return
    meta = result
    allocationPreferences.clear()
    const currencyInfo = currencyLabels()
    updateIntake(meta)
    const labels = new Map()
    $('candidateList').replaceChildren(
      ...meta.candidates.map(({ name, pool, total }) => {
        const n = (labels.get(name) || 0) + 1
        labels.set(name, n)
        return new Option(name + (n > 1 ? ' (' + n + ')' : '') + ' · ' + total + ' 人', pool)
      }),
    )
    $('poolBar').hidden = false
    $('file').innerHTML =
      icon('file') + '<span>' + esc(meta.file) + '</span><small> · ' + meta.date + ' · ' + meta.currency.name + (meta.currency.fallback ? '（默认）' : '') + '</small>'
    $('file').title = meta.path + '　用时 ' + meta.seconds + ' 秒　' + currencyInfo
    tab = view === 'players' ? 0 : 4
    await reset()
  })
}
function renderPools() {
  const { team, shortlist, candidates } = meta
  const squad = $('mySquad'),
    club = $('myClub'),
    list = $('myShortlist')
  squad.disabled = !team
  club.hidden = !team
  squad.textContent = team ? '我的阵容 · ' + team.name + ' ' + team.matched : '我的阵容'
  squad.title = team
    ? team.name + '一线队 · ' + (team.source === 'ids' ? '按球员 ID' : '按姓名') +
      '匹配 ' + team.matched + ' / ' + team.total + ' 人' + (team.loanedOut ? '，含外租 ' + team.loanedOut + ' 人' : '')
    : '未找到你执教的俱乐部'
  club.textContent = team ? '全梯队 ' + team.clubCount : '全梯队'
  club.title = team
    ? (team.verified ? '各梯队名单含外租球员' : '含外租球员，部分梯队可能缺失') +
      (team.clubMissing.length ? '，另有 ' + team.clubMissing.length + ' 人缺少完整档案' : '')
    : ''
  const saved = $('candidates')
  const active = candidates.find((group) => group.pool === query.pool)
  const groupCount = candidates.filter((group) => !group.combined).length
  saved.disabled = !groupCount
  saved.textContent =
    groupCount > 1
      ? '候选名单 · ' + groupCount + ' 组'
      : groupCount
        ? '候选名单 ' + candidates[0].total
        : '候选名单 · 未找到'
  saved.title = groupCount
    ? '切换分组会保留筛选条件。'
    : '未找到候选名单，可导入外部名单。'
  $('candidatePicker').hidden = !active
  if (active) {
    $('candidateList').value = active.pool
    $('candidateCount').textContent = '匹配 ' + active.matched + ' / ' + active.total + ' 人'
  }
  list.textContent = shortlist ? '外部名单 ' + shortlist.matched : '外部名单'
  list.title = shortlist
    ? shortlist.names.join('、') + '　已匹配 ' + shortlist.matched + ' / ' + shortlist.total
    : '导入 .fmf 或 .slf 名单。只有一份时自动读取。'
  for (const el of $('poolBar').querySelectorAll('[data-pool]')) {
    el.setAttribute('aria-pressed', String(el === saved ? !!active : el.dataset.pool === query.pool))
  }
}
async function changePool(pool, pick = false) {
  if (pool === 'candidates') pool = $('candidateList').value
  if (pool === 'shortlist' && (pick || !meta.shortlist)) {
    let result
    try {
      result = await call('shortlist', pick)
    } catch (error) {
      notice(error.message, '无法读取引援名单')
      return
    }
    if (!result) return
    meta.shortlist = result
    if (result.matched < result.total || !result.total) {
      notice(
        result.total
          ? '已匹配 ' +
              result.matched +
              ' / ' +
              result.total +
              ' 人。未找到的球员 ID（前 20 个）\n' +
              result.missing.join('、')
          : '所选引援名单为空。',
        '读取引援名单',
      )
    }
  }
  query.pool = pool
  await refresh()
}
async function reset() {
  if ($('candidateList').options.length) $('candidateList').selectedIndex = 0
  $('position').value = 'outfield'
  syncScoreMode()
  $('gender').value = $('text').value = $('age').value = ''
  query = defaults()
  await refresh()
}
function filters() {
  const ranges = query.ranges.map((r) => ({
    key: r.key,
    min: storedLimit(r.key, r.min, false),
    max: storedLimit(r.key, r.max, true),
  }))
  const age = Number($('age').value)
  if (age) ranges.push({ key: 'age', min: age < 0 ? -age : null, max: age > 0 ? age : null })
  return { ...query, page, ranges, position: $('position').value, gender: $('gender').value, text: $('text').value }
}
function chips() {
  const items = []
  if (query.pool === 'shortlist') {
    const { names, total, matched } = meta.shortlist
    const label = names.length === 1 ? names[0] : names.length + ' 份引援名单'
    items.push([label + ' · 匹配 ' + matched + ' / ' + total, () => (query.pool = 'all')])
  }
  for (const key of ['club', 'nation']) if (query[key]) items.push([query[key], () => (query[key] = '')])
  for (const k of ['transfer', 'pricing'])
    if (query[k]) {
      const option = [...$('filterForm').elements[k].options].find((o) => o.value === query[k])
      items.push([option.textContent, () => (query[k] = '')])
    }
  query.ranges.forEach(({ key, min, max }, i) =>
    items.push([
      fields[key] + ' ' + (min == null ? '≤ ' + max : max == null ? '≥ ' + min : min + '–' + max),
      () => query.ranges.splice(i, 1),
    ]),
  )
  const team = query.pool === 'squad' && meta.team
  const warn = team && (team.source === 'summary' || team.missing.length)
  const club = query.pool === 'club' && meta.team
  const incomplete = club && club.clubMissing.length
  $('chips').hidden = !items.length && !warn && !incomplete
  $('chips').innerHTML = items.map(([x]) => '<button>' + esc(x) + '　×</button>').join('')
  ;[...$('chips').children].forEach(
    (el, i) =>
      (el.onclick = () => {
        items[i][1]()
        refresh()
      }),
  )
  if (incomplete) {
    const details = document.createElement('button')
    details.textContent = '另有 ' + incomplete + ' 人缺少完整档案 · 查看详情'
    details.onclick = () => notice(
      '以下球员的资料不全，无法编辑。\n\n' +
      club.clubMissing.join('、'), '全梯队名单')
    $('chips').prepend(details)
  }
  if (warn) {
    const details = document.createElement('button')
    const label = team.source === 'summary' ? '按姓名匹配' : '一线队'
    details.textContent = (team.total ? label + ' ' + team.matched + ' / ' + team.total : '缺少一线队名单') + ' · 查看详情'
    details.onclick = () => notice([
      team.source === 'summary' ? '未找到一线队名单，按姓名查找可能遗漏球员。' : '部分球员的资料不全。',
      team.missing.length ? '未找到的球员\n' + team.missing.join('、') : '',
      team.clubCount ? '请在「全梯队」查找其他球员。' : '请在「全部球员」中搜索俱乐部名称。',
    ].filter(Boolean).join('\n\n'), '一线队名单')
    $('chips').prepend(details)
  }
  $('filter').classList.toggle(
    'active',
    !!(query.club || query.nation || query.transfer || query.pricing || query.ranges.length),
  )
}
function renderList(result) {
  const extra = !['ca', 'pa', ...scoreKeys, 'age', 'value', 'bargain'].includes(query.sort)
    ? query.sort
    : null
  const col = (key, title) =>
    `<th data-sort="${key}" class="${key === query.sort ? 'sorted' : ''}">${title}${key === query.sort ? (query.desc ? ' ↓' : ' ↑') : ''}</th>`
  $('list').dataset.view = view
  document
    .querySelectorAll('#views button')
    .forEach((el) => el.classList.toggle('active', el.dataset.view === view))
  if (view !== 'players') {
    dealList(result.rows, col, Object.hasOwn(dealFields, query.sort) ? query.sort : null)
  } else {
    $('head').innerHTML =
      '<tr><th>球员 / 国籍</th>' +
      col('age', '年龄') +
      '<th>位置</th><th>俱乐部</th>' +
      col('ca', 'CA') +
      col('pa', 'PA') +
      col(extra || 'value', extra ? fields[extra].split(' ')[0] : '身价') +
      col(scoreKey(), titles[scoreKey()]) +
      col('bargain', '性价比') +
      '</tr>'
    $('head').querySelector('[data-sort="bargain"]').title = bargainHelp
    $('rows').innerHTML = result.rows
      .map(
        (p) => `<tr data-id="${p.eid}">
   <td title="${playerTitle(p)}"><b>${p.changed ? '✎ ' : ''}${esc(p.name)}</b>${englishLabel(p)}<small>${p.loanedOut ? '<em>外租</em>' : ''}${esc(p.nation)}</small></td>
   <td>${p.age}</td><td>${schema.positions[p.best]}</td><td title="${esc(p.club)}">${esc(p.club || '—')}</td>
   <td>${p.ca}</td><td>${p.pa}</td><td title="${extra ? (extra === 'wage' ? exact(p.wage) : p.extra ?? '—') : exact(p.value)}">${extra ? (extra === 'wage' ? money(p.wage) : p.extra) : valuation(p.value)}</td>
   <td><span class="rank ${(useRaw(p) ? p.rawScore < 374.5 * 0.6 : p.score < 60) ? 'mid' : ''}">${scoreText(p)}</span></td>
   <td class="bargain ${p.bargain >= 90 ? 'high' : ''}" title="${bargainDetail(p)}">${bargainText(p)}</td></tr>`,
      )
      .join('')
  }
  for (const el of $('head').querySelectorAll('[data-sort]'))
    el.onclick = () => {
      query.desc = el.dataset.sort !== query.sort || !query.desc
      query.sort = el.dataset.sort
      refresh()
    }
  $('list').scrollTop = 0
  $('empty').hidden = count !== 0
  $('total').textContent = num(count) + ' 人'
  $('status').textContent =
    (count ? num(page * 80 + 1) + ' – ' + num(page * 80 + result.rows.length) + ' / ' : '') +
    num(count) +
    ' 人'
  $('exportList').disabled = !count
  $('jump').disabled = !count
  $('jump').value = count ? page + 1 : 0
  $('page').textContent = '/ ' + num(Math.ceil(count / 80))
  $('prev').disabled = page === 0
  $('next').disabled = (page + 1) * 80 >= count
  $('save').disabled = !result.changes && !meta.intake?.some(p => p.changed)
  $('edited').hidden = !result.changes && !query.edited
  $('edited').textContent = (query.edited ? '显示全部' : '已修改') + ' · ' + result.changes
  $('edited').classList.toggle('active', query.edited)
}
async function refresh(next = 0, keep = null) {
  if (!meta) return
  $('exportList').disabled = true
  const seq = ++serial
  selection++
  page = next
  renderPools()
  chips()
  const result = await call('query', { ...filters(), focus: keep })
  if (seq !== serial) return
  page = result.page
  count = result.count
  if (!result.rows.length && count) return refresh(0, keep)
  renderList(result)
  const group = meta.candidates.find((item) => item.pool === query.pool)
  $('empty').textContent =
    group && !group.matched
      ? group.total
        ? '未找到这些候选球员的完整资料'
        : '候选名单为空'
        : $('gender').value === 'female'
          ? '未找到女足球员，请检查筛选条件和已加载的联赛'
          : '没有匹配的球员'
  if (result.rows.length) {
    await select(result.rows.find((x) => x.eid === keep)?.eid ?? result.rows[0].eid)
    if (keep) $('rows').querySelector('tr.selected')?.scrollIntoView({ block: 'center' })
  } else {
    person = null
    $('profile').innerHTML = '<div class="empty">请调整筛选条件</div>'
  }
}
async function select(id) {
  const seq = ++selection
  const p = await call('detail', id)
  if (seq !== selection) return
  person = p
  document
    .querySelectorAll('tr[data-id]')
    .forEach((el) => el.classList.toggle('selected', Number(el.dataset.id) === id))
  renderProfile(p)
}
function options(sort = false) {
  return Object.entries(sort ? { ...fields, status: '转会状态' } : fields)
    .map(([k, n]) => `<option value="${k}">${n}</option>`)
    .join('')
}
function addRange({ key = 'value', min = null, max = null } = {}) {
  const row = document.createElement('div')
  row.className = 'condition'
  row.innerHTML = `<select aria-label="筛选项目">${options()}</select><input type="number" placeholder="最低" min="0" step="any"><span>–</span><input type="number" placeholder="最高" min="0" step="any"><button type="button" class="quiet" aria-label="删除条件">×</button>`
  row.children[0].value = key
  const updateLimits = () => {
    for (const input of row.querySelectorAll('input')) {
      const k = row.children[0].value
      const date = dateKeys.includes(k)
      input.type = date ? 'date' : 'number'
      input.min = date ? '1900-01-01' : k === 'daysLeft' ? '-3660' : '0'
      if (['bargain', 'transferIndex', 'costIndex', 'score'].includes(k)) input.max = '100'
      else if (k === 'rawScore') input.max = '374.5'
      else input.removeAttribute('max')
    }
  }
  row.children[0].onchange = updateLimits
  updateLimits()
  row.children[1].value = min ?? ''
  row.children[3].value = max ?? ''
  row.lastElementChild.onclick = () => row.remove()
  $('conditions').append(row)
}
function filterDialog() {
  const f = $('filterForm').elements
  const scores = [scoreKey()]
  if ($('position').value !== '0') scores.push(scoreKey() === 'score' ? 'rawScore' : 'score')
  f.club.value = query.club
  f.nation.value = query.nation
  f.transfer.value = query.transfer
  f.pricing.value = query.pricing
  f.sort.innerHTML = options(true)
  f.sort.querySelector('[value="rawScore"]').disabled = $('position').value === '0'
  f.sort.value = query.sort
  f.direction.value = query.desc ? '1' : '0'
  $('conditions').replaceChildren()
  if (query.ranges.length) query.ranges.forEach(addRange)
  else
    (view === 'players'
      ? ['value', 'bargain', ...scores, 'ca', 'pa', 'a38']
      : view === 'contracts'
        ? ['contractStart', 'expiry', 'asking', 'release', 'wage', scoreKey()]
        : ['fee', 'transferIndex', 'cost', 'costIndex', scoreKey()]
    ).forEach((key) => addRange({ key }))
  $('filters').showModal()
}
async function applyFilter(e) {
  e.preventDefault()
  const f = e.target.elements,
    ranges = []
  for (const el of $('conditions').children) {
    const [key, a, , b] = el.children,
      min = a.value === '' ? null : a.type === 'date' ? a.value : a.valueAsNumber,
      max = b.value === '' ? null : b.type === 'date' ? b.value : b.valueAsNumber
    if (min == null && max == null) continue
    if (min != null && max != null && min > max) return notice('最低值不能大于最高值。')
    ranges.push({ key: key.value, min, max })
  }
  if (scoreKeys.includes(f.sort.value) && f.sort.value !== scoreKey() && $('position').value !== '0')
    await setScoreMode(f.sort.value)
  Object.assign(query, {
    ranges,
    club: f.club.value.trim(),
    nation: f.nation.value.trim(),
    transfer: f.transfer.value,
    pricing: f.pricing.value,
    sort: scoreKeys.includes(f.sort.value) ? scoreKey() : f.sort.value,
    desc: f.direction.value === '1',
  })
  if (
    ![...dealColumns, ...contractColumns, ...scoreKeys].includes(query.sort) &&
    !Object.hasOwn(dealFields, query.sort)
  )
    view = 'players'
  else if (!scoreKeys.includes(query.sort) && query.sort !== 'status') {
    if ([...dateKeys, 'daysLeft', 'asking', 'storedAsk', 'release'].includes(query.sort))
      view = 'contracts'
    else if (['fee', 'cost', 'transferIndex', 'costIndex'].includes(query.sort)) view = 'deals'
    else if (view === 'deals') view = 'players'
  } else if (query.sort === 'status' && view === 'players') view = 'contracts'
  else if (
    scoreKeys.includes(query.sort) &&
    (view === 'contracts' ||
      query.pricing ||
      query.transfer ||
      ranges.some((r) => Object.hasOwn(dealFields, r.key)))
  )
    view = 'deals'
  if (view !== 'players' && (query.transfer || query.pricing || Object.hasOwn(dealFields, query.sort)))
    tab = 4
  $('filters').close()
  refresh()
}
// Keep lock preferences per player until the next save is loaded.
const allocationPreferences = new Map()
function allocationControls(player, youth) {
  const key = youth ? 'youth-' + player.uid : 'player-' + player.eid
  const prefs = allocationPreferences.get(key) || {
    locked: new Set([24, 25, 41, 44, 47, 48, 49, ...player.attrs.slice(54).map((_, i) => 54 + i)]),
    reserve: 0,
  }
  allocationPreferences.set(key, prefs)
  const fields = $('editForm').elements
  const locks = []
  for (let i = 0; i < player.attrs.length; i++) {
    const input = fields['a' + i]
    const row = input.parentElement
    row.className = 'attributeField'
    const label = document.createElement('label')
    label.className = 'pin'
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = prefs.locked.has(i)
    box.setAttribute('aria-label', '固定' + schema.names[i])
    box.oninput = () => {
      if (box.checked) prefs.locked.add(i)
      else prefs.locked.delete(i)
    }
    label.append(box, '固定')
    const item = document.createElement('div')
    item.className = 'attributeItem'
    row.before(item)
    item.append(row, label)
    locks.push(box)
  }
  $('reserve').value = prefs.reserve
  $('clearPins').onclick = () => {
    for (const box of locks) box.checked = false
    prefs.locked.clear()
    $('editFields').dispatchEvent(new Event('input'))
  }
  return () => {
    const reserve = $('reserve').valueAsNumber
    if ($('reserve').validity.valid) prefs.reserve = reserve
    $('clearPins').textContent = '取消全部固定（' + prefs.locked.size + '）'
    return {
      ...(youth ? { uid: player.uid, ca: fields.ca.valueAsNumber } : { id: player.eid, ca: player.ca }),
      reserve,
      levels: player.attrs.map((_, i) => fields['a' + i].valueAsNumber),
      locked: [...prefs.locked],
    }
  }
}

let editTarget
function editDialog(target, onIntake) {
  const youth = !!onIntake
  editTarget = { ...target, onIntake }
  const person = target
  $('restore').disabled = !target.changed
  $('editTitle').textContent = '编辑 · ' + person.name
  $('scorePreview').textContent = youth ? '' : `评分 ${scoreText(person)}　性价比 ${bargainText(person)}`
  const session = editTarget
  let version = 0, readInputs
  function showBudget(rca, q) {
    const left = q.ca - q.reserve - rca
    $('budgetPreview').classList.toggle('over', left < 0)
    $('budgetPreview').textContent = 'CA ' + q.ca + ' · RCA ' + rca + (q.reserve ? ' + 预留 ' + q.reserve : '') +
      (left === 0 ? ' · 已平衡' : left > 0 ? ' · 剩余 ' + left : ' · 超出 ' + -left)
  }
  $('editFields').oninput = async () => {
    const seq = ++version
    const fields = $('editForm').elements
    const q = readInputs()
    $('budgetPreview').classList.remove('over')
    $('scorePreview').textContent = ''
    const invalidCA = youth && q.ca > fields.pa.valueAsNumber
    if (!$('editForm').checkValidity() || invalidCA || q.reserve >= q.ca) {
      $('budgetPreview').textContent = invalidCA ? 'CA 不能高于 PA' :
        q.reserve >= q.ca ? '预留须低于 CA' : '请检查输入范围'
      return
    }
    if (youth) {
      const rca = await call('youthBudget', q)
      if (seq === version && editTarget === session) showBudget(rca, q)
      return
    }
    const value = fields.value.disabled ? person.value : storedAmount(fields.value.valueAsNumber, person.value, 300000000)
    const next = await call('preview', { id: person.eid, attrs: q.levels, value, withBudget: true })
    if (seq !== version || editTarget !== session) return
    showBudget(next.rca, q)
    $('scorePreview').textContent =
      `评分 ${scoreText(person)} → ${scoreText(next)}　性价比 ${bargainText(person)} → ${bargainText({ ...next, value })}`
  }
  const intro = '<p class="note">勾选「固定」保留当前输入。' +
    (youth ? '按所填 CA 分配。' : '按当前 CA 分配，不修改 CA、PA 或身价。') +
    '双脚按位置计入 RCA，其他隐藏属性权重为 0。预留仅减少分配预算。应用后请另存副本，保留原档。</p>' +
    '<div class="pinTools"><label>隐藏属性预留 CA <input id="reserve" type="number" min="0" max="199" required></label><button type="button" id="clearPins"></button></div>'
  const primary = youth
    ? '<h3>能力 · 1–200</h3>' + ['ca', 'pa'].map(k =>
      '<label>' + (k === 'ca' ? '当前能力 CA' : '潜在能力 PA') +
      '<input type="number" required min="1" max="200" name="' + k + '" value="' + person[k] + '"></label>').join('')
    : `<label>身价（${meta.currency.name}）<input type="number" min="0" max="${localAmount(300000000)}" name="value" value="${localAmount(person.value) ?? ''}" ${person.value == null || person.value > 300000000 ? 'disabled title="身价未知或超过可编辑范围"' : 'required'}></label>`
  $('editFields').innerHTML = intro + '<div class="editGrid">' + primary +
   `${Object.entries(schema.groups)
     .map(
       ([k, ids]) =>
         '<h3>' +
         k +
         '</h3>' +
         ids.filter(i => i < person.attrs.length)
           .map(
             (i) =>
               `<label>${schema.names[i]}<input name="a${i}" type="number" required min="1" max="20" value="${person.attrs[i]}"></label>`,
           )
           .join(''),
     )
     .join('')}</div>`
  readInputs = allocationControls(person, youth)
  $('editFields').oninput()
  $('randomize').onclick = async () => {
    if (!$('editForm').reportValidity()) return
    const q = readInputs()
    if (youth && q.ca > $('editForm').elements.pa.valueAsNumber) return notice('CA 不能高于 PA')
    const seq = ++version
    const result = await call('allocate', q)
    if (seq !== version || editTarget !== session || !$('editor').open) return
    const fields = $('editForm').elements
    for (const [key, value] of Object.entries(result.attrs)) fields[key].value = value
    if (youth) showBudget(result.rca, q)
    else await $('editFields').oninput()
  }
  $('editor').showModal()
  $('editFields').scrollTop = 0
}
async function edit(values) {
  if (editTarget.onIntake) {
    const target = editTarget
    const result = await call('edit', { intake: true, id: target.uid, values })
    $('editor').close()
    target.onIntake(result)
    $('save').disabled = !result.editCount
    return
  }
  const id = editTarget.eid
  if (values.value != null) values.value = storedAmount(values.value, editTarget.value, 300000000)
  await call('edit', { id, values })
  $('editor').close()
  await refresh(page, id)
}
function syncScoreMode() {
  const control = $('scoreMode')
  control.disabled = $('position').value === '0'
  control.value = scoreKey()
  if (scoreKeys.includes(query?.sort)) query.sort = scoreKey()
}
async function setScoreMode(mode) {
  try {
    schema.settings.scoreMode = await call('scoreMode', mode)
  } finally {
    syncScoreMode()
  }
}
async function init() {
  schema = await call('init')
  schema.names.forEach((n, i) => (fields['a' + i] = n))
  document.querySelectorAll('[data-icon]').forEach((el) => (el.outerHTML = icon(el.dataset.icon)))
  $('position').replaceChildren(
    new Option('非门将', 'outfield'),
    ...positionOrder.map(i => new Option(schema.positions[i], String(i))),
  )
  query = defaults()
  syncScoreMode()
  $('scoreMode').onchange = async e => {
    await setScoreMode(e.target.value)
    await refresh()
  }
  $('open').onclick = () => openFile()
  $('showIntake').onclick = () => openIntake(meta)
  for (const el of $('poolBar').querySelectorAll('[data-pool]')) {
    el.onclick = () => changePool(el.dataset.pool)
  }
  $('exportList').onclick = () =>
    busy('正在导出候选名单…', async () => {
      const result = await call('exportList', filters())
      if (result) notice('在 FM27 的「招募 → 候选名单」中载入这份文件。\n' + result.file,
        '已导出 ' + num(result.count) + ' 名球员')
    })
  $('chooseList').onclick = () => changePool('shortlist', true)
  $('candidateList').onchange = () => changePool($('candidateList').value)
  $('exitCandidates').onclick = () => changePool('all')
  $('save').onclick = () =>
    busy('正在保存并校验副本…', async () => {
      const file = await call('save')
      if (file) notice('副本已通过校验。请在游戏中试读，并保留原档。\n' + file, '已另存副本')
    })
  $('rows').onclick = (e) => {
    const tr = e.target.closest('tr')
    if (tr) select(Number(tr.dataset.id))
  }
  $('text').oninput = () => {
    clearTimeout(timer)
    timer = setTimeout(() => refresh(), 165)
  }
  $('age').onchange = $('gender').onchange = () => refresh()
  $('position').onchange = () => {
    syncScoreMode()
    refresh()
  }
  $('prev').onclick = () => refresh(page - 1)
  $('next').onclick = () => refresh(page + 1)
  $('jump').onfocus = (e) => e.target.select()
  $('jump').onkeydown = (e) => {
    if (e.key !== 'Enter') return
    const n = Number(e.target.value)
    if (Number.isInteger(n) && n >= 1 && n <= Math.ceil(count / 80)) refresh(n - 1)
    else e.target.value = page + 1
    e.target.blur()
  }
  $('edited').onclick = () => {
    query.edited = !query.edited
    refresh()
  }
  $('reset').onclick = reset
  for (const el of $('views').children)
    el.onclick = () => {
      view = el.dataset.view
      tab = view === 'players' ? 0 : 4
      const visible =
        view === 'players'
          ? ['score', 'rawScore', 'age', 'ca', 'pa', 'value', 'bargain']
          : view === 'contracts'
            ? contractColumns
            : [scoreKey(), ...dealColumns.slice(1)]
      if (!visible.includes(query.sort)) {
        query.sort = view === 'contracts' ? 'expiry' : scoreKey()
        query.desc = view !== 'contracts'
      }
      refresh()
    }
  $('filter').onclick = filterDialog
  $('add').onclick = () => addRange({ key: 'a34' })
  $('filterForm').onsubmit = applyFilter
  $('clear').onclick = () => {
    $('conditions').replaceChildren()
    $('filterForm').reset()
    $('filterForm').elements.sort.value = defaults().sort
  }
  $('editForm').onsubmit = (e) => {
    e.preventDefault()
    edit(Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, Number(v)])))
  }
  $('restore').onclick = () => { if (confirm('撤销对这名球员的所有修改？')) edit({}) }
  document.querySelectorAll('.close').forEach((el) => (el.onclick = () => el.closest('dialog').close()))
  window.onkeydown = (e) => {
    if (document.querySelector('dialog[open]') || !$('loading').hidden) return
    if (e.ctrlKey && e.key === 'o') {
      e.preventDefault()
      openFile()
      return
    }
    if (e.ctrlKey && e.key === 's') {
      e.preventDefault()
      $('save').click()
      return
    }
    if (e.target.matches('input,select')) return
    if (e.key === '/') {
      e.preventDefault()
      $('text').focus()
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault()
      const row = $('rows').querySelector('tr.selected')
      const next = e.key === 'ArrowDown' ? row?.nextElementSibling : row?.previousElementSibling
      if (next) {
        select(Number(next.dataset.id))
        next.scrollIntoView({ block: 'nearest' })
      }
    }
  }
  initSettings()
  if (schema.auto) await openFile(true)
  else $('status').textContent = '点击「读取存档」选择 .fm 文件'
}
init()
