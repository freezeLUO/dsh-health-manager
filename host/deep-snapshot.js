/**
 * Frozen, de-identified evidence snapshot for one deep-analysis run.
 *
 * The snapshot is built once before the Agent starts and is the only evidence
 * source the read-only tools may access. It contains copies (real names
 * replaced with “成员”), deterministic rule alerts, the latest fast-channel
 * baseline as a derived reference, and a SHA-256 evidence hash that is stable
 * across snapshot / live recomputation and excludes the member name and the
 * fast-channel advice/hypotheses (so those updates never invalidate results).
 */
import { createHash } from 'node:crypto'
import { ageFrom, isDateText, localTimestamp } from './store.js'
import { evaluateRules } from './inference-rules.js'
import { CATEGORY_LABELS } from './memory.js'

export const DEEP_PROMPT_VERSION = 1
export const DEIDENTIFIED_NAME = '成员'

/** Empty baseline used when the inference engine is unavailable. */
export function emptyHypothesesState() {
  return { analysis: { status: 'idle', updatedAt: null, startedAt: null, error: null, model: null }, alerts: [], hypotheses: [], summary: '', questions: [] }
}

/** Canonical JSON with recursively sorted object keys (arrays keep order). */
export function canonicalJson(value) {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
}

/** Deep clone JSON data. */
function cloneJson(value) {
  if (value === undefined) return undefined
  return JSON.parse(JSON.stringify(value))
}

/** Stable demographics used by the hash (name is deliberately excluded). */
export function normalizeDemographics(person) {
  const height = Number(person?.heightCm)
  return {
    sex: person?.sex === 'female' || person?.sex === 'male' ? person.sex : 'unknown',
    birthDate: isDateText(person?.birthDate) ? person.birthDate : '',
    heightCm: Number.isFinite(height) && height > 50 ? height : null,
  }
}

/** Key fields of one health record that make up the evidence hash. */
function hashRecord(record) {
  return {
    id: String(record?.id ?? ''),
    date: String(record?.date ?? ''),
    kind: record?.kind === 'daily' ? 'daily' : 'checkup',
    indicators: Array.isArray(record?.indicators) ? record.indicators : [],
    notes: typeof record?.notes === 'string' ? record.notes : '',
    summary: typeof record?.summary === 'string' ? record.summary : '',
    rawText: typeof record?.rawText === 'string' ? record.rawText : '',
    source: { reportPath: typeof record?.source?.reportPath === 'string' ? record.source.reportPath : null },
  }
}

/** Key fields of one active memory event that make up the evidence hash. */
function hashEvent(event) {
  return {
    id: String(event?.id ?? ''),
    date: String(event?.date ?? ''),
    category: String(event?.category ?? ''),
    title: typeof event?.title === 'string' ? event.title : '',
    text: typeof event?.text === 'string' ? event.text : '',
    measurements: Array.isArray(event?.measurements) ? event.measurements : [],
    status: String(event?.status ?? 'active'),
    updatedAt: String(event?.updatedAt ?? ''),
  }
}

/**
 * SHA-256 over demographics + record/event key fields, optionally cut off at a
 * target date (inclusive). Computed on the RAW live data so renaming a member
 * or saving deep results / fast advice never changes the hash.
 * @param {{person?: object, records?: object[], events?: object[], cutoffDate?: string}} input
 */
export function computeEvidenceHash({ person, records, events, cutoffDate } = {}) {
  const cutoff = isDateText(cutoffDate) ? cutoffDate : ''
  const within = (item) => cutoff.length === 0 || String(item?.date ?? '') <= cutoff
  const input = {
    person: normalizeDemographics(person),
    records: (Array.isArray(records) ? records : []).filter(within).map(hashRecord).sort((left, right) => left.id.localeCompare(right.id)),
    events: (Array.isArray(events) ? events : []).filter((event) => event?.status !== 'deleted' && within(event)).map(hashEvent).sort((left, right) => left.id.localeCompare(right.id)),
  }
  return createHash('sha256').update(canonicalJson(input)).digest('hex')
}

/**
 * Recompute the current live evidence hash for one member (or a target-date
 * prefix) from the live store + memory. Used for staleness checks.
 */
export async function computeCurrentEvidenceHash({ store, memory, personId, cutoffDate } = {}) {
  if (store === undefined || store === null) throw new Error('缺少健康数据存储')
  const person = await store.getPerson(personId)
  if (person === undefined) throw Object.assign(new Error('成员不存在'), { statusCode: 404 })
  const records = await store.listRecords(personId)
  const events = memory !== undefined && memory !== null && typeof memory.activeEvents === 'function'
    ? await memory.activeEvents(personId)
    : []
  return computeEvidenceHash({ person, records, events, cutoffDate })
}

/** Replace the member's real name with “成员” throughout plain JSON data. */
export function deidentifyValue(value, name, replacement = DEIDENTIFIED_NAME) {
  const needle = typeof name === 'string' ? name.trim() : ''
  const walk = (item) => {
    if (typeof item === 'string') return needle.length === 0 ? item : item.split(needle).join(replacement)
    if (Array.isArray(item)) return item.map(walk)
    if (item !== null && typeof item === 'object') {
      const output = {}
      for (const [key, entry] of Object.entries(item)) output[key] = walk(entry)
      return output
    }
    return item
  }
  return walk(value)
}

/** Friendly label for one health record's evidence source. */
export function recordSourceLabel(record) {
  const kind = record?.kind === 'daily' ? '日常记录' : '体检记录'
  const date = String(record?.date ?? '').trim()
  return date.length > 0 ? `${kind} ${date}` : kind
}

/** Friendly label for one long-term-memory event's evidence source. */
export function memorySourceLabel(event) {
  const category = CATEGORY_LABELS[event?.category] || '健康记忆'
  const title = typeof event?.title === 'string' ? event.title.trim() : ''
  return (title.length > 0 ? `${category} · ${title}` : category).slice(0, 80)
}

/** All text of a record that the model may quote from (de-identified copy). */
export function recordQuoteSource(record) {
  const parts = []
  if (typeof record?.summary === 'string' && record.summary.trim().length > 0) parts.push(record.summary.trim())
  if (typeof record?.notes === 'string' && record.notes.trim().length > 0) parts.push(record.notes.trim())
  const indicatorLines = (Array.isArray(record?.indicators) ? record.indicators : [])
    .map((indicator) => {
      const name = String(indicator?.name ?? indicator?.key ?? '指标').trim()
      const value = indicator?.value === undefined || indicator?.value === null ? '' : String(indicator.value)
      const unit = typeof indicator?.unit === 'string' && indicator.unit.trim().length > 0 ? ` ${indicator.unit.trim()}` : ''
      const hasRange = indicator?.refLow !== undefined || indicator?.refHigh !== undefined
      const ref = hasRange ? `（参考 ${indicator?.refLow ?? ''}–${indicator?.refHigh ?? ''}）` : ''
      return `${name} ${value}${unit}${ref}`.replace(/\s+/g, ' ').trim()
    })
    .filter((line) => line.length > 0)
  if (indicatorLines.length > 0) parts.push(indicatorLines.join('；'))
  if (typeof record?.rawText === 'string' && record.rawText.trim().length > 0) parts.push(record.rawText.trim())
  return parts.join('\n')
}

/** All text of a memory event that the model may quote from. */
export function memoryQuoteSource(event) {
  const parts = []
  if (typeof event?.title === 'string' && event.title.trim().length > 0) parts.push(event.title.trim())
  if (typeof event?.text === 'string' && event.text.trim().length > 0) parts.push(event.text.trim())
  const measurements = (Array.isArray(event?.measurements) ? event.measurements : [])
    .map((item) => `${item?.label ?? item?.metric ?? ''} ${item?.value ?? ''}${item?.unit ? ` ${item.unit}` : ''}`.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0)
  if (measurements.length > 0) parts.push(measurements.join('；'))
  for (const source of Array.isArray(event?.sources) ? event.sources : []) {
    if (typeof source?.transcript === 'string' && source.transcript.trim().length > 0) parts.push(source.transcript.trim())
  }
  return parts.join('\n')
}

/**
 * Normalize a quote / source for lenient substring matching only: width and
 * quote/dash variants plus whitespace are unified. Stored quotes keep the
 * model's original wording, so this never silently rewrites a citation.
 */
export function normalizeQuoteForMatch(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Evidence index for validation / tool lookups:
 * Map<eventId, { id, kind: 'record'|'memory', date, label, quoteSource }>.
 */
export function snapshotEvidenceMap(snapshot) {
  const map = new Map()
  for (const record of Array.isArray(snapshot?.records) ? snapshot.records : []) {
    map.set(record.id, {
      id: record.id,
      kind: 'record',
      date: String(record.date ?? ''),
      label: recordSourceLabel(record),
      quoteSource: recordQuoteSource(record),
    })
  }
  for (const event of Array.isArray(snapshot?.events) ? snapshot.events : []) {
    map.set(event.id, {
      id: event.id,
      kind: 'memory',
      date: String(event.date ?? ''),
      label: memorySourceLabel(event),
      quoteSource: memoryQuoteSource(event),
    })
  }
  return map
}

/** Flatten snapshot evidence into the stored evidence.sources list. */
export function snapshotSources(snapshot) {
  const sources = []
  for (const record of Array.isArray(snapshot?.records) ? snapshot.records : []) {
    sources.push({ id: record.id, kind: 'record', date: String(record.date ?? ''), label: recordSourceLabel(record) })
  }
  for (const event of Array.isArray(snapshot?.events) ? snapshot.events : []) {
    sources.push({ id: event.id, kind: 'memory', date: String(event.date ?? ''), label: memorySourceLabel(event) })
  }
  return sources
}

/** Normalize optional inference state into a bounded read-only baseline copy. */
function normalizeBaselineState(state) {
  const source = state !== null && typeof state === 'object' ? state : {}
  const analysis = source.analysis !== null && typeof source.analysis === 'object' ? source.analysis : {}
  const hypotheses = Array.isArray(source.hypotheses) ? source.hypotheses : []
  const decisions = source.decisions !== null && typeof source.decisions === 'object' && !Array.isArray(source.decisions)
    ? Object.values(source.decisions)
      .filter((item) => item && typeof item === 'object')
      .slice(0, 30)
      .map((item) => ({
        key: String(item.key ?? ''),
        value: String(item.value ?? ''),
        title: String(item.titleSnapshot ?? item.title ?? ''),
        condition: String(item.conditionSnapshot ?? item.condition ?? ''),
        ...(typeof item.reason === 'string' && item.reason.length > 0 ? { reason: item.reason.slice(0, 120) } : {}),
      }))
    : []
  return {
    analysis: {
      status: typeof analysis.status === 'string' ? analysis.status : 'idle',
      updatedAt: typeof analysis.updatedAt === 'string' ? analysis.updatedAt : null,
      startedAt: typeof analysis.startedAt === 'string' ? analysis.startedAt : null,
      error: typeof analysis.error === 'string' ? analysis.error : null,
      model: typeof analysis.model === 'string' ? analysis.model : null,
    },
    alerts: Array.isArray(source.alerts) ? source.alerts : [],
    hypotheses: hypotheses.slice(0, 12),
    decisions,
    summary: typeof source.summary === 'string' ? source.summary : '',
    questions: Array.isArray(source.questions) ? source.questions.slice(0, 8) : [],
  }
}

/** Min/max date of a list of dated items, ignoring empty/invalid dates. */
function dateRange(items) {
  let first = ''
  let last = ''
  for (const item of Array.isArray(items) ? items : []) {
    const date = String(item?.date ?? '')
    if (!isDateText(date)) continue
    if (first.length === 0 || date < first) first = date
    if (last.length === 0 || date > last) last = date
  }
  return { first, last }
}

/**
 * Build the immutable, de-identified evidence snapshot for one run.
 * @param {object} options
 * @param {import('./store.js').HealthStore} options.store
 * @param {import('./memory.js').HealthMemory|undefined} options.memory
 * @param {import('./inference.js').HealthInference|object|undefined} options.inference
 * @param {string} options.personId
 * @param {{kind?: 'person'|'record', recordId?: string}} [options.target]
 * @param {Date|string|number} [options.now]
 * @param {number} [options.recentDays] alert lookback window (default 14)
 */
export async function buildDeepSnapshot({ store, memory, inference, personId, target, now, recentDays } = {}) {
  if (store === undefined || store === null) throw new Error('缺少健康数据存储')
  const current = now instanceof Date ? now : (now !== undefined && now !== null ? new Date(now) : new Date())
  const currentDate = Number.isNaN(current.getTime()) ? new Date() : current
  const person = await store.getPerson(personId)
  if (person === undefined) throw Object.assign(new Error('成员不存在'), { statusCode: 404 })
  const requested = target !== null && typeof target === 'object' && target.kind === 'record'
    ? { kind: 'record', recordId: String(target.recordId ?? '') }
    : { kind: 'person' }
  const allRecords = await store.listRecords(personId)
  let cutoffDate
  if (requested.kind === 'record') {
    const targetRecord = allRecords.find((record) => record.id === requested.recordId)
    if (targetRecord === undefined) throw Object.assign(new Error('目标记录不存在'), { statusCode: 400 })
    cutoffDate = String(targetRecord.date ?? '')
  }
  const records = requested.kind === 'record'
    ? allRecords.filter((record) => String(record.date ?? '') <= cutoffDate)
    : allRecords.slice()
  const allEvents = memory !== undefined && memory !== null && typeof memory.activeEvents === 'function'
    ? await memory.activeEvents(personId)
    : []
  const events = requested.kind === 'record'
    ? allEvents.filter((event) => String(event.date ?? '') <= cutoffDate)
    : allEvents.slice()
  // Hash raw data (name excluded) so live recomputation from the store matches.
  const hash = computeEvidenceHash({ person, records, events, cutoffDate: requested.kind === 'record' ? cutoffDate : undefined })
  const rawName = typeof person.name === 'string' ? person.name.trim() : ''
  const scrub = (value) => deidentifyValue(value, rawName, DEIDENTIFIED_NAME)
  const cleanRecords = scrub(cloneJson(records))
  const cleanEvents = scrub(cloneJson(events))
  const cleanPerson = normalizeDemographics(person)
  const cleanAge = ageFrom(person.birthDate, currentDate)
  const personView = { ...cleanPerson, age: cleanAge === undefined ? null : cleanAge }

  let alerts = []
  try {
    const ruleOptions = { now: currentDate }
    const days = Number(recentDays)
    if (Number.isFinite(days) && days > 0) ruleOptions.recentDays = days
    alerts = scrub(evaluateRules({ ...cleanPerson, name: DEIDENTIFIED_NAME }, cleanEvents, cleanRecords, ruleOptions).alerts)
  } catch {
    alerts = []
  }

  // Fast-channel baseline: only a derived reference, never admissible evidence.
  let baselineAdvice = undefined
  let baselineStateRaw
  try {
    if (requested.kind === 'record') {
      const targetRecord = allRecords.find((record) => record.id === requested.recordId)
      if (typeof targetRecord?.adviceId === 'string' && typeof store.getAdvice === 'function') {
        baselineAdvice = await store.getAdvice(personId, targetRecord.adviceId)
      }
      if (baselineAdvice === undefined && typeof store.readHealth === 'function') {
        const health = await store.readHealth(personId)
        baselineAdvice = (Array.isArray(health?.advices) ? health.advices : [])
          .filter((advice) => String(advice?.recordDate ?? '') <= cutoffDate)
          .at(-1)
      }
    } else if (typeof store.latestAdvice === 'function') {
      baselineAdvice = await store.latestAdvice(personId)
    }
  } catch {
    baselineAdvice = undefined
  }
  try {
    if (inference !== undefined && inference !== null && typeof inference.getState === 'function') {
      baselineStateRaw = await inference.getState(personId)
    }
  } catch {
    baselineStateRaw = undefined
  }
  const baselineState = scrub(normalizeBaselineState(baselineStateRaw))
  const baseline = {
    advice: baselineAdvice === undefined || baselineAdvice === null ? null : scrub(cloneJson(baselineAdvice)),
    hypothesesState: baselineState,
  }

  const recordDates = dateRange(cleanRecords)
  const eventDates = dateRange(cleanEvents)
  const stats = {
    recordCount: cleanRecords.length,
    eventCount: cleanEvents.length,
    abnormalRecordCount: cleanRecords.filter((record) => Number(record.abnormalCount) > 0).length,
    firstRecordDate: recordDates.first || undefined,
    lastRecordDate: recordDates.last || undefined,
    firstEventDate: eventDates.first || undefined,
    lastEventDate: eventDates.last || undefined,
    rawTextChars: cleanRecords.reduce((total, record) => total + (typeof record.rawText === 'string' ? record.rawText.length : 0), 0),
    notesChars: cleanRecords.reduce((total, record) => total + (typeof record.notes === 'string' ? record.notes.length : 0), 0),
    truncatedForPrompt: false,
  }
  const targetDate = requested.kind === 'record' ? cutoffDate : (recordDates.last || undefined)

  return {
    personId,
    promptVersion: DEEP_PROMPT_VERSION,
    builtAt: localTimestamp(currentDate),
    target: requested,
    ...(requested.kind === 'record' ? { cutoffDate } : {}),
    ...(targetDate !== undefined ? { targetDate } : {}),
    person: personView,
    records: cleanRecords,
    events: cleanEvents,
    alerts,
    baseline,
    hash,
    stats,
    sources: snapshotSources({ records: cleanRecords, events: cleanEvents }),
  }
}
