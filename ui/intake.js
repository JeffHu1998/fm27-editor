'use strict'

// Keep lock preferences per player until the next save is loaded.
const intakePreferences = new WeakMap()
function youthControls(player) {
  const prefs = intakePreferences.get(player) || { locked: new Set([24, 25, 41, 44, 47, 48, 49]), reserve: 0 }
  intakePreferences.set(player, prefs)
  const fields = $('editForm').elements
  const locks = []
  for (let i = 0; i < 54; i++) {
    const input = fields['a' + i]
    const row = input.parentElement
    row.className = 'youthAttr'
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
    item.className = 'youthItem'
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
      uid: player.uid, ca: fields.ca.valueAsNumber, reserve,
      levels: player.attrs.map((_, i) => fields['a' + i].valueAsNumber),
      locked: [...prefs.locked],
    }
  }
}

function updateIntake({ intake }) {
  const n = intake?.length || 0
  $('showIntake').textContent = n ? '青训预览 ' + n : '青训预览'
  const changed = intake?.filter(p => p.changed).length
  if (changed) $('showIntake').textContent += ' · 已改 ' + changed
  $('showIntake').classList.toggle('available', n > 0)
}

function openIntake({ intake = [], team, date }) {
  const dialog = $('intake')
  const label = [team?.name, date, intake.length ? intake.length + ' 人待报到' : ''].filter(Boolean)
  $('intakeClub').textContent = label.join(' · ')
  $('intakeEmpty').hidden = !!intake.length
  $('intakeBody').hidden = !intake.length
  $('intakeHelp').hidden = !intake.length
  $('intakeRows').replaceChildren()
  $('intakeHead').replaceChildren()
  $('intakeRows').onkeydown = null
  $('intakeDetail').replaceChildren()
  if (!intake.length) {
    $('intakeEmpty').textContent = !team
      ? '请读取你执教俱乐部的单人存档。'
      : !team.verified
        ? '无法确认青训球员所属的俱乐部。'
        : '未找到待报到球员。请读取收到青训邮件后、球员报到前的存档。已报到球员见「全梯队」。'
    dialog.showModal()
    return
  }
  const rows = [...intake]
  const headers = { name: '球员', age: '年龄', position: '位置', ca: 'CA', pa: 'PA' }
  let sort = 'pa', desc = true, selected
  function choose(player) {
    selected = player
    const items = $('intakeRows').children
    for (let i = 0; i < items.length; i++) items[i].classList.toggle('selected', player === rows[i])
    const detail = $('intakeDetail')
    const bio = [player.birth, player.nation, player.height && player.height + ' cm',
      'CA ' + player.ca, 'PA ' + player.pa].filter(Boolean)
    const skills = Object.entries(schema.groups).map(([title, ids]) => {
      const known = ids.filter(i => player.attrs[i] != null)
      return known.length ? group(title, known, { attrs: player.attrs, changes: player.changes || {} }) : ''
    })
    detail.innerHTML =
      '<button id="editYouth">编辑青训球员</button><h3>' + esc(player.name) + '</h3><small>UID ' + player.uid + '</small><p>' + esc(bio.join(' · ')) + '</p>' +
      '<div class="attrGrid">' + skills.join('') + '</div>'
    $('editYouth').onclick = () => editDialog(player, result => {
      Object.assign(player, result)
      updateIntake(meta)
      render()
      $('intakeRows').querySelector('.selected').scrollIntoView({ block: 'nearest' })
    })
    detail.scrollTop = 0
  }
  function render() {
    const field = p => sort === 'position' ? schema.positions[p.best] : p[sort]
    rows.sort((a, b) => {
      const x = field(a), y = field(b)
      const diff = typeof x === 'string' ? x.localeCompare(y, 'zh-CN') : x - y
      return (desc ? -diff : diff) || b.pa - a.pa || b.ca - a.ca
    })
    const head = $('intakeHead')
    head.replaceChildren()
    for (const [key, title] of Object.entries(headers)) {
      const th = document.createElement('th')
      const button = document.createElement('button')
      button.textContent = title + (key === sort ? (desc ? ' ↓' : ' ↑') : '')
      if (key === sort) th.setAttribute('aria-sort', desc ? 'descending' : 'ascending')
      button.onclick = () => {
        desc = key === sort ? !desc : key === 'pa' || key === 'ca'
        sort = key
        render()
        $('intakeHead').querySelector('[aria-sort] button').focus()
      }
      th.append(button)
      head.append(th)
    }
    $('intakeRows').innerHTML = rows.map(p =>
      '<tr><td><button>' + (p.changed ? '✎ ' : '') + esc(p.name) + '</button></td><td>' + p.age +
      '</td><td>' + esc(schema.positions[p.best]) + '</td><td>' + p.ca + '</td><td>' + p.pa + '</td></tr>'
    ).join('')
    Array.from($('intakeRows').children).forEach((tr, i) => {
      tr.onclick = () => choose(rows[i])
      tr.title = rows[i].name
    })
    $('intakeRows').closest('.intakeScroll').scrollTop = 0
    choose(selected || rows[0])
  }
  $('intakeRows').onkeydown = e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const tr = e.target.closest('tr')
    const target = e.key === 'ArrowDown' ? tr.nextElementSibling : tr.previousElementSibling
    if (!target) return
    target.querySelector('button').focus()
    target.click()
  }
  render()
  dialog.showModal()
}
