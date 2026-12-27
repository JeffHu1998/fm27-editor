'use strict'
const fs = require('node:fs')
const path = require('node:path')

// FM's preference is a display option, not a currency UID or a table index.
// Only expose trusted labels and symbols to the renderer, never save strings.
const options = new Map([
  [0, [86, '英镑', '£']],
  [1, [4, '阿根廷比索', 'ARS']],
  [2, [5, '澳元', 'A$']],
  [4, [13, '巴西雷亚尔', 'R$']],
  [6, [23, '丹麦克朗', 'DKK']],
  [7, [28, '欧元', '€']],
  [15, [45, '日元', '¥']],
  [16, [58, '挪威克朗', 'NOK']],
  [17, [63, '波兰兹罗提', 'zł']],
  [19, [67, '俄罗斯卢布', '₽']],
  [21, [77, '瑞典克朗', 'SEK']],
  [22, [78, '瑞士法郎', 'CHF']],
  [23, [84, '土耳其里拉', '₺']],
  [24, [87, '美元', '$']],
  [25, [73, '韩元', '₩']],
  [27, [95, '白俄罗斯卢布', 'BYR']],
  [28, [16, '智利比索', 'CLP']],
  [29, [18, '哥伦比亚比索', 'COP']],
  [30, [61, '秘鲁索尔', 'S/']],
  [31, [94, '乌拉圭比索', 'UYU']],
  [33, [17, '人民币', '￥']],
  [34, [22, '捷克克朗', 'Kč']],
  [35, [34, '港元', 'HK$']],
  [36, [35, '匈牙利福林', 'Ft']],
  [37, [38, '印尼盾', 'Rp']],
  [38, [37, '印度卢比', '₹']],
  [39, [36, '冰岛克朗', 'ISK']],
  [40, [42, '以色列新谢克尔', '₪']],
  [41, [51, '马来西亚林吉特', 'RM']],
  [42, [54, '墨西哥比索', 'MX$']],
  [43, [66, '罗马尼亚列伊', 'RON']],
  [44, [72, '南非兰特', 'R']],
  [45, [69, '新加坡元', 'S$']],
  [48, [80, '泰铢', '฿']],
  [49, [91, '塞尔维亚第纳尔', 'RSD']],
  [50, [2, '阿尔巴尼亚列克', 'Lek']],
  [51, [92, '波黑可兑换马克', 'KM']],
  [52, [93, '马其顿第纳尔', 'MKD']],
  [53, [71006962, '乌克兰格里夫纳', '₴']],
  [54, [57, '新西兰元', 'NZ$']],
  [55, [62, '菲律宾比索', '₱']],
  [56, [15, '加元', 'C$']],
  [57, [23159137, '新台币', 'NT$']],
  [58, [68, '沙特里亚尔', 'SAR']],
  [59, [85, '阿联酋迪拉姆', 'AED']],
  [60, [19, '哥斯达黎加科朗', '₡']],
  [61, [59039540, '哈萨克斯坦坚戈', '₸']],
  [62, [48, '科威特第纳尔', 'KD']],
  [63, [65, '卡塔尔里亚尔', 'QAR']],
  [64, [89, '越南盾', '₫']],
  [65, [26, '埃及镑', 'EGP']],
])

function preference(local = process.env.LOCALAPPDATA) {
  if (!local) return
  const root = path.join(local, 'Sports Interactive', 'Football Manager 27', 'Preferences')
  try {
    const versions = fs.readdirSync(root).filter(name => /^version \d+$/i.test(name))
    versions.sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)))
    for (const version of versions) {
      const file = path.join(root, version, 'selected_currency.xml')
      if (!fs.existsSync(file)) continue
      if (fs.statSync(file).size > 4096) return
      const xml = fs.readFileSync(file, 'utf8')
      const value = xml.match(/<(?:integer|unsigned)\s+id="value"\s+value="(\d+)"\s*\/>/)
      return value ? Number(value[1]) : undefined
    }
  } catch { /* An inaccessible preference must not prevent opening a save. */ }
}

// Table 41 contains four length-prefixed strings, the current units per
// pound, a series of historical rates and a trailing index + repeated UID.
const anchor = Buffer.from('\x0c\0\0\0Albanian Lek')
function exchangeRate(bytes, uid) {
  const start = bytes.indexOf(anchor)
  if (start < 6) return
  const count = bytes.readUInt32LE(start - 6)
  if (count < 1 || count > 1024) return
  let pos = start
  for (let index = 0; index < count; index++) {
    for (let i = 0; i < 4; i++) {
      if (pos + 4 > bytes.length) return
      const size = bytes.readUInt32LE(pos)
      if (size > 256) return
      pos += 4 + size
    }
    if (pos + 8 > bytes.length) return
    const rate = bytes.readFloatLE(pos)
    const years = bytes.readUInt32LE(pos + 4)
    if (years > 512) return
    pos += 8 + years * 7
    if (pos + 13 > bytes.length || bytes.readUInt32LE(pos) !== index) return
    const id = bytes.readUInt32LE(pos + 4)
    if (bytes.readUInt32LE(pos + 8) !== id || bytes[pos + 12] !== 0) return
    if (id === uid) return rate > 0 && rate <= 1e6 ? rate : undefined
    pos += 13
  }
}

function currency(bytes, selected = preference()) {
  const [uid, name, symbol] = options.get(selected) || []
  const rate = uid === 86 ? 1 : uid && exchangeRate(bytes, uid)
  return rate ? { name, symbol, rate } : { name: '英镑', symbol: '£', rate: 1, fallback: true }
}

module.exports = { preference, exchangeRate, currency }
