/**
 * Longitudinal fact profile for hidden-health-clue inference.
 *
 * Everything here is derived from the live memory events and health records;
 * nothing is persisted, so this module can be changed without migrating data.
 * The profile is intentionally compact: repeated symptom groups with counts
 * and spans, objective indicators, and known conditions. It gives the model
 * a cross-time view without having to stuff every raw record into one prompt.
 */
import { ageFrom } from './store.js'

const CATEGORY_LABELS = {
  symptom: '症状/不适',
  medication: '用药',
  clinician: '医生/就诊',
  test: '检查/指标',
  wearable: '手环/设备',
  lifestyle: '生活/习惯',
  mood: '情绪/睡眠',
  other: '其他',
}

const NEGATION_BEFORE = /(无|没有|否认|不伴|未|未见|没|不|并非)[^，。；,;！？!?]{0,6}$/
const PAST_ONLY = /(去年|前年|以前|曾经|小时候|多年前|过去|当时)/

/** Plain compact text for prompt display. */
function clean(value, max = 500) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function quoteText(value, max = 6000) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function indicatorText(record) {
  return (Array.isArray(record?.indicators) ? record.indicators : [])
    .map((item) => `${item.name || item.key || '指标'} ${item.value ?? ''}${item.unit ? ` ${item.unit}` : ''}${item.status && item.status !== 'normal' ? `（${item.status}）` : ''}`)
    .join('；')
}

function recordCoreText(record) {
  return [record?.summary, record?.notes, indicatorText(record)].filter((part) => typeof part === 'string' && part.length > 0).join('；')
}

/**
 * Build one searchable, citable document per memory event / health record.
 * @returns {object[]}
 */
export function buildDocuments(events, records) {
  const docs = []
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== 'object' || typeof event.id !== 'string') continue
    const measurements = (Array.isArray(event.measurements) ? event.measurements : [])
      .map((item) => `${item.label || item.metric || ''} ${item.value ?? ''}${item.unit ? ` ${item.unit}` : ''}`)
      .join('，')
    const title = clean(event.title || '', 80)
    const body = clean(event.text || '', 1200)
    const tags = (Array.isArray(event.tags) ? event.tags : []).join(' ')
    const entities = (Array.isArray(event.entities) ? event.entities : []).map((item) => item?.name ?? '').join(' ')
    const quoteSource = quoteText(`${event.title || ''} ${event.text || ''} ${measurements}`, 6000)
    docs.push({
      id: event.id,
      kind: 'memory',
      date: String(event.date ?? ''),
      label: `${CATEGORY_LABELS[event.category] || '记录'} · ${clean(event.title || event.text || '', 40)}`,
      title,
      text: body || title,
      quoteSource,
      searchText: `${title} ${body} ${tags} ${entities} ${measurements}`,
    })
  }
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || typeof record !== 'object' || typeof record.id !== 'string') continue
    const core = recordCoreText(record)
    const rawText = typeof record.rawText === 'string' ? clean(record.rawText, 1800) : ''
    const label = record.summary ? clean(record.summary, 50) : (record.kind === 'daily' ? '日常记录' : '体检记录')
    docs.push({
      id: record.id,
      kind: 'record',
      date: String(record.date ?? ''),
      label,
      title: label,
      text: clean(core || rawText, 1200),
      quoteSource: quoteText(core, 6000),
      searchText: `${core} ${rawText} ${label}`,
    })
  }
  return docs
}

/** Build the quote/evidence whitelist for model citations. */
export function buildEvidenceMap(docs) {
  const allowed = new Map()
  for (const doc of Array.isArray(docs) ? docs : []) {
    if (!doc || typeof doc.id !== 'string' || allowed.has(doc.id)) continue
    allowed.set(doc.id, {
      id: doc.id,
      kind: doc.kind,
      date: doc.date,
      label: doc.label,
      quoteSource: doc.quoteSource,
      snippet: clean(doc.text, 160),
    })
  }
  return allowed
}

/** True when a regex has at least one non-negated, non-past-only match. */
function hasPositive(text, pattern) {
  const source = String(text ?? '')
  if (source.length === 0) return false
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  const regex = new RegExp(pattern.source, flags)
  for (const match of source.matchAll(regex)) {
    const index = match.index ?? 0
    const before = source.slice(Math.max(0, index - 12), index)
    if (NEGATION_BEFORE.test(before)) continue
    // A past-only clause is not an active clue unless it contrasts with now.
    const tail = source.slice(index, index + 28)
    if (PAST_ONLY.test(before) && !/(现在|最近|这阵子|又|反复|仍|还是|加重)/.test(tail)) continue
    return true
  }
  return false
}

const GROUPS = [
  ['backPain', /(腰背痛|下腰背痛|腰背酸痛|腰痛|后腰痛|背痛|骶髂关节痛|臀区痛|臀部深处痛)/i],
  ['morningStiffness', /(晨僵|早晨?.{0,6}(?:僵|僵硬|发硬)|早上?.{0,6}(?:僵|僵硬|发硬)|起床.{0,4}(?:僵|硬)|晨起.{0,6}(?:僵|硬))/i],
  ['activityBetter', /(活动后?.{0,8}(?:缓解|减轻|好转|舒服)|活动.{0,6}(?:一下|一会|之后).{0,6}(?:缓解|减轻|好)|越活动.{0,6}(?:好|轻)|运动后.{0,8}(?:缓解|减轻|舒服))/i],
  ['nightPain', /(夜间痛|夜间.{0,4}痛醒|半夜.{0,4}痛|下半夜.{0,4}痛|睡觉.{0,4}痛醒)/i],
  ['familyAxial', /((?:父亲|母亲|爸爸|妈妈|家人|家族|哥哥|姐姐|弟弟|妹妹|亲戚).{0,12}(?:强直性脊柱炎|脊柱关节炎|HLA-?B27)|(?:强直性脊柱炎|脊柱关节炎|HLA-?B27).{0,8}(?:家族史|父亲|母亲|哥哥|姐姐))/i],
  ['snoring', /(打鼾|打呼噜|鼾声|呼吸暂停|憋醒|憋气醒来)/i],
  ['daytimeSleepiness', /(白天嗜睡|白天.{0,4}(?:犯困|困倦|打瞌睡)|嗜睡|坐着.{0,4}睡着|开车.{0,4}犯困)/i],
  ['morningHeadache', /(晨起头痛|早晨?.{0,6}头痛|早上?.{0,6}头痛|醒来.{0,4}头痛)/i],
  ['coldIntolerance', /(怕冷|畏寒|特别怕冷|手脚冰凉)/i],
  ['heatIntolerance', /(怕热|多汗|容易出汗|出汗多|易出汗)/i],
  ['weightGain', /(体重增加|体重上升|胖了|发胖|增重)/i],
  ['weightLoss', /(体重下降|体重减轻|消瘦|瘦了|掉秤|不明原因体重)/i],
  ['palpitations', /(心悸|心慌|心跳很快|心跳快)/i],
  ['constipation', /(便秘|排便困难|大便干结)/i],
  ['tremor', /(手抖|手颤|震颤)/i],
  ['neckSwelling', /(脖子粗|颈部肿|甲状腺肿|甲状腺大)/i],
  ['fatigue', /(乏力|疲劳|容易累|很累|疲倦|没力气|没精神|精力差)/i],
  ['pallor', /(面色苍白|脸色苍白|苍白|睑结膜苍白|口唇苍白)/i],
  ['dizziness', /(头晕|眩晕|站起来眼前发黑|晕乎乎)/i],
  ['heavyMenses', /(月经量多|经量多|月经过多|月经很多|大姨妈很多|经期.{0,4}出血多)/i],
  ['blackStool', /(黑便|柏油样便|便血|大便带血|拉黑便)/i],
  ['thirst', /(口渴|多饮|老想喝水|喝水很多)/i],
  ['polyuria', /(多尿|尿多|夜尿多|夜尿增多|频繁起夜)/i],
  ['blurredVision', /(视物模糊|视力模糊|看东西模糊|眼花)/i],
  ['foamyUrine', /(泡沫尿|尿里泡沫|尿泡沫多|小便泡沫多)/i],
  ['edema', /(水肿|浮肿|脚肿|腿肿|眼睑肿|眼皮肿)/i],
  ['lowMood', /(情绪低落|心情低落|抑郁|开心不起来|情绪差|难过|低落)/i],
  ['anhedonia', /(兴趣减退|提不起兴趣|没兴趣|不想做|什么都不想干)/i],
  ['sleepIssues', /(失眠|睡不着|早醒|睡眠差|睡眠不好|多梦|入睡困难)/i],
  ['anxiety', /(焦虑|紧张不安|烦躁|心慌不安|担忧)/i],
  ['diarrhea', /(腹泻|拉肚子|稀便|水样便|一天拉好几次|排便次数多)/i],
  ['abdominalPain', /(腹痛|肚子痛|肚子疼|腹部痛|下腹痛|脐周痛)/i],
  ['bloodyStool', /(黏液血便|脓血便|血便|大便带血|便血)/i],
]

function dateMilliseconds(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return undefined
  const ms = new Date(`${value}T00:00:00`).getTime()
  return Number.isFinite(ms) ? ms : undefined
}

function summarizeGroup(docs) {
  const dates = Array.from(new Set(docs.map((doc) => doc.date).filter(Boolean))).sort()
  const first = dateMilliseconds(dates[0])
  const last = dateMilliseconds(dates[dates.length - 1])
  return {
    count: docs.length,
    dates,
    firstDate: dates[0] || '',
    lastDate: dates[dates.length - 1] || '',
    spanDays: first !== undefined && last !== undefined ? Math.max(0, Math.round((last - first) / 86400000)) : 0,
    docs,
  }
}

function indicatorName(indicator) {
  return `${indicator?.name ?? ''} ${indicator?.key ?? ''}`
}

function isAbnormal(indicator) {
  return ['high', 'low', 'abnormal'].includes(String(indicator?.status ?? ''))
}

/** Detect known / already-diagnosed conditions without confusing family history. */
function detectKnownConditions(docs, catalog) {
  const found = new Set()
  const DIAGNOSIS = /(确诊|诊断|病史|患病|患有|医生(?:说|诊断|考虑)|一直在治|长期服用|随访|规律服药|做过.{0,4}手术)/
  const FAMILY = /(父亲|母亲|爸爸|妈妈|家人|家族|哥哥|姐姐|弟弟|妹妹|亲戚)/
  for (const doc of docs) {
    const text = doc.searchText
    for (const entry of catalog) {
      if (found.has(entry.key)) continue
      const aliases = [entry.condition, ...(entry.searchTerms || [])].filter((item) => typeof item === 'string' && item.length >= 2)
      for (const alias of aliases) {
        let index = text.indexOf(alias)
        while (index !== -1) {
          const before = text.slice(Math.max(0, index - 24), index)
          const after = text.slice(index + alias.length, index + alias.length + 24)
          const negated = /(排除|不是|没有|未见|否认|非)/.test(before.slice(-8)) || /(已排除|可能性小|不支持)/.test(after.slice(0, 8))
          const diagnosed = DIAGNOSIS.test(before) || DIAGNOSIS.test(after)
          if (diagnosed && !FAMILY.test(before.slice(-10)) && !negated) {
            found.add(entry.key)
            break
          }
          index = text.indexOf(alias, index + alias.length)
        }
        if (found.has(entry.key)) break
      }
    }
  }
  return Array.from(found)
}

/**
 * Build the compact longitudinal fact profile.
 * @param {{person: object, events: object[], records: object[], catalog?: object[], now?: Date}} input
 */
export function buildFacts({ person, events, records, catalog = [], now = new Date() } = {}) {
  const docs = buildDocuments(events, records)
  const groups = {}
  for (const [name, pattern] of GROUPS) {
    const matched = docs.filter((doc) => hasPositive(doc.searchText, pattern))
    groups[name] = summarizeGroup(matched)
  }

  /* Objective indicators: only abnormal values, plus a few text-derived cues. */
  const labDocs = new Map()
  const addLabDoc = (name, doc) => {
    if (!labDocs.has(name)) labDocs.set(name, [])
    const list = labDocs.get(name)
    if (!list.some((item) => item.id === doc.id)) list.push(doc)
  }
  const abnormalIndicators = []
  const recordById = new Map((Array.isArray(records) ? records : []).filter((item) => item && typeof item.id === 'string').map((item) => [item.id, item]))
  for (const record of Array.isArray(records) ? records : []) {
    const doc = docs.find((item) => item.id === record?.id)
    if (doc === undefined) continue
    for (const indicator of Array.isArray(record?.indicators) ? record.indicators : []) {
      if (!indicator || !isAbnormal(indicator)) continue
      const key = String(indicator.key ?? '')
      const label = indicatorName(indicator)
      abnormalIndicators.push({
        id: record.id,
        date: String(record.date ?? ''),
        name: indicator.name || indicator.key || '指标',
        key,
        value: indicator.value,
        unit: indicator.unit || '',
        status: indicator.status,
        scope: record.kind === 'daily' ? 'daily' : 'checkup',
      })
      if (key === 'hgb' || /血红蛋白|HGB|(?:^|\s)Hb(?:\s|$)/i.test(label)) addLabDoc('lowHemoglobin', doc)
      if (/铁蛋白|ferritin/i.test(label) && (indicator.status === 'low' || indicator.status === 'abnormal')) addLabDoc('lowFerritin', doc)
      if (key === 'hs_crp' || /C反应蛋白|CRP|血沉|ESR/i.test(label)) addLabDoc('inflammatoryMarkers', doc)
      if (['tsh', 'ft3', 'ft4'].includes(key) || /促甲状腺激素|TSH|游离T3|游离T4|FT3|FT4/i.test(label)) addLabDoc('thyroidLab', doc)
      if (['fasting_glucose', 'postprandial_glucose', 'hba1c', 'ogtt_2h'].includes(key) || /血糖|糖化血红蛋白|HbA1c|葡萄糖/i.test(label)) addLabDoc('highGlucose', doc)
      if (['creatinine', 'bun', 'cystatin_c', 'urine_protein'].includes(key) || /肌酐|尿素氮|胱抑素|尿蛋白|蛋白尿|eGFR|肾小球滤过率/i.test(label)) addLabDoc('kidneyLab', doc)
      if (['sbp', 'dbp'].includes(key) || /收缩压|舒张压|血压/.test(label)) addLabDoc('highBloodPressure', doc)
    }
    // Text reports often contain markers that are not structured indicators.
    const raw = record?.rawText
    if (typeof raw === 'string') {
      if (/CRP|C反应蛋白|血沉|ESR/i.test(raw) && /(偏高|升高|增高|异常|阳性|\b(?:[3-9]\d|1\d\d)(?:\.\d+)?\s*(?:mg\/L|mm\/h)?\b)/i.test(raw)) addLabDoc('inflammatoryMarkers', doc)
      if (/HLA-?B27/i.test(raw) && /(阳性|\(?\+\)?)/i.test(raw)) addLabDoc('hlaB27', doc)
      if (/血糖|糖化血红蛋白|HbA1c/i.test(raw) && /(偏高|升高|增高|异常|糖尿病)/.test(raw)) addLabDoc('highGlucose', doc)
      if (/肌酐|eGFR|肾小球滤过率|尿蛋白|蛋白尿/i.test(raw) && /(偏高|升高|异常|阳性|蛋白尿)/.test(raw)) addLabDoc('kidneyLab', doc)
    }
  }
  for (const doc of docs) {
    const text = doc.searchText
    if (/HLA-?B27/i.test(text) && /(阳性|\(\+\))/i.test(text)) addLabDoc('hlaB27', doc)
    if (/(CRP|C反应蛋白|血沉|ESR)/i.test(text) && /(偏高|升高|增高|异常|阳性)/.test(text)) addLabDoc('inflammatoryMarkers', doc)
  }
  const labs = {}
  for (const name of ['lowHemoglobin', 'lowFerritin', 'inflammatoryMarkers', 'hlaB27', 'thyroidLab', 'highGlucose', 'kidneyLab', 'highBloodPressure']) {
    const matched = labDocs.get(name) || []
    labs[name] = { present: matched.length > 0, docs: matched, count: matched.length }
  }

  const knownConditionKeys = detectKnownConditions(docs, catalog)
  const age = ageFrom(person?.birthDate, now instanceof Date ? now : new Date(now))

  return {
    person: {
      sex: person?.sex === 'female' ? 'female' : person?.sex === 'male' ? 'male' : 'unknown',
      age: age === undefined ? null : age,
      heightCm: person?.heightCm ?? null,
      birthDate: person?.birthDate ?? '',
      hasKnownCondition: knownConditionKeys.length > 0,
    },
    dates: (() => {
      const dates = docs.map((doc) => doc.date).filter(Boolean).sort()
      return { firstDate: dates[0] || '', lastDate: dates[dates.length - 1] || '' }
    })(),
    counts: {
      events: Array.isArray(events) ? events.length : 0,
      records: Array.isArray(records) ? records.length : 0,
    },
    groups,
    labs,
    abnormalIndicators,
    knownConditionKeys,
    docs,
  }
}

/** Order documents for the generation prompt: cited candidates first, then recent / abnormal. */
export function selectPromptDocs(facts, { evidenceIds = [], searchTerms = [], limit = 70, budget = 26000 } = {}) {
  const docs = Array.isArray(facts?.docs) ? facts.docs.slice() : []
  const preferred = new Set(evidenceIds)
  const terms = Array.from(new Set((searchTerms || []).filter((item) => typeof item === 'string' && item.length >= 2)))
  const scored = docs.map((doc) => {
    let score = 0
    if (preferred.has(doc.id)) score += 100
    if (terms.some((term) => doc.searchText.toLowerCase().includes(term.toLowerCase()))) score += 30
    // Keep a balance of narrative memory (where longitudinal clues usually
    // hide) and structured records; records still get a small boost because
    // they carry objective measurements.
    score += doc.kind === 'record' ? 8 : 12
    if (doc.date) score += 1
    return { doc, score }
  }).sort((left, right) => right.score - left.score || String(right.doc.date || '').localeCompare(String(left.doc.date || '')))

  const chosen = []
  const seen = new Set()
  let used = 0
  for (const item of scored) {
    if (chosen.length >= limit) break
    const doc = item.doc
    if (seen.has(doc.id)) continue
    const block = `[${doc.id}] ${doc.date || ''} · ${doc.kind === 'record' ? '健康记录' : '长期记忆'} · ${doc.label}\n${clean(doc.text, 600)}`
    if (used + block.length + 1 > budget) continue
    used += block.length + 1
    seen.add(doc.id)
    chosen.push(block)
  }
  // Preserve chronological reading order inside the evidence block.
  chosen.sort((left, right) => {
    const leftDate = left.match(/^\[[^\]]+\] (\d{4}-\d{2}-\d{2})/)?.[1] || ''
    const rightDate = right.match(/^\[[^\]]+\] (\d{4}-\d{2}-\d{2})/)?.[1] || ''
    return leftDate.localeCompare(rightDate)
  })
  return chosen
}

/** Attach the documents relevant to a set of keys or ids (used by verification). */
export function relatedDocs(facts, { evidenceIds = [], searchTerms = [], limit = 16 } = {}) {
  const docs = Array.isArray(facts?.docs) ? facts.docs.slice() : []
  const ids = new Set(evidenceIds)
  const terms = (searchTerms || []).filter((item) => typeof item === 'string' && item.length >= 2)
  const chosen = docs.filter((doc) => ids.has(doc.id))
  for (const term of terms) {
    for (const doc of docs) {
      if (chosen.length >= limit) break
      if (!chosen.includes(doc) && doc.searchText.toLowerCase().includes(term.toLowerCase())) chosen.push(doc)
    }
  }
  for (const doc of docs) {
    if (chosen.length >= limit) break
    if (doc.kind === 'record' && !chosen.includes(doc)) chosen.push(doc)
  }
  chosen.sort((left, right) => String(left.date || '').localeCompare(String(right.date || '')))
  return chosen.slice(0, limit)
}

/** Compact human-readable fact summary for prompt and tests. */
export function renderFactsSummary(facts) {
  const lines = []
  const person = facts?.person ?? {}
  lines.push(`成员：匿名成员；性别：${person.sex === 'female' ? '女' : person.sex === 'male' ? '男' : '未知'}${person.age !== null && person.age !== undefined ? `；年龄：${person.age} 岁` : ''}${person.heightCm ? `；身高：${person.heightCm} cm` : ''}；记录跨度：${facts?.dates?.firstDate || '?'} ～ ${facts?.dates?.lastDate || '?'}`)
  const repeated = Object.entries(facts?.groups || {})
    .filter(([, value]) => value.count >= 2)
    .sort(([, left], [, right]) => right.count - left.count)
    .map(([name, value]) => `${GROUP_LABELS[name] || name} ${value.count} 次（${value.firstDate || '?'} ～ ${value.lastDate || '?'}）`)
  if (repeated.length > 0) lines.push(`反复出现的线索：${repeated.join('；')}`)
  else lines.push('反复出现的线索：暂无明显反复项')
  const sortedLabs = (facts?.abnormalIndicators || []).slice(0, 30).map((item) => `${item.date || '?'} ${item.name} ${item.value ?? ''}${item.unit ? ` ${item.unit}` : ''}（${item.status}）`)
  if (sortedLabs.length > 0) lines.push(`异常指标（最近 30 条）：${sortedLabs.join('；')}`)
  else lines.push('异常指标：无结构化异常指标')
  const labFlags = Object.entries(facts?.labs || {}).filter(([, value]) => value?.present).map(([name]) => LAB_LABELS[name] || name)
  if (labFlags.length > 0) lines.push(`客观检查提示：${labFlags.join('、')}`)
  if (Array.isArray(facts?.knownConditionKeys) && facts.knownConditionKeys.length > 0) {
    lines.push(`已知/管理中方向（避免当成新线索）：${facts.knownConditionKeys.join('、')}`)
  }
  return lines
}

export const GROUP_LABELS = Object.fromEntries([
  ['backPain', '腰背痛'], ['morningStiffness', '晨僵'], ['activityBetter', '活动后缓解'], ['nightPain', '夜间痛'],
  ['familyAxial', '脊柱关节炎家族史'], ['snoring', '打鼾/憋醒'], ['daytimeSleepiness', '白天嗜睡'], ['morningHeadache', '晨起头痛'],
  ['coldIntolerance', '怕冷'], ['heatIntolerance', '怕热/多汗'], ['weightGain', '体重增加'], ['weightLoss', '体重下降'],
  ['palpitations', '心悸'], ['constipation', '便秘'], ['tremor', '手抖'], ['neckSwelling', '颈部肿大'],
  ['fatigue', '乏力'], ['pallor', '面色苍白'], ['dizziness', '头晕'], ['heavyMenses', '月经量多'], ['blackStool', '黑便/便血'],
  ['thirst', '口渴/多饮'], ['polyuria', '多尿/夜尿多'], ['blurredVision', '视物模糊'], ['foamyUrine', '泡沫尿'], ['edema', '水肿'],
  ['lowMood', '情绪低落'], ['anhedonia', '兴趣减退'], ['sleepIssues', '睡眠问题'], ['anxiety', '焦虑'], ['diarrhea', '腹泻'],
  ['abdominalPain', '腹痛'], ['bloodyStool', '血便/黏液便'],
])

export const LAB_LABELS = {
  lowHemoglobin: '血红蛋白偏低',
  lowFerritin: '铁蛋白偏低',
  inflammatoryMarkers: '炎症指标升高（CRP/ESR）',
  hlaB27: 'HLA-B27 阳性记录',
  thyroidLab: '甲状腺功能指标异常',
  highGlucose: '血糖/糖化血红蛋白异常',
  kidneyLab: '肾功能/尿蛋白异常',
  highBloodPressure: '血压偏高记录',
}
