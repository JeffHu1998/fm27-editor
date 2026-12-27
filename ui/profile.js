'use strict'
const $ = (id) => document.getElementById(id)
// Wing-backs follow the full-backs in the UI. Keep FM's original position IDs.
const positionOrder = [0, 1, 2, 3, 4, 13, 14, 5, 6, 7, 8, 9, 10, 11, 12]
const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const num = (v) => (v == null ? '—' : v.toLocaleString('zh-CN'))
const bargainHelp = '按存档身价计算性价比。转会费及三年成本的比较见引援分析。'
function bargainText(p) {
  return p.bargain == null ? '—' : p.bargain.toFixed(2) + (p.value === 0 ? '*' : '')
}
function bargainDetail(p) {
  if (p.value === 300000000) return '此身价为特殊占位值，不参与身价估算或排名。'
  if (p.bargain == null) return '缺少身价或有效价位样本，无法评估性价比。'
  const diff = p.score - p.benchmark
  const note = p.value === 0 ? '身价为 0，按最低有效价位估算。' : ''
  return `${note}百分制同价位基准 ${p.benchmark.toFixed(2)} 分，分差 ${diff > 0 ? '+' : ''}${diff.toFixed(2)} 分。${bargainHelp}`
}
const icons = {
  folder: 'M3 18V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v2M3 19l3-8h16l-3 9H3z',
  save: 'M5 3h12l4 4v13H3V3h2M8 3v6h8V3M7 20v-7h10v7',
  filter: 'M3 6h6m4 0h8M3 17h11m4 0h3M9 4h4v4H9zM14 15h4v4h-4z',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0M15 15l6 6',
  file: 'M5 3h10l4 4v14H5zM14 3v5h5M9 12h6m-6 4h5',
  pen: 'M4 16 16 4l4 4L8 20H4zM14 6l4 4',
}
const icon = (k) =>
  '<i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="' +
  icons[k] +
  '"/></svg></i>'
function shirt(p) {
  const palette = ['#97dce5', '#e9bd69', '#8cd5ac', '#e2ebee', '#99b7ff', '#ff7770', '#ada0ff']
  let seed = 0
  for (const c of p.club || String(p.uid)) seed = (seed * 31 + c.codePointAt(0)) >>> 0
  const color = palette[seed % palette.length]
  return `<svg viewBox="0 0 80 82" class="shirt" aria-hidden="true">
  <defs><linearGradient id="silk" x2=".9" y2="1"><stop stop-color="#fff" stop-opacity=".42"/><stop offset=".46" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#001b30" stop-opacity=".26"/></linearGradient></defs>
  <path fill="#082f34" d="M27 6h26v16H27z"/>
  <path id="jersey" fill="${color}" d="M28 5Q39 20 52 5L66 10 79 30 64 39 60 32V76Q40 80 20 76V32L16 39 1 30 14 10Z"/>
  <use href="#jersey" fill="url(#silk)" style="mix-blend-mode:multiply" opacity=".13"/>
  <path d="M14 10 21 24 20 33 16 39 2 30ZM66 10 59 24 60 33 64 39 78 30ZM21 37 26 62 22 73M59 39 54 62 58 74" fill="#062738" opacity=".13"/>
  <path d="M27 5Q40 24 53 5M3 28l14 8m46 0 14-8M20 73q20 4 40 0" stroke="#fff" stroke-width="3" fill="none" opacity=".84"/>
  <path d="M26 9 20 13m34-4 6 4" stroke="white" stroke-width="3"/>
  <text x="40" y="48" text-anchor="middle" fill="#17344b" font-size="15" font-family="Segoe UI" font-weight="900">${schema.codes[p.best]}</text></svg>`
}
function stat(name, value, changed = false) {
  const [c, n] =
    value >= 16
      ? ['#15a47a', '#007453']
      : value >= 12
        ? ['#4c98b2', '#2e7291']
        : value >= 8
          ? ['#c7a34d', '#987021']
          : ['#bfcace', '#76878c']
  return `<div class="stat ${changed ? 'changed' : ''}" style="--c:${c};--num:${n};--w:${5 * value}%"><span>${name}</span><div class="track"><div></div></div><b>${value || '—'}</b></div>`
}
function group(name, ids, p) {
  return `<section><div class="statHead">${name}<small>${ids.length} 项</small></div>${ids.map((i) => stat(schema.names[i], p.attrs[i], p.changes['a' + i])).join('')}</section>`
}
function linearBreakdown(p, raw) {
  const { rows, strengthSum, weightedMean, used } = p.rating
  const summary = `<div class="note">${esc(p.rating.template)} <b>${p.score.toFixed(1)} / 100</b>　加权平均 ${weightedMean.toFixed(3)} / 20<br>
    ${used} 项属性按${p.rating.builtin ? '原图强度' : '自定义权值'}分配权重。加权平均值乘以 5 得到评分。</div>
    <div class="curveHeader"><strong>${raw ? '原图胜率（%，仅供参考）' : '关键属性与得分'}</strong>
    <button type="button" id="toggleRates" ${p.rating.builtin ? '' : 'hidden'} class="quiet">${raw ? '返回评分明细' : '查看六档胜率'}</button></div>`
  if (raw) {
    const headings = ['L1', 'L4', 'L8', 'L12', 'L16', 'L20']
    return (
      summary +
      `<div class="rawRates">
      <div class="curve curveNames"><label>属性</label>${headings.map((h) => `<span>${h}</span>`).join('')}<b>等级</b></div>
      ${rows.map((r) => `<div class="curve"><label>${schema.names[r.id]}</label>${r.rates.map((n) => `<span>${n.toFixed(1)}</span>`).join('')}<b>${r.level}</b></div>`).join('')}
      </div><p class="explain">权重取自原图单列的 Δ（L20−L1）。六档胜率已分别取整到小数点后一位，仅供参考。</p>`
    )
  }
  return (
    summary +
    `<div class="keeperRow keeperLabels"><span>属性与等级</span><span>${p.rating.builtin ? '强度' : '权值'}</span><span>权重</span><span>得分</span></div>` +
    rows
      .map(
        (r) =>
          `<div class="keeperRow" title="${schema.names[r.id]}每提高 1 点，评分增加约 ${(5 * r.weight).toFixed(3)} 分">${stat(schema.names[r.id], r.level, p.changes['a' + r.id])}<span>${r.strength.toFixed(1)}</span><span>${(r.weight * 100).toFixed(2)}%</span><strong>${r.points.toFixed(2)}</strong></div>`,
      )
      .join('') +
    `<p class="explain">单项权重 = 该项权值 ÷ ${strengthSum.toFixed(1)}。总分按未舍入的权重计算，悬停可查看每升一级的加分。</p>`
  )
}
function breakdown(p, raw = false) {
  if (p.rating.mode === 'linear') return linearBreakdown(p, raw)
  const fmt = (n) => (n > 0 ? '+' : '') + n.toFixed(1)
  const headings = ['1–4', '4–8', '8–12', '12–16', '16–20']
  const rows = p.rating.rows.map((r) => {
    const name = r.weakFoot ? '弱势脚' : schema.names[r.id]
    const feet = r.weakFoot ? `（左脚 ${p.attrs[24]}，右脚 ${p.attrs[25]}）` : ''
    const title = `${name} ${r.level}${feet}　倍率 ${r.multiplier}　当前累计 ${r.gain.toFixed(2)}　20 级累计 ${r.values[20].toFixed(2)}`
    const cells = r.deltas.map(
      (d, j) =>
        `<span class="${d < 0 ? 'neg' : 'pos'} ${j === Math.max(0, Math.ceil(r.level / 4) - 1) ? 'current' : ''}">${fmt(d)}</span>`,
    )
    return `<div class="curve" title="${title}"><label>${name} ${r.level}</label>${cells.join('')}<b>${(p.rating.builtin ? r.gain : r.points).toFixed(2)}</b></div>`
  })
  const rule = p.rating.builtin
    ? `外场原分 <b>${p.rawScore.toFixed(2)} / 374.5</b> · v20261225<br>23 项属性分段累加，弱势脚取左右脚较低值。原分除以满分，再乘 100 得到综合评分。`
    : `已计入 ${p.rating.used} 项属性。按各项曲线最低点归零，负增益保留，按理论得分范围折算为百分制。`
  return `<div class="note">${esc(p.rating.template)} <b>${p.score.toFixed(1)} / 100</b><br>${rule}</div>
   <div class="curveHeader"><strong>区间增益（${p.rating.builtin ? '原分' : '百分点'}）</strong></div>
   <div class="curve curveNames"><label>属性</label>${headings.map((h) => `<span>${h}</span>`).join('')}<b>${p.rating.builtin ? '原分' : '得分'}</b></div>
   ${rows.join('')}
   <p class="explain">单项展示经过四舍五入，合计以未舍入值计算。评分不代表实际胜率。</p>`
}
function currencyNote({ name, rate, fallback }) {
  if (fallback) return '未识别游戏币种或汇率，使用英镑原值。'
  if (name === '英镑') return '按游戏偏好使用英镑。'
  return `游戏币种为${name}，存档汇率为每英镑 ${Number(rate.toFixed(6))} ${name}。`
}
function tabContent(p) {
  if (tab === 4) return acquisition(p)
  if (tab === 0)
    return (
      '<div class="attrGrid">' +
      Object.entries(schema.groups)
        .map(([k, ids]) => group(k, ids, p))
        .join('') +
      '</div>'
    )
  if (tab === 1) return breakdown(p)
  if (tab === 2)
    return (
      '<div class="note">位置熟练度为 1–20。门将与外场球员按主位置分开筛选。列表显示最熟练的位置，具体外场位置需达到 15。</div>' +
      positionOrder.map(i => stat(schema.positions[i], p.pos[i])).join('')
    )
  return (
    Object.entries({
      球员全名: p.full,
      英文名: p.english || '未找到对应原名',
      '唯一 ID': p.uid,
      性别: p.gender === 'female' ? '女' : p.gender === 'male' ? '男' : '—',
      出生日期: p.birth,
      年龄: p.age + ' 岁',
      '国籍 / 地区': p.nation,
      俱乐部: p.club || '未关联',
      身高: p.height + ' cm',
      存档身价: p.value === 300000000 ? '占位值（' + exact(p.value) + '）' : exact(p.value),
      性价比: bargainText(p),
      合同周薪: exact(p.wage),
      当前能力: p.ca,
      潜在能力: p.pa,
      存档版本: meta.build,
      存档周日期: meta.date,
    })
      .map(([k, v]) => `<div class="info"><span>${k}</span><b>${esc(v)}</b></div>`)
      .join('') +
    `<div class="info nameSource"><span>姓名来源</span><div>${meta.nameSource === 'game' ? '存档及本机 FM27 数据库' : '仅存档，可选择游戏目录补充英文名'} <button class="quiet" id="gameDir">选择游戏目录</button></div></div>
    <p class="note">${bargainDetail(p)} 只使用当前评分和身价，不计潜力与周薪。筛选和编辑不会改变原存档基准。</p>
    <p class="note">${currencyNote(meta.currency)}身价为推断的存档字段，可能与游戏报价区间不同。年龄按存档周日期计算，可能相差数天。未关联俱乐部不一定表示自由身。</p>`
  )
}
function englishLabel(p) {
  return p.english && p.english !== p.name ? '<small class="english" title="' + esc(p.english) + '">' +
    esc(p.english) + '</small>' : ''
}
function playerTitle(p) {
  return esc([p.name, p.english !== p.name && p.english, 'ID ' + p.uid].filter(Boolean).join(' · '))
}
function renderProfile(p) {
  const label = p.rating.goalkeeper ? '门将评分' : useRaw(p) ? '外场原分' : '综合评分'
  const secondary = useRaw(p) ? '百分比 ' + p.score.toFixed(1) + '%' : '原分 ' + p.rawScore?.toFixed(2)
  $('profile').innerHTML = `<div class="hero">
    <div class="heroTop">${shirt(p)}<div class="playerName"><h2 title="${esc(p.full)}">${esc(p.name)}</h2>${englishLabel(p)}<p>${p.loanedOut ? '外租至 ' : ''}${esc(p.club || '未关联俱乐部')}　·　${esc(p.nation)}</p></div>
    <div class="heroRating">${scoreText(p)}<small>${label}</small>${p.rawScore == null ? '' : `<small title="原分采用内置权重，百分比使用当前模板">${secondary}</small>`}</div></div>
    <div class="heroBottom"><span>${schema.positions[p.best]}　·　${p.age} 岁　·　${p.height} cm</span><button id="edit">${icon('pen')}${p.changed ? '继续编辑' : '编辑球员'}</button></div></div>
    <div class="metrics">${[
      ['当前能力', p.ca],
      ['潜在能力', p.pa],
      ['身价', valuation(p.value), exact(p.value)],
      ['周薪', money(p.wage), exact(p.wage)],
      ['身价性价比', bargainText(p), bargainDetail(p)],
    ]
      .map(([k, v, tip]) => `<div title="${tip ?? k}"><small>${k}</small><b>${v}</b></div>`)
      .join('')}</div>
    <div class="tabs">${['全部属性', '评分明细', '位置', '球员信息', '引援分析'].map((x, i) => `<button data-tab="${i}" class="${i === tab ? 'active' : ''}">${x}</button>`).join('')}</div>
    <div class="detailScroll">${tabContent(p)}</div>`
  if ($('gameDir')) $('gameDir').onclick = () => busy('正在读取本机英文名…', async () => {
    const result = await call('chooseDatabase')
    if (!result) return
    Object.assign(meta, result)
    await refresh(page, p.eid)
    notice('共识别 ' + num(result.englishCount) + ' 名球员的英文名，可直接用英文搜索。', '已加载本机数据库')
  })
  $('edit').onclick = () => editDialog(p)
  if (tab === 1 && p.rating.goalkeeper) {
    const panel = document.querySelector('.detailScroll')
    panel.onclick = (event) => {
      if (event.target.id === 'toggleRates')
        panel.innerHTML = breakdown(p, !panel.querySelector('.rawRates'))
    }
  }
  if (tab === 4) bindBudget(p)
  document.querySelectorAll('[data-tab]').forEach(
    (el) =>
      (el.onclick = () => {
        tab = Number(el.dataset.tab)
        renderProfile(p)
      }),
  )
}
