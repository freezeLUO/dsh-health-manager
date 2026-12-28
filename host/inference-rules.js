/**
 * Deterministic red-flag screening over recent health memory and records.
 *
 * These rules are intentionally conservative and never diagnose. They surface
 * a small set of actionable "seek care now" signals before any model runs. A
 * clinician should review the wording and thresholds before a public release.
 */
import { isDateText, localDate, localTimestamp } from './store.js'

const DEFAULT_RECENT_DAYS = 14
const NEGATION = /(没有出现过|没有出现|没有发生过|没有发生|没有发现有|没有发现|没有感到|没有觉得|没有伴有|没有伴随|没有明显|没有伴|没有|没出现过|没出现|没发生过|没发生|没发现有|没发现|没感到|没伴有|没伴随|没伴|没怎么|没|无伴有|无伴随|无出现|无伴|无|否认|未见|未出现过|未出现|未发生过|未发生|未发现有|未发现|未感到|未伴有|未伴随|未伴|未感|未诉|不是|并未|不太|并不|不再|不伴有|不伴随|不伴|不觉得|不感觉|不|未)/
const NEGATION_STRIP = /不舒服|不适|不慎|不缓解|未缓解|无缓解|无好转|未见缓解|未能缓解|无改善|没有缓解|未见好转|未控制|无痛性|不间断|不停|不明显|不清楚|未来|不仅|不同|不断/g
const CONTRAST = /(但是|但|不过|可是|现在|今天|最近|这几天|又|后来|仍然|还是|再次|反复)/
const PAST_ONLY = /(去年|前年|以前|曾经|小时候|多年前|过去)/
const RESOLVED = /(缓解|好了|已好|消失|停了|已退|退烧|没事了|恢复了)/
const NEGATED_RESOLVED = /(?:不|未|没|无|难以|难|尚|仍未|未见|未能|没有)(?:明显|完全|得到|见|能)?(?:缓解|好转|消退|消失|减轻|停止)/
const CONDITIONAL = /(如果|若出现|如若|如出现|如发生|一旦|假如|万一|警惕|当.{0,8}出现)/
const ADVICE = /(请|及时|立即|尽快|建议|拨打|就医|就诊|急诊|120)/

/** Ignore symptom words that only appear in a conditional "if X seek care" sentence. */
function isConditionalAdvice(text, index, term) {
  let start = index
  while (start > 0 && !/[。；;！？!\n]/.test(text[start - 1])) start -= 1
  let end = index + term.length
  while (end < text.length && !/[。；;！？!\n]/.test(text[end])) end += 1
  const sentence = text.slice(start, end)
  return CONDITIONAL.test(sentence) && ADVICE.test(sentence)
}

/** Whether one keyword occurs without an obvious negation / past-only marker. */
function mentionsTerm(text, term) {
  if (typeof text !== 'string' || term.length === 0) return false
  let index = text.indexOf(term)
  while (index !== -1) {
    if (!isConditionalAdvice(text, index, term)) {
      let clauseStart = index
      while (clauseStart > 0 && !/[，。；,;！？!?\n]/.test(text[clauseStart - 1])) clauseStart -= 1
      const before = text.slice(clauseStart, index)
      const after = text.slice(index + term.length, index + term.length + 25)
      let cleaned = before.replace(/(?:无|没有|无明显|无明确|没有明显|没有明确)(?:明显|明确)?诱因(?:下|后)?/g, '').replace(NEGATION_STRIP, '')
      // A negation applies across a parallel list ("无发热、咳嗽、胸痛")
      // until a contrast/affirmation word appears ("无胸痛但胸闷").
      let negated = false
      const negationPattern = new RegExp(NEGATION.source, 'g')
      let lastNegation = null
      for (let match = negationPattern.exec(cleaned); match !== null; match = negationPattern.exec(cleaned)) {
        lastNegation = { index: match.index, text: match[0] }
      }
      if (lastNegation !== null) {
        const tail = cleaned.slice(lastNegation.index + lastNegation.text.length)
        const breakers = /(但是|但|不过|可是|却|然而|只是|就是|有点|轻度|轻微|少量|偶有|时有|有|伴|伴有|出现|发现|感觉|觉得|主诉|自诉|仍|还是|而且|并|同时)/
        if (/^(?:不伴|不伴有|无伴)/.test(lastNegation.text)) {
          // "不伴胸痛的呼吸困难": the companion negation targets chest pain,
          // not the breathing difficulty that follows it.
          negated = /^(?:明显|任何|其他|其它)?$/.test(tail.trim())
        } else {
          negated = tail.length <= 28 && !breakers.test(tail)
        }
      }
      const previousClause = text.slice(Math.max(0, clauseStart - 14), clauseStart).replace(/[，。；,;！？!?\s]/g, '')
      const barePast = before.trim().length === 0 && /^(去年|前年|以前|曾经|小时候|多年前|过去)(时候)?$/.test(previousClause)
      const pastMarker = barePast || PAST_ONLY.test(before)
      const pastOnly = pastMarker && !CONTRAST.test(before + after)
      const resolved = RESOLVED.test(after) && !NEGATED_RESOLVED.test(after) && !/(又|再次|反复|还是)/.test(after)
      // A recent symptom that has eased still deserves a prompt to get it
      // assessed; only a clearly past episode ("去年胸痛，今天已好") is muted.
      const resolvedPast = resolved && (pastMarker || PAST_ONLY.test(after))
      if (!negated && !pastOnly && !resolvedPast) return true
    }
    index = text.indexOf(term, index + term.length)
  }
  return false
}

function mentionsAny(text, terms) {
  return terms.some((term) => mentionsTerm(text, term))
}

/**
 * Whether a term is actively present in its own clause, ignoring mentions that
 * are negated or already resolved (used for fever wording such as "发热已退").
 */
function mentionsActiveTerm(text, term) {
  if (typeof text !== 'string' || term.length === 0) return false
  for (const clause of text.split(/[，。；,;！？!?\n]/)) {
    let masked = clause
    let index = masked.indexOf(term)
    while (index !== -1) {
      const after = clause.slice(index + term.length)
      const resolved = RESOLVED.test(after) && !NEGATED_RESOLVED.test(after) && !/(又|再次|反复|还是)/.test(after)
      if (!resolved && mentionsTerm(masked.slice(0, index + term.length), term)) return true
      masked = `${masked.slice(0, index)}${'□'.repeat(term.length)}${masked.slice(index + term.length)}`
      index = masked.indexOf(term, index + term.length)
    }
  }
  return false
}

/** Pattern matches must also ignore negated/conditional advice phrases. */
function patternAllowed(text, match) {
  if (match === null || match === undefined) return false
  // Reuse the same negation / past / resolved / conditional-advice logic as
  // keywords instead of maintaining a second, weaker matcher here.
  return mentionsTerm(text, match[0])
}

function dateOf(item) {
  if (isDateText(item?.date)) return item.date
  const fromCreated = String(item?.createdAt || '').slice(0, 10)
  return isDateText(fromCreated) ? fromCreated : ''
}

function categoryLabel(category) {
  return ({ symptom: '症状/不适', medication: '用药', clinician: '医生/就诊', test: '检查/指标', wearable: '手环/设备', lifestyle: '生活/习惯', mood: '情绪/睡眠', other: '其他' })[category] || '健康记录'
}

function recordLabel(record) {
  if (record?.summary) return String(record.summary).slice(0, 60)
  return record?.kind === 'daily' ? '日常记录' : '体检记录'
}

function recordText(record) {
  const indicators = (Array.isArray(record?.indicators) ? record.indicators : [])
    .map((item) => `${item.name || item.key || '指标'} ${item.value ?? ''}${item.unit ? ` ${item.unit}` : ''}`)
    .join('；')
  return [record?.summary, record?.notes, indicators].filter((part) => typeof part === 'string' && part.length > 0).join('；')
}

/** Build the recent evidence items used by both red-flag rules and prompt context. */
function recentItems(events, records, options) {
  const now = options.now instanceof Date ? options.now : (options.now ? new Date(options.now) : new Date())
  const recentDays = Number.isFinite(options.recentDays) ? Math.max(1, options.recentDays) : DEFAULT_RECENT_DAYS
  const cutoff = localDate(new Date(now.getTime() - recentDays * 86400000))
  const items = []
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || event.status === 'deleted') continue
    const date = dateOf(event)
    if (date && date < cutoff) continue
    // Use the original narrative only. Extracted entities/tags drop negation
    // context ("没有胸痛、胸闷" would otherwise yield bare "胸痛" entities and
    // trigger a false emergency alert). Numeric measurements are still read
    // from the structured array below.
    const originalText = String(event.text || event.title || '')
    items.push({
      id: event.id,
      kind: 'memory',
      date: date || localDate(now),
      label: event.title || categoryLabel(event.category),
      text: originalText,
      rawText: originalText,
      measurements: Array.isArray(event.measurements) ? event.measurements : [],
      source: event,
    })
  }
  for (const record of Array.isArray(records) ? records : []) {
    if (!record) continue
    const date = dateOf(record)
    if (date && date < cutoff) continue
    const text = `体检记录 日常记录 ${record.kind === 'daily' ? '日常' : '体检'} ${record.date || ''} ${recordText(record)}`
    items.push({
      id: record.id,
      kind: 'record',
      date: date || localDate(now),
      label: recordLabel(record),
      text,
      rawText: recordText(record),
      measurements: Array.isArray(record.indicators) ? record.indicators : [],
      source: record,
    })
  }
  return items
}

function evidenceOf(item, quote) {
  const text = (quote || item.rawText || item.text || '').replace(/\s+/g, ' ').trim()
  return {
    id: item.id,
    quote: text.slice(0, 180),
    date: item.date,
    label: item.label,
    kind: item.kind,
  }
}

/** Quote a short excerpt around the first matching term if possible. */
function quoteFor(item, term) {
  const source = item.rawText || item.text || ''
  const index = term ? source.indexOf(term) : -1
  if (index >= 0) return source.slice(Math.max(0, index - 24), index + term.length + 48).trim()
  return source.slice(0, 160)
}

/** Normalize a structured or textual measurement name to the metrics rules care about. */
function metricKind(measurement) {
  const text = `${measurement?.metric || ''} ${measurement?.key || ''} ${measurement?.label || ''} ${measurement?.name || ''}`.toLowerCase()
  if (text.includes('sbp') || text.includes('收缩压') || text.includes('高压') || text.includes('systolic')) return 'sbp'
  if (text.includes('dbp') || text.includes('舒张压') || text.includes('低压') || text.includes('diastolic')) return 'dbp'
  if (text.includes('spo2') || text.includes('血氧') || text.includes('氧饱和') || text.includes('oxygen')) return 'spo2'
  if (text.includes('heart_rate') || text.includes('heart rate') || text.includes('心率') || text.includes('脉搏') || text.includes('心跳') || text.includes('静息心率') || /(^|[^a-z])hr([^a-z]|$)/.test(text)) return 'heart_rate'
  if (text.includes('temperature') || text.includes('体温')) return 'temperature_c'
  return ''
}

/** Collect numeric observations from structured measurements plus obvious text patterns. */
function metricsOf(item) {
  const values = []
  for (const measurement of item.measurements || []) {
    const kind = metricKind(measurement)
    const value = Number(measurement.value)
    if (kind && Number.isFinite(value)) values.push({ kind, value, label: measurement.label || measurement.name || measurement.metric || kind })
  }
  const text = `${item.rawText || ''}\n${item.text || ''}`
  const addFromText = (kind, value, term) => {
    const number = Number(value)
    if (kind && Number.isFinite(number) && !values.some((entry) => entry.kind === kind && entry.value === number)) {
      values.push({ kind, value: number, label: kind, quote: quoteFor(item, term) })
    }
  }
  for (const match of text.matchAll(/(?:血压|收缩压|舒张压)[^0-9]{0,8}(\d{2,3})\s*[\/／]\s*(\d{2,3})/g)) {
    addFromText('sbp', match[1], match[0])
    addFromText('dbp', match[2], match[0])
  }
  for (const match of text.matchAll(/收缩压[^0-9]{0,6}(\d{2,3})/g)) addFromText('sbp', match[1], match[0])
  for (const match of text.matchAll(/舒张压[^0-9]{0,6}(\d{2,3})/g)) addFromText('dbp', match[1], match[0])
  for (const match of text.matchAll(/高压[^0-9]{0,6}(\d{2,3})/g)) addFromText('sbp', match[1], match[0])
  for (const match of text.matchAll(/低压[^0-9]{0,6}(\d{2,3})/g)) addFromText('dbp', match[1], match[0])
  for (const match of text.matchAll(/(?:血压)[^0-9]{0,6}(\d{2,3})(?!\s*[\/／])/g)) addFromText('sbp', match[1], match[0])
  for (const match of text.matchAll(/(?:体温|高烧|发烧|发热|烧到)[^0-9]{0,6}(\d{2}(?:\.\d+)?)/g)) addFromText('temperature_c', match[1], match[0])
  for (const match of text.matchAll(/(?:血氧|SpO2|氧饱和度)[^0-9]{0,6}(\d{2,3})\s*%?/gi)) addFromText('spo2', match[1], match[0])
  for (const match of text.matchAll(/(?:心率|脉搏|心跳|静息心率)[^0-9]{0,6}(\d{2,3})/g)) addFromText('heart_rate', match[1], match[0])
  return values
}

const TEXT_RULES = [
  {
    ruleId: 'chest-pain',
    title: '胸痛需要立即确认是否紧急',
    keywords: ['胸痛', '胸口痛', '胸口疼', '胸部疼痛', '胸骨后疼痛', '压榨样', '心绞痛', '心口痛', '心口疼', '胸口压榨感', '压榨感'],
    patterns: [/心口(?:痛|疼)/, /胸口.{0,2}(?:压榨|闷痛|绞痛)/, /胸骨后.{0,4}(?:压榨|疼痛|闷痛)/, /胸部(?:疼|痛)/, /压榨感/],
    baseSeverity: 'emergency',
    detail: '记录里提到胸痛、胸口痛或胸骨后疼痛；胸痛可能与心脏、肺部或消化道等急症有关，不能仅凭记录判断。',
    action: '如果正在发生胸痛，尤其是伴出汗、气短、恶心或放射到手臂/下颌，请立即拨打 120 或前往最近急诊，不要独自驾车。即使已经缓解，也建议尽快由医生评估。',
  },
  {
    ruleId: 'chest-tightness',
    title: '胸闷需要尽快确认',
    keywords: ['胸闷'],
    companions: ['出汗', '冷汗', '放射', '左臂', '左肩', '下颌', '气短', '呼吸困难', '喘不上气', '持续', '不缓解', '剧烈', '压榨', '恶心', '头晕', '心慌', '心悸'],
    baseSeverity: 'urgent',
    detail: '记录里提到胸闷，可能伴随出汗、放射痛、气短等危险表现。',
    action: '如果胸闷正在发生，尤其是伴出汗、气短、恶心、头晕或放射到手臂/下颌，请立即拨打 120 或前往最近急诊，不要独自驾车。即使已经缓解，也建议尽快由医生评估。',
  },
  {
    ruleId: 'stroke-signs',
    title: '卒中（中风）征象，请立即就医',
    keywords: ['口角歪斜', '口角歪', '口眼歪斜', '嘴歪', '言语不清', '言语含糊', '说话不清', '说话含糊', '口齿不清', '大舌头', '一侧无力', '单侧无力', '一侧麻木', '单侧麻木', '肢体无力', '手脚无力', '偏瘫', '面瘫', '面部麻木', '半边身子', '半边无力', '突发视力丧失', '突然看不清', '突发看不清'],
    patterns: [/(?:一侧|单侧|左侧|右侧|左边|右边|半边).{0,4}(?:肢体|手脚|手臂|胳膊|腿|身体).{0,4}(?:无力|没劲|没力气|麻木|使不上劲|抬不起来)/],
    baseSeverity: 'emergency',
    detail: '记录里出现口角歪斜、言语不清、一侧无力/麻木或突发视力丧失等卒中征象。',
    action: '请立即拨打 120 或前往有卒中救治能力的急诊，记下症状开始时间，不要独自驾车，也不要喂水、喂药或等待观察。',
  },
  {
    ruleId: 'breathing-difficulty',
    title: '呼吸困难 / 窒息风险',
    keywords: ['呼吸困难', '喘不上气', '喘不上来气', '喘不过气', '上不来气', '窒息', '喉头水肿', '呼吸急促', '气促', '喘气困难', '憋气', '憋得慌', '呼吸费力'],
    patterns: [/喘不上(?:来)?气/, /上不来气/, /呼吸.{0,2}(?:费力|困难)/, /喘气困难/, /憋得慌/],
    baseSeverity: 'emergency',
    detail: '记录里出现呼吸困难、窒息感、喉头水肿或明显呼吸费力。',
    action: '请立即拨打 120 或前往最近急诊；如伴嘴唇发紫、无法完整说话或意识改变，请立即呼叫急救并让身边人陪同。',
  },
  {
    ruleId: 'anaphylaxis',
    title: '严重过敏反应风险',
    keywords: ['严重过敏', '过敏性休克', '喉头水肿', '喉咙肿', '喉头肿', '嘴唇肿', '舌头发肿', '全身荨麻疹', '血压骤降'],
    baseSeverity: 'emergency',
    detail: '记录里提到严重过敏、过敏性休克、喉头水肿、嘴唇/舌头肿胀或全身荨麻疹等表现。',
    action: '如现在出现喉咙发紧、喘息、嘴唇/舌头肿胀、头晕或意识不清，请立即拨打 120 或前往急诊；有医生开具的肾上腺素笔时请按医嘱使用并呼叫急救。',
  },
  {
    ruleId: 'consciousness',
    title: '意识改变 / 晕厥 / 抽搐',
    keywords: ['意识不清', '意识模糊', '意识丧失', '神志模糊', '神志不清', '昏迷', '晕厥', '晕倒', '抽搐', '惊厥', '叫不醒', '叫不应', '呼之不应', '醒不来', '失去意识'],
    baseSeverity: 'emergency',
    detail: '记录里出现意识改变、晕厥、抽搐或叫不醒的情况。',
    action: '请立即拨打 120 或前往急诊。若正在抽搐，请移开周围危险物、不要强行按住或往口中塞东西，并让身边的人陪同。',
  },
  {
    ruleId: 'self-harm',
    title: '自伤 / 轻生念头需要立即支持',
    keywords: ['自杀', '不想活', '轻生', '自伤', '结束生命', '活不下去', '伤害自己', '不想存在', '想死'],
    baseSeverity: 'emergency',
    detail: '记录里出现自伤、轻生或不想活的念头。',
    action: '请立即联系身边可信任的人陪伴，不要独处；如有立即危险请拨打 120 或 110。中国大陆可拨打心理援助热线 12356 或当地危机干预热线，尽快联系专业心理/精神科医生。',
  },
  {
    ruleId: 'heavy-bleeding',
    title: '出血 / 黑便风险',
    keywords: ['大量出血', '呕血', '吐血', '咯血', '咳血', '产后出血', '大出血', '便血', '黑便', '柏油样便'],
    patterns: [/(?:流|出)了?(?:很|较)?多血/, /(?:流血|出血)(?:不止|不停|量大)/, /血流不止/],
    baseSeverity: 'urgent',
    emergencyKeywords: ['大量出血', '呕血', '吐血', '咯血', '咳血', '产后出血', '大出血', '流了很多血', '流了较多血', '流血不止', '出血不止', '血流不止'],
    companions: ['头晕', '心慌', '乏力', '面色苍白', '冷汗', '晕厥', '晕倒', '意识不清'],
    detail: '记录里出现呕血、咯血、大量出血、产后出血，或便血/黑便等可能提示消化道出血的表现。',
    action: '如有大量出血、呕血、咯血或头晕心慌，请立即拨打 120 或前往急诊；黑便/便血请尽快就医，不要自行服用止痛药或止血药。',
  },
  {
    ruleId: 'severe-abdominal-pain',
    title: '剧烈腹痛需要尽快就医',
    keywords: ['剧烈腹痛', '肚子剧痛', '腹部剧痛', '腹痛难忍', '肚子疼得厉害', '腹部刀割样', '肚子痛得厉害'],
    baseSeverity: 'urgent',
    detail: '记录里出现剧烈腹痛或肚子剧痛。',
    action: '请尽快就医；如疼痛持续加重、伴呕吐/发热/黑便/晕眩，或位于右下腹/上腹并向背部放射，请立即前往急诊，不要自行吃止痛药掩盖症状。',
  },
  {
    ruleId: 'medication-allergy',
    title: '服药后疑似过敏/不良反应',
    keywords: ['药疹', '药物过敏', '服药后过敏', '吃药后过敏', '打针后过敏', '输液后过敏', '过敏反应'],
    patterns: [/服药后.{0,16}(?:皮疹|疹子|瘙痒|发痒|红肿|肿|呼吸困难|心慌)/, /吃药后.{0,16}(?:皮疹|疹子|瘙痒|发痒|红肿|肿|呼吸困难|心慌)/, /(?:吃药|服药|输液|打针).{0,20}(?:皮疹|全身痒|嘴唇肿|呼吸困难)/],
    baseSeverity: 'urgent',
    detail: '记录里提到服药/打针/输液后出现皮疹、瘙痒、肿胀或呼吸不适。',
    action: '请先停止再次服用可疑药物并联系医生/药师；如出现呼吸困难、喉咙发紧、嘴唇/舌头肿胀、头晕或全身大片皮疹，请立即拨打 120 或前往急诊。',
  },
]

const MEASUREMENT_RULES = [
  {
    ruleId: 'blood-pressure-crisis',
    title: '血压读数明显偏高',
    match: (metrics) => {
      const sbp = metrics.find((item) => item.kind === 'sbp')
      const dbp = metrics.find((item) => item.kind === 'dbp')
      return { hit: (sbp && sbp.value >= 180) || (dbp && dbp.value >= 120), quote: metrics.filter((item) => item.kind === 'sbp' || item.kind === 'dbp').map((item) => `${item.kind === 'sbp' ? '收缩压' : '舒张压'} ${item.value}`).join('，') }
    },
    severity: 'urgent',
    detail: (quote) => `记录到的血压达到或超过 180/120 mmHg 的危急范围（${quote}）。`,
    action: '请安静休息 5 分钟后复测血压；若仍很高，或伴胸痛、剧烈头痛、视物模糊、言语不清、肢体无力、呼吸困难，请立即拨打 120 或前往急诊。不要自行加药或自行调整降压药。',
  },
  {
    ruleId: 'low-oxygen',
    title: '血氧饱和度偏低',
    match: (metrics) => {
      const spo2 = metrics.find((item) => item.kind === 'spo2')
      if (!spo2) return { hit: false }
      return { hit: spo2.value <= 93, severity: spo2.value <= 90 ? 'emergency' : 'urgent', quote: `血氧饱和度 ${spo2.value}%` }
    },
    severity: 'urgent',
    detail: (quote) => `记录到的血氧饱和度为 ${quote}，低于安全观察范围。`,
    action: '请立即安静休息、保持坐位并复测；如血氧 ≤90%、伴呼吸困难、胸痛、意识模糊或嘴唇发紫，请立即拨打 120 或前往急诊。手指冰冷、涂指甲油或佩戴过松可能影响读数。',
  },
  {
    ruleId: 'heart-rate-abnormal',
    title: '心率明显异常',
    match: (metrics) => {
      const heart = metrics.find((item) => item.kind === 'heart_rate')
      if (!heart) return { hit: false }
      return { hit: heart.value > 130 || heart.value < 45, quote: `心率 ${heart.value} 次/分` }
    },
    severity: 'urgent',
    detail: (quote) => `记录到的心率超出常见静息范围（${quote}）。`,
    action: '请安静休息 5 分钟后复测。如果持续 >130 或 <45 次/分，或伴胸痛、晕厥、气短、心慌明显，请尽快就医；出现意识不清或胸痛请立即拨打 120。',
  },
  {
    ruleId: 'high-fever',
    title: '高热需要关注',
    match: (metrics, item) => {
      const temperature = metrics.find((item) => item.kind === 'temperature_c')
      const text = item.rawText || item.text || ''
      const stiff = ['颈项强直', '颈强直', '颈部僵硬', '脖子硬', '脖子发硬', '脑膜刺激征'].some((term) => mentionsTerm(text, term))
      const dangerous = stiff || ['皮疹', '出血点', '呼吸困难', '意识改变', '意识不清', '抽搐', '剧烈头痛', '频繁呕吐', '脱水'].some((term) => mentionsTerm(text, term))
      if (temperature && temperature.value >= 39.5) return { hit: true, severity: dangerous ? 'emergency' : 'urgent', quote: `体温 ${temperature.value}℃` }
      if (temperature && temperature.value >= 38.5 && dangerous) return { hit: true, severity: 'emergency', quote: `体温 ${temperature.value}℃` }
      if (['高热', '高烧', '超高热'].some((term) => mentionsActiveTerm(text, term))) return { hit: true, severity: dangerous ? 'emergency' : 'urgent', quote: quoteFor(item, '高热') || quoteFor(item, '高烧') }
      const febrile = ['发烧', '发热', '低烧', '高烧'].some((term) => mentionsActiveTerm(text, term)) || Boolean(temperature && temperature.value >= 38)
      if (dangerous && febrile) return { hit: true, severity: 'emergency', quote: quoteFor(item, '发烧') || quoteFor(item, '发热') || quoteFor(item, '体温') }
      return { hit: false }
    },
    severity: 'urgent',
    detail: (quote) => `记录到高热（${quote}）。`,
    action: '请补充测量体温、观察精神状态并多饮水；如体温 ≥39.5℃ 持续不退、超过 3 天，或伴意识改变、呼吸困难、抽搐、皮疹、颈项强直，请尽快/立即就医。儿童、老人和孕妇请更早就医评估。',
  },
]

/**
 * Evaluate deterministic red-flag rules over recent memory and health records.
 * @param {object} person
 * @param {object[]} events
 * @param {object[]} records
 * @param {{now?: Date|string, recentDays?: number}} [options]
 * @returns {{alerts: object[]}}
 */
export function evaluateRules(person, events, records, options = {}) {
  const now = options.now instanceof Date ? options.now : (options.now ? new Date(options.now) : new Date())
  const items = recentItems(events, records, options)
  const alerts = []

  for (const rule of TEXT_RULES) {
    let severity = rule.baseSeverity
    const evidence = []
    for (const item of items) {
      let matchedTerm = ''
      for (const term of rule.keywords || []) {
        if (mentionsTerm(item.text, term)) { matchedTerm = term; break }
      }
      if (!matchedTerm && Array.isArray(rule.patterns)) {
        for (const pattern of rule.patterns) {
          const match = pattern.exec(item.text)
          if (match && patternAllowed(item.text, match)) { matchedTerm = match[0]; break }
        }
      }
      if (!matchedTerm) continue
      if (rule.emergencyKeywords && rule.emergencyKeywords.some((term) => mentionsTerm(item.text, term))) severity = 'emergency'
      if (rule.companions && rule.companions.some((term) => mentionsTerm(item.text, term))) severity = 'emergency'
      evidence.push(evidenceOf(item, quoteFor(item, matchedTerm)))
    }
    if (evidence.length > 0) {
      alerts.push({
        id: `al_${rule.ruleId}`,
        ruleId: rule.ruleId,
        severity,
        title: rule.title,
        detail: rule.detail,
        action: rule.action,
        evidence: evidence.slice(0, 4),
        createdAt: localTimestamp(now),
      })
    }
  }

  for (const rule of MEASUREMENT_RULES) {
    let severity = rule.severity
    let quote = ''
    const evidence = []
    for (const item of items) {
      const metrics = metricsOf(item)
      const result = rule.match(metrics, item)
      if (!result || result.hit !== true) continue
      if (result.severity) severity = result.severity
      if (!quote && result.quote) quote = result.quote
      evidence.push(evidenceOf(item, result.quote || quoteFor(item, '')))
    }
    if (evidence.length > 0) {
      alerts.push({
        id: `al_${rule.ruleId}`,
        ruleId: rule.ruleId,
        severity,
        title: rule.title,
        detail: typeof rule.detail === 'function' ? rule.detail(quote) : rule.detail,
        action: rule.action,
        evidence: evidence.slice(0, 4),
        createdAt: localTimestamp(now),
      })
    }
  }

  const order = { emergency: 0, urgent: 1 }
  alerts.sort((left, right) => (order[left.severity] ?? 2) - (order[right.severity] ?? 2))
  return { alerts }
}

export { DEFAULT_RECENT_DAYS, NEGATION, PAST_ONLY, RESOLVED, mentionsTerm }
