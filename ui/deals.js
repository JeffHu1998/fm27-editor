'use strict'
const dealFields = {
  transferIndex: '转会性价比',
  costIndex: '综合性价比',
  fee: '预计转会费',
  cost: '三年成本',
  asking: '挂牌参考价',
  release: '解约金',
  contractStart: '合同起始日',
  expiry: '合同到期日',
  loanExpiry: '租借到期日',
  daysLeft: '合同剩余天数',
  listedSince: '挂牌日期',
  storedAsk: '其他金额',
}
const dealColumns = ['score', 'status', 'fee', 'transferIndex', 'cost', 'costIndex']
const contractColumns = ['status', 'expiry', 'asking', 'release', 'wage', 'value']
const dateKeys = ['contractStart', 'expiry', 'listedSince', 'loanExpiry']
const titles = {
  status: '转会状态',
  score: '评分',
  rawScore: '评分',
  fee: '预计转会费',
  cost: '三年成本',
  asking: '挂牌参考价',
  release: '解约金',
  contractStart: '合同起始',
  expiry: '合同到期',
  loanExpiry: '租借到期',
  daysLeft: '剩余天数',
  value: '身价',
  wage: '周薪',
  storedAsk: '其他金额',
  listedSince: '挂牌日期',
  transferIndex: '转会性价比',
  costIndex: '综合性价比',
}
const tooltips = {
  status: '可在「高级筛选」中按转会状态查找。',
  asking: '取自挂牌期间的俱乐部记录，实际要价请在游戏中确认。',
  release: '只计入无附加条件的最低解约金。',
  transferIndex: '转会费相近时，评分越高越划算。',
  costIndex: '三年成本相近时，评分越高越划算。',
  fee: '优先用挂牌参考价，其次用身价。解约金更低时取解约金。',
  cost: '转会费 + 156 周工资 + 签字费 + 经纪费。',
  storedAsk: '可能是转会前的记录，不计入预算。',
}
const asIndex = (n) => (n == null ? '—' : n.toFixed(2))
function statusText(p) {
  const tags = []
  if (p.listed) tags.push('挂牌出售')
  if (p.loanListed) tags.push('可租借')
  if (p.onLoan) tags.push('租借中')
  return tags.join('、') || p.status
}
function costCell(p, key) {
  const n = p[key]
  if (key === 'status')
    return `<td title="${statusText(p)}"><span class="${p.listed ? 'selling' : 'muted'}">${p.status}</span></td>`
  if (scoreKeys.includes(key)) return `<td>${scoreText(p)}</td>`
  if (key === 'daysLeft' || dateKeys.includes(key))
    return `<td title="${(key === 'daysLeft' ? p.expiry : n) || '日期未知'}">${n ?? '—'}</td>`
  if (key.endsWith('Index'))
    return `<td title="${tooltips[key]}"><span class="index ${n >= 90 ? 'best' : ''}">${asIndex(n)}</span></td>`
  return `<td title="${exact(n)}　${tooltips[key] || titles[key]}">${money(n)}${key === 'fee' ? '<small>' + p.source + '</small>' : ''}</td>`
}
function dealList(rows, col, extra) {
  const columns = [...(view === 'deals' ? dealColumns : contractColumns)]
  if (view === 'deals') columns[0] = scoreKey()
  if (extra && !columns.includes(extra)) columns[columns.length - 1] = extra
  $('head').innerHTML =
    '<tr><th>球员 / 俱乐部</th>' + columns.map((key) => col(key, titles[key])).join('') + '</tr>'
  for (const th of $('head').querySelectorAll('th[data-sort]'))
    th.title = tooltips[th.dataset.sort] || titles[th.dataset.sort]
  $('rows').innerHTML = rows
    .map(
      (p) => `<tr data-id="${p.eid}">
    <td title="${playerTitle(p)} · ${esc(p.club || '未知')} · ${p.age} 岁"><b>${p.changed ? '✎ ' : ''}${p.hasPlan ? '◇ ' : ''}${esc(p.name)}</b>${englishLabel(p)}
    <small>${p.loanedOut ? '<em>外租</em>' : ''}${schema.positions[p.best]} · ${p.age} · ${esc(p.club || '未知')}</small></td>
    ${columns.map((k) => costCell(p, k)).join('')}</tr>`,
    )
    .join('')
}
function fact(k, v) {
  return `<div class="info"><span>${k}</span><b>${esc(v ?? '—')}</b></div>`
}
const budgetLimit = key => key === 'weekly' ? 10000000 : 2000000000
function budget(p) {
  const plan = p.plan || {}
  const row = (key, name, hint) =>
    `<label>${name}<input type="number" min="0" step="1" max="${localAmount(budgetLimit(key))}" name="${key}" value="${localAmount(plan[key]) ?? ''}" placeholder="${hint}"></label>`
  return `<form id="budget">
    <div class="pair">${row('fee', '转会费', '自动估算')}${row('weekly', '拟定周薪', '默认用合同周薪')}</div>
    <div class="pair">${row('signing', '签字费', '留空不计')}${row('agent', '经纪费', '留空不计')}</div>
    <div class="pair"><button type="button" id="clearPlan">恢复自动估算</button><button class="primary">应用预算</button></div>
    <p class="explain">转会费填 0 可试算免签。金额换算后取整。预算不写入存档，读档后清空。</p></form>`
}
function acquisition(p) {
  const benchmark = (v) =>
    v == null ? '' : compareRating(p.score, v)
  const missing =
    p.fee == null
      ? p.onLoan
        ? '租借中，买断条件不明。'
        : p.status === '疑似自由身'
          ? '未找到合同和球队，请在游戏中确认能否免签。'
          : '无法估算转会费，请手动填写。'
      : ''
  const help =
    p.plan?.fee != null
      ? '已采用你的报价。'
      : p.source === '身价估算'
        ? '转会费按身价估算。'
        : p.source === '解约金'
          ? '按解约金估算，请确认条款是否适用。'
          : p.source === '挂牌参考'
            ? '按挂牌记录估算，实际要价可能不同。'
            : missing
  return `<section class="recruit">
    <div class="dealStats">
      <div title="${tooltips.transferIndex + benchmark(p.feeBenchmark)}">转会性价比<b>${asIndex(p.transferIndex)}</b>转会费 ${money(p.fee)}</div>
      <div title="${tooltips.costIndex + benchmark(p.costBenchmark)}">综合性价比<b>${asIndex(p.costIndex)}</b>三年成本 ${money(p.cost)}</div>
    </div>
    <p class="explain">${help} 性价比越高越划算，90 约为前 10%。</p>
    <div class="statHead">转会与合同</div>
    ${fact('转会状态', statusText(p))}${fact('签约俱乐部', p.owner || '未知')}
    ${p.onLoan ? fact('租借球队', p.loanClub || '未知') + fact('租借到期', p.loanExpiry) : ''}
    ${fact('合同起始', p.contractStart || '未知')}
    ${fact('合同到期', p.expiry ? p.expiry + '　' + (p.daysLeft >= 0 ? '约剩 ' + p.daysLeft + ' 天' : '已到期') : '未知')}
    ${p.listed ? fact('挂牌日期', p.listedSince) : ''}
    ${fact('挂牌参考价', p.asking != null ? exact(p.asking) + '　记录于 ' + p.offerDate : p.listed ? '已挂牌，价格未知' : '—')}
    ${p.storedAsk != null ? fact('其他金额', exact(p.storedAsk) + '　可能是旧记录，不计入预算') : ''}
    ${fact('解约金', p.release == null ? '未知' : exact(p.release))}
    ${p.conditional ? fact('其他条款', exact(p.conditional) + '　条件不明，不计入预算') : ''}
    <div class="statHead">三年引援预算</div>
    ${fact('预计转会费', p.fee == null ? '待确认' : moneyFull(p.fee) + '　' + p.source)}
    ${fact('工资支出', p.salary == null ? '周薪未知' : exact(p.weekly) + ' × 156 周 ≈ ' + exact(p.salary))}
    ${fact('签字费 / 经纪费', [p.plan?.signing, p.plan?.agent].map((n) => (n == null ? '未计' : exact(n))).join(' / '))}
    ${fact('三年成本', moneyFull(p.cost))}
    <p class="explain">不含奖金、税费和未填写的费用。</p>
    <div class="statHead">手动预算 · ${meta.currency.name}</div>${budget(p)}
  </section>`
}
const moneyFull = (n) => (n == null ? '待确认' : exact(n))
function bindBudget(p) {
  const form = $('budget')
  if (!form) return
  const update = async (values) => {
    await call('plan', { id: p.eid, values })
    await refresh(page, p.eid)
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    update(
      Object.fromEntries(
        [...new FormData(form)].filter(([, v]) => v !== '').map(([k, v]) => [k, storedAmount(Number(v), p.plan?.[k], budgetLimit(k))]),
      ),
    )
  }
  $('clearPlan').onclick = () => update({})
}
