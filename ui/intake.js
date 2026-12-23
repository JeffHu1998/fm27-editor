'use strict'

// Keep pre-intake records separate from editable players.
function updateIntake({ intake }) {
  const n = intake?.length || 0
  $('showIntake').textContent = n ? '青训预览 ' + n : '青训预览'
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
      ? '未能确认执教球队，请读取正在执教俱乐部的单人生涯存档。'
      : !team.verified
        ? '未能核实本存档的球队关联，无法确认本队青训名单。'
        : '未读到本队待报到的青训名单。请读取收到青训预览邮件后、球员报到前的存档。已报到的球员请在「全梯队」中查看。'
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
      return known.length ? group(title, known, { attrs: player.attrs, changes: {} }) : ''
    })
    detail.innerHTML =
      '<h3>' + esc(player.name) + '</h3><small>UID ' + player.uid + '</small><p>' + esc(bio.join(' · ')) + '</p>' +
      '<div class="attrGrid">' + skills.join('') + '</div>'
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
      '<tr><td><button>' + esc(p.name) + '</button></td><td>' + p.age +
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
