'use strict'
const dealFields = {
  transferIndex: '转会性价比',
  costIndex: '综合性价比',
  fee: '预计转会费',
  cost: '三年成本',
  asking: '挂牌参考价',
  release: '解约金',
  expiry: '合同到期日',
  loanExpiry: '租借到期日',
  daysLeft: '合同剩余天数',
  listedSince: '挂牌日期',
  storedAsk: '独立金额',
}
const dealColumns = ['score', 'status', 'fee', 'transferIndex', 'cost', 'costIndex']
const contractColumns = ['status', 'expiry', 'asking', 'release', 'wage', 'value']
const dateKeys = ['expiry', 'listedSince', 'loanExpiry']
const titles = {
  status: '转会状态',
  score: '评分',
  rawScore: '原分',
  fee: '预计转会费',
  cost: '三年成本',
  asking: '挂牌参考价',
  release: '解约金',
  expiry: '合同到期',
  loanExpiry: '租借到期',
  daysLeft: '剩余天数',
  value: '身价',
  wage: '周薪',
  storedAsk: '独立金额',
  listedSince: '挂牌日期',
  transferIndex: '转会性价比',
  costIndex: '综合性价比',
}
const tooltips = {
  status: '出售挂牌、可租借和已租借分别识别。可在高级筛选中按状态查找。',
  asking: '挂牌中且匹配当前合同俱乐部及日期的金额线索，尚未在游戏内逐项确认。',
  release: '普通最低解约金。其他有条件条款不自动计入。',
  transferIndex: '与相近预计转会费的球员比较评分，按分差计算百分位。越高越好。',
  costIndex: '按三年成本比较评分，按分差计算百分位。越高越好。',
  fee: '优先采用挂牌参考价，其次为普通身价估算，普通解约金可以降低预估。',
  cost: '预计转会费 + 156 周工资 + 已填写的签字费、经纪费。未填写的附加费不计入。',
  storedAsk: '独立金额可能在转会后保留，仅供核对。',
}
const asIndex = (n) => (n == null ? '—' : n.toFixed(2))
function statusText(p) {
  const tags = []
  if (p.listed) tags.push('出售挂牌')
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
    <td title="${playerTitle(p)} · ${esc(p.club || '未关联')} · ${p.age} 岁"><b>${p.changed ? '✎ ' : ''}${p.hasPlan ? '◇ ' : ''}${esc(p.name)}</b>${englishLabel(p)}
    <small>${p.loanedOut ? '<em>外租</em>' : ''}${schema.positions[p.best]} · ${p.age} · ${esc(p.club || '未关联')}</small></td>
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
    <div class="pair">${row('fee', '转会费', '自动估算')}${row('weekly', '拟议周薪', '沿用合同周薪')}</div>
    <div class="pair">${row('signing', '签字费', '未知，暂不计')}${row('agent', '经纪费', '未知，暂不计')}</div>
    <div class="pair"><button type="button" id="clearPlan">恢复自动估算</button><button class="primary">应用预算</button></div>
    <p class="explain">按${meta.currency.name}填入实际报价，换算到存档单位时取整。可手动填 0 模拟免签。预算只在当前读档期间有效，不写入游戏。</p></form>`
}
function acquisition(p) {
  const benchmark = (v) =>
    v == null ? '' : ` 百分制同价位基准 ${v.toFixed(2)} 分，分差 ${(p.score - v).toFixed(2)} 分。`
  const missing =
    p.fee == null
      ? p.onLoan
        ? '正在租借，缺少已核实的买断条件。'
        : p.status === '疑似自由身'
          ? '未识别合同和球队，尚不能确认免签。'
          : '没有可靠报价，零身价和占位值不自动作为转会费。'
      : ''
  const help =
    p.plan?.fee != null
      ? '采用手动输入的转会费。'
      : p.source === '身价估算'
        ? '未确认挂牌参考价，暂以存档身价估算。'
        : p.source === '解约金'
          ? '采用普通解约金作预算，签约前需确认条款适用。'
          : p.source === '挂牌参考'
            ? '采用挂牌期间的卖方金额记录，尚未核实为实时要价。'
            : missing
  return `<section class="recruit">
    <div class="dealStats">
      <div title="${tooltips.transferIndex + benchmark(p.feeBenchmark)}">转会性价比<b>${asIndex(p.transferIndex)}</b>转会费 ${money(p.fee)}</div>
      <div title="${tooltips.costIndex + benchmark(p.costBenchmark)}">综合性价比<b>${asIndex(p.costIndex)}</b>三年成本 ${money(p.cost)}</div>
    </div>
    <p class="explain">${help} 两项性价比均为原档可估算样本中的分差百分位，越高越好。</p>
    <div class="statHead">转会与合同</div>
    ${fact('转会状态', statusText(p))}${fact('合同俱乐部', p.owner || '未关联')}
    ${p.onLoan ? fact('租借俱乐部', p.loanClub || '未关联') + fact('租借到期', p.loanExpiry) : ''}
    ${fact('合同到期', p.expiry ? p.expiry + '　' + (p.daysLeft >= 0 ? '剩余约 ' + p.daysLeft + ' 天' : '日期已过') : '未读取有效日期')}
    ${p.listed ? fact('挂牌日期', p.listedSince) : ''}
    ${fact('挂牌参考价', p.asking != null ? exact(p.asking) + '　记录于 ' + p.offerDate : p.listed ? '挂牌中，金额未确认' : '—')}
    ${p.storedAsk != null ? fact('独立金额', exact(p.storedAsk) + '　可能为历史设置，不计入估算') : ''}
    ${fact('普通解约金', p.release == null ? '未识别' : exact(p.release))}
    ${p.conditional ? fact('其他条款金额', exact(p.conditional) + '　条件待核，不计入估算') : ''}
    <div class="statHead">三年引援预算</div>
    ${fact('预计转会费', p.fee == null ? '待确认' : moneyFull(p.fee) + '　' + p.source)}
    ${fact('工资支出', p.salary == null ? '周薪未知' : exact(p.weekly) + ' × 156 周 = ' + exact(p.salary))}
    ${fact('签字费 / 经纪费', [p.plan?.signing, p.plan?.agent].map((n) => (n == null ? '未计' : exact(n))).join(' / '))}
    ${fact('三年成本', moneyFull(p.cost))}
    <p class="explain">工资默认按现有合同周薪估算。奖金、税费及未填的附加费用不计入。合同日期按存档周日期计算。</p>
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
