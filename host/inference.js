/**
 * Background health-risk hypotheses for the long-term memory.
 *
 * Deterministic red flags are evaluated on every read. A debounced background
 * task asks the configured model for cautious, evidence-linked "possible
 * directions", validates every cited evidence id against the real memory /
 * record pool, and persists the result next to the memory journal.
 *
 * This is a health-management aid, never a diagnosis.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parseModelJson } from './llm.js'
import { ageFrom, localDate, localTimestamp } from './store.js'
import { evaluateRules } from './inference-rules.js'

const HYPOTHESES_FILE = 'hypotheses.json'
const DEFAULT_DEBOUNCE_MS = 1500
const DEFAULT_MAX_HYPOTHESES = 5
const MAX_EVIDENCE = 4
// Reasoning-capable models spend output tokens before the JSON answer; a
// 2800-token cap truncated the JSON mid-object on deepseek-v4.1-flash.
const INFERENCE_MAX_TOKENS = 12000
const URGENCIES = ['emergency', 'urgent', 'see-doctor', 'self-monitor', 'insufficient']
const CONFIDENCES = ['low', 'moderate', 'high']
const URGENCY_RANK = { emergency: 0, urgent: 1, 'see-doctor': 2, 'self-monitor': 3, insufficient: 4 }
const CONFIDENCE_RANK = { high: 0, moderate: 1, low: 2 }
const FEEDBACK_STATUS = {
  helpful: 'supported',
  'not-relevant': 'dismissed',
  'doctor-confirmed': 'doctor-confirmed',
  'ruled-out': 'ruled-out',
}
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

const SYSTEM_PROMPT = `你是「健康管理」长期记忆系统的健康辅助助手，不是医生。请根据成员资料、长期记忆和健康记录，给出“可能需要注意的健康方向（风险假设）”，供用户与医生沟通参考。

必须遵守：
1. 绝不确诊、不排除疾病、不开处方、不建议自行加减药或停药；禁止“确诊”“患有”“一定是”等措辞；使用“可能的方向”“需要排除/警惕”“建议医生评估”等谨慎表达。
2. 只能引用 <evidence> 中给出的 eventId（m_ 开头为记忆，r_ 开头为健康记录）；不得编造 id、日期、检查结果或原文。每条 hypothesis 至少要有 1 条有效的 supporting 证据；quote 尽量摘录原文短句。
3. 信息不足时使用 urgency="insufficient"、confidence="low"，并在 missingInfo 里说明缺什么，不要硬猜。
4. 对胸痛、卒中征象、呼吸困难、严重过敏、意识改变、自伤、大出血等危险信号，优先提示立即/尽快就医，不要等待更多信息。
5. 区分“用户记录的事实”与“你的推测”；上一轮假设只用于避免重复/保持状态，不能当作新证据。
6. 只输出一个 JSON 对象，不要 markdown 代码块、注释或额外解释。

JSON 结构：
{
  "summary": "总体观察，1-3 句，不能确诊",
  "hypotheses": [
    {
      "label": "可能的方向（简洁中文，如“缺铁性贫血可能”“睡眠不足相关头晕可能”）",
      "urgency": "emergency|urgent|see-doctor|self-monitor|insufficient",
      "confidence": "low|moderate|high",
      "summary": "为什么这样提示（结合证据要点，不做诊断）",
      "supporting": [{ "eventId": "m_... 或 r_...", "quote": "原文短句" }],
      "contradicting": [{ "eventId": "...", "quote": "..." }],
      "missingInfo": ["还需要了解或补充什么"],
      "nextSteps": [{ "type": "test|doctor|monitor|lifestyle", "text": "具体可执行的下一步", "timeframe": "何时（如尽快/1-2周内/复诊时）" }],
      "cannotMiss": ["需要警惕/排除的严重情况"],
      "whenToSeekCare": ["出现哪些情况要立即或尽快就医"]
    }
  ],
  "questions": ["可以追问用户的问题"]
}`

function clean(value, max = 500) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function defaultState(personId) {
  return {
    version: 1,
    personId,
    updatedAt: null,
    evidenceHash: '',
    analysis: { status: 'idle', updatedAt: null, startedAt: null, error: null, model: null },
    summary: '',
    questions: [],
    hypotheses: [],
  }
}

function normalizeFeedbackValue(value) {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    const candidate = value.value || value.choice || value.feedback || value.kind || ''
    return typeof candidate === 'string' ? candidate : ''
  }
  return ''
}

function normalizeState(raw, personId) {
  const base = defaultState(personId)
  if (!raw || typeof raw !== 'object') return base
  const analysis = raw.analysis && typeof raw.analysis === 'object' ? raw.analysis : {}
  const status = ['idle', 'pending', 'running', 'done', 'error'].includes(analysis.status) ? analysis.status : 'idle'
  return {
    ...base,
    ...raw,
    personId,
    analysis: {
      status,
      updatedAt: typeof analysis.updatedAt === 'string' ? analysis.updatedAt : null,
      startedAt: typeof analysis.startedAt === 'string' ? analysis.startedAt : null,
      error: typeof analysis.error === 'string' ? analysis.error : null,
      model: typeof analysis.model === 'string' ? analysis.model : null,
    },
    hypotheses: Array.isArray(raw.hypotheses) ? raw.hypotheses : [],
    questions: Array.isArray(raw.questions) ? raw.questions.filter((item) => typeof item === 'string') : [],
    summary: typeof raw.summary === 'string' ? raw.summary : '',
    evidenceHash: typeof raw.evidenceHash === 'string' ? raw.evidenceHash : '',
  }
}

function recordText(record) {
  const indicators = (Array.isArray(record?.indicators) ? record.indicators : [])
    .map((item) => `${item.name || item.key || '指标'} ${item.value ?? ''}${item.unit ? ` ${item.unit}` : ''}${item.status && item.status !== 'normal' ? `（${item.status}）` : ''}`)
    .join('；')
  return [record?.summary, record?.notes, indicators].filter((part) => typeof part === 'string' && part.length > 0).join('；')
}

function recordLabel(record) {
  return record?.summary ? clean(record.summary, 50) : (record?.kind === 'daily' ? '日常记录' : '体检记录')
}

/** Normalize one hypothesis from the model response, or undefined when unusable. */
function sanitizeHypothesis(raw, allowed, existingByLabel, model, now, maxHypotheses) {
  if (!raw || typeof raw !== 'object') return undefined
  const label = clean(raw.label || raw.title || raw.name, 80)
  if (label.length === 0) return undefined
  if (/确诊|患有|一定是|肯定是|就是.{0,6}病/.test(label)) return undefined
  const urgency = URGENCIES.includes(raw.urgency) ? raw.urgency : 'insufficient'
  const confidence = CONFIDENCES.includes(raw.confidence) ? raw.confidence : 'low'
  const summary = clean(raw.summary || raw.detail || raw.description || '', 600)
  const resolveList = (input) => {
    const result = []
    const seen = new Set()
    for (const item of Array.isArray(input) ? input : []) {
      const rawId = typeof item === 'string' ? item : (item?.eventId ?? item?.id ?? item?.evidenceId)
      const entry = allowed.get(String(rawId || ''))
      if (!entry || seen.has(entry.id)) continue
      let quote = typeof item === 'object' && typeof item.quote === 'string' ? clean(item.quote, 200) : ''
      if (quote.length === 0 || !entry.quoteSource.includes(quote)) quote = entry.snippet || clean(entry.quoteSource, 160)
      result.push({ id: entry.id, quote, date: entry.date, label: entry.label, kind: entry.kind })
      seen.add(entry.id)
      if (result.length >= MAX_EVIDENCE) break
    }
    return result
  }
  const supporting = resolveList(raw.supporting ?? raw.supportingEvidence ?? raw.evidence)
  if (supporting.length === 0) return undefined
  const contradicting = resolveList(raw.contradicting ?? raw.contradictions ?? raw.against)
  const strings = (input, limit = 5, length = 200) => (Array.isArray(input) ? input : [])
    .map((item) => typeof item === 'string' ? clean(item, length) : clean(item?.text || item?.detail || item?.title || '', length))
    .filter((item) => item.length > 0)
    .filter((item, index, list) => list.indexOf(item) === index)
    .slice(0, limit)
  const nextSteps = (Array.isArray(raw.nextSteps) ? raw.nextSteps : [])
    .map((item) => typeof item === 'string' ? { type: 'doctor', text: clean(item, 200), timeframe: '' } : {
      type: ['test', 'doctor', 'monitor', 'lifestyle'].includes(item?.type) ? item.type : 'doctor',
      text: clean(item?.text || item?.detail || item?.title || '', 200),
      timeframe: clean(item?.timeframe || item?.when || '', 60),
    })
    .filter((item) => item.text.length > 0)
    .slice(0, 6)
  const key = label.toLowerCase()
  const previous = existingByLabel.get(key)
  const feedback = previous ? normalizeFeedbackValue(previous.feedback) : ''
  return {
    id: previous?.id || `h_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
    label,
    urgency,
    confidence,
    summary,
    status: previous?.status || 'new',
    ...(feedback.length > 0 ? { feedback } : {}),
    supporting,
    contradicting,
    missingInfo: strings(raw.missingInfo ?? raw.missing, 6, 200),
    nextSteps,
    cannotMiss: strings(raw.cannotMiss ?? raw.cannotMissConditions, 4, 220),
    whenToSeekCare: strings(raw.whenToSeekCare ?? raw.seekCare, 4, 220),
    createdAt: previous?.createdAt || now,
    updatedAt: now,
    generatedAt: now,
    model,
  }
}

function mergeResult(parsed, existing, allowed, model, maxHypotheses) {
  const now = localTimestamp()
  const existingByLabel = new Map()
  for (const item of existing.hypotheses || []) {
    if (item && typeof item.label === 'string') existingByLabel.set(item.label.trim().toLowerCase(), item)
  }
  const hypotheses = []
  const seen = new Set()
  const rawList = Array.isArray(parsed?.hypotheses) ? parsed.hypotheses : []
  for (const raw of rawList) {
    if (hypotheses.length >= maxHypotheses) break
    const item = sanitizeHypothesis(raw, allowed, existingByLabel, model, now, maxHypotheses)
    if (item === undefined) continue
    const key = item.label.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    hypotheses.push(item)
  }
  hypotheses.sort((left, right) => {
    const urgency = (URGENCY_RANK[left.urgency] ?? 9) - (URGENCY_RANK[right.urgency] ?? 9)
    if (urgency !== 0) return urgency
    const confidence = (CONFIDENCE_RANK[left.confidence] ?? 9) - (CONFIDENCE_RANK[right.confidence] ?? 9)
    if (confidence !== 0) return confidence
    return String(right.updatedAt || '').localeCompare(String(left.updatedAt || ''))
  })
  const questions = (Array.isArray(parsed?.questions) ? parsed.questions : [])
    .map((item) => clean(item, 160))
    .filter((item) => item.length > 0)
    .slice(0, 5)
  return {
    hypotheses,
    summary: clean(parsed?.summary || '', 800),
    questions,
  }
}

export class HealthInference {
  /**
   * @param {object} options
   * @param {import('./store.js').HealthStore} options.store
   * @param {import('./memory.js').HealthMemory} options.memory
   * @param {import('./llm.js').HealthAdvisor} options.advisor
   * @param {() => object} [options.config]
   */
  constructor({ store, memory, advisor, config }) {
    this.store = store
    this.memory = memory
    this.advisor = advisor
    this.config = typeof config === 'function' ? config : () => ({})
    /** @type {Map<string, NodeJS.Timeout>} */
    this.timers = new Map()
    /** @type {Map<string, Promise<object|undefined>>} */
    this.running = new Map()
    /** @type {Set<string>} */
    this.dirty = new Set()
    /** @type {Map<string, AbortController>} */
    this.controllers = new Map()
    /** @type {Map<string, object>} */
    this.live = new Map()
  }

  settings() {
    const value = this.config()
    return value && typeof value === 'object' ? value : {}
  }

  hypothesesPath(personId) {
    return join(this.memory.memoryDir(personId), HYPOTHESES_FILE)
  }

  async readState(personId) {
    if (this.live.has(personId)) return this.live.get(personId)
    try {
      const raw = JSON.parse(await readFile(this.hypothesesPath(personId), 'utf8'))
      const state = normalizeState(raw, personId)
      this.live.set(personId, state)
      return state
    } catch {
      const state = defaultState(personId)
      this.live.set(personId, state)
      return state
    }
  }

  async writeState(personId, state) {
    const path = this.hypothesesPath(personId)
    await mkdir(dirname(path), { recursive: true })
    const temporary = `${path}.${process.pid}.${Date.now()}.tmp`
    await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
    let lastError
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await rename(temporary, path)
        this.live.set(personId, state)
        return
      } catch (error) {
        lastError = error
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code) || attempt === 4) break
        await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)))
      }
    }
    try { await rm(temporary, { force: true }) } catch {}
    throw lastError
  }

  /** Gather recent evidence, records and a stable hash of the full evidence pool. */
  async evidenceData(personId) {
    const person = await this.memory.requirePerson(personId)
    const events = await this.memory.activeEvents(personId)
    const records = await this.store.listRecords(personId)
    const hash = createHash('sha1').update(JSON.stringify({
      events: events.map((event) => [event.id, event.date, event.category, event.title, event.text, event.updatedAt, event.status]),
      records: records.map((record) => [record.id, record.date, record.kind, record.summary, record.notes, record.indicators]),
    })).digest('hex')
    return { person, events, records, hash }
  }

  /** Build the prompt evidence block and the whitelist the response may cite. */
  buildEvidencePrompt(person, events, records, alerts, existing) {
    const allowed = new Map()
    const lines = []
    let used = 0
    const budget = 17000
    const add = (text) => {
      if (used + text.length + 1 > budget) return false
      lines.push(text)
      used += text.length + 1
      return true
    }
    const addEvent = (event) => {
      if (allowed.has(event.id)) return
      const text = clean(event.text || '', 600)
      const measurements = (event.measurements || []).map((item) => `${item.label || item.metric || ''} ${item.value ?? ''}${item.unit ? ` ${item.unit}` : ''}`).join('，')
      const block = `[${event.id}] ${event.date || ''} · ${CATEGORY_LABELS[event.category] || event.category || '记录'} · ${clean(event.title, 60)}\n${text}${measurements ? `\n测量：${measurements}` : ''}`
      if (!add(block)) return
      allowed.set(event.id, {
        id: event.id,
        kind: 'memory',
        date: event.date || '',
        label: `${CATEGORY_LABELS[event.category] || '记录'} · ${clean(event.title, 40)}`,
        quoteSource: clean(`${event.title || ''} ${event.text || ''} ${measurements}`, 6000),
        snippet: clean(event.text || event.title || '', 160),
      })
    }
    const addRecord = (record) => {
      if (allowed.has(record.id)) return
      const full = clean(recordText(record), 900)
      const block = `[${record.id}] ${record.date || ''} · ${record.kind === 'daily' ? '日常记录' : '体检记录'} · ${recordLabel(record)}\n${full}`
      if (!add(block)) return
      allowed.set(record.id, {
        id: record.id,
        kind: 'record',
        date: record.date || '',
        label: recordLabel(record),
        quoteSource: clean(full, 6000),
        snippet: full.slice(0, 160),
      })
    }

    const sortedEvents = Array.from(events).sort((left, right) => String(right.date || '').localeCompare(String(left.date || '')) || String(right.createdAt || '').localeCompare(String(left.createdAt || '')))
    const keyPattern = /(过敏|诊断|医生|长期|每天|一直|手术|住院|高血压|糖尿病|甲状腺|贫血|哮喘|肿瘤|癌|孕|肝|肾|复诊|检查|药)/
    const recent = sortedEvents.slice(0, 45)
    const olderImportant = sortedEvents.slice(45).filter((event) => keyPattern.test(String(event.text || ''))).slice(0, 15)
    const chosenEvents = [...recent, ...olderImportant].sort((left, right) => String(right.date || '').localeCompare(String(left.date || '')))
    const sortedRecords = Array.from(records).sort((left, right) => String(right?.date || '').localeCompare(String(left?.date || '')) || String(right?.createdAt || '').localeCompare(String(left?.createdAt || '')))

    const linesHead = []
    const age = ageFrom(person.birthDate)
    linesHead.push(`成员：匿名成员（仅用于健康管理）；性别：${person.sex === 'female' ? '女' : person.sex === 'male' ? '男' : '未知'}${age !== undefined ? `；年龄：${age} 岁` : ''}${person.heightCm ? `；身高：${person.heightCm} cm` : ''}；今天：${localDate()}`)
    if (alerts.length > 0) {
      linesHead.push('已命中的确定性警示（必须严肃对待，不能淡化）：')
      for (const alert of alerts) {
        linesHead.push(`- [${alert.severity}] ${alert.title}（${(alert.evidence || []).map((item) => item.id).join('、')}）`)
      }
    }
    const previousLabels = (existing.hypotheses || []).map((item) => `${item.label}（${item.status}）`).slice(0, 8)
    if (previousLabels.length > 0) linesHead.push(`上一轮假设（仅用于合并/去重，不是证据）：${previousLabels.join('；')}`)
    linesHead.push('', '<evidence>')
    for (const line of linesHead) { lines.push(line) }
    used = lines.join('\n').length
    for (const event of chosenEvents) addEvent(event)
    for (const record of sortedRecords.slice(0, 12)) addRecord(record)
    lines.push('</evidence>')
    lines.push('', `请只基于上面的 <evidence> 输出 JSON；最多 ${this.maxHypotheses()} 条 hypotheses。`)
    const realName = typeof person.name === 'string' ? person.name.trim() : ''
    const prompt = lines.join('\n')
    return {
      prompt: realName.length >= 2 ? prompt.split(realName).join('成员') : prompt,
      allowed,
    }
  }

  maxHypotheses() {
    const configured = Number(this.settings()?.memory?.maxAutoHypotheses)
    return Number.isFinite(configured) && configured > 0 ? Math.min(8, Math.max(1, Math.trunc(configured))) : DEFAULT_MAX_HYPOTHESES
  }

  debounceMs() {
    const configured = Number(this.settings()?.memory?.hypothesisDebounceMs)
    return Number.isFinite(configured) && configured >= 0 ? Math.min(120_000, configured) : DEFAULT_DEBOUNCE_MS
  }

  inferenceEnabled() {
    return this.settings()?.memory?.inference !== false
  }

  hasActiveTask(personId) {
    return this.timers.has(personId) || this.running.has(personId)
  }

  /**
   * Persisted state plus freshly evaluated deterministic alerts.
   * Stale pending/running states left by a previous process become an error
   * instead of making the UI poll forever.
   */
  async getState(personId) {
    const person = await this.memory.requirePerson(personId)
    const events = await this.memory.activeEvents(personId)
    const records = await this.store.listRecords(personId)
    const recentDays = Number(this.settings()?.memory?.alertRecentDays) > 0 ? Number(this.settings().memory.alertRecentDays) : 14
    const alerts = evaluateRules(person, events, records, { recentDays }).alerts
    let state = await this.readState(personId)
    if ((state.analysis.status === 'pending' || state.analysis.status === 'running') && !this.hasActiveTask(personId)) {
      state = {
        ...state,
        analysis: { ...state.analysis, status: 'error', error: '上次评估被中断，请点击「重新评估」', updatedAt: localTimestamp() },
        updatedAt: localTimestamp(),
      }
      await this.writeState(personId, state)
    }
    return {
      analysis: state.analysis,
      alerts,
      hypotheses: state.hypotheses || [],
      summary: state.summary || '',
      questions: state.questions || [],
    }
  }

  /**
   * Debounce one background inference. Resolves after pending is persisted so
   * an immediate getState observes it; the model call continues in the background.
   */
  async schedule(personId, options = {}) {
    await this.memory.requirePerson(personId)
    const force = options?.force === true
    if (!this.inferenceEnabled()) {
      const current = await this.readState(personId)
      const next = {
        ...current,
        updatedAt: localTimestamp(),
        analysis: { ...current.analysis, status: 'idle', updatedAt: localTimestamp(), startedAt: null, error: null },
      }
      await this.writeState(personId, next)
      return await this.getState(personId)
    }
    if (this.running.has(personId)) {
      this.dirty.add(personId)
      return await this.getState(personId)
    }
    if (this.timers.has(personId)) {
      clearTimeout(this.timers.get(personId))
      this.timers.delete(personId)
    }
    const info = await this.evidenceData(personId)
    const current = await this.readState(personId)
    if (!force && current.analysis.status === 'done' && current.evidenceHash === info.hash && !this.dirty.has(personId)) {
      return await this.getState(personId)
    }
    const now = localTimestamp()
    const pending = {
      ...current,
      updatedAt: now,
      analysis: { ...current.analysis, status: 'pending', updatedAt: now, startedAt: null, error: null },
    }
    await this.writeState(personId, pending)
    const timer = setTimeout(() => {
      this.timers.delete(personId)
      void this.run(personId, { force }).catch(() => {})
    }, this.debounceMs())
    if (typeof timer.unref === 'function') timer.unref()
    this.timers.set(personId, timer)
    return await this.getState(personId)
  }

  /** Run the model once, persist done/error, and keep previous hypotheses on error. */
  async run(personId, options = {}) {
    if (this.running.has(personId)) {
      this.dirty.add(personId)
      return await this.running.get(personId)
    }
    const startedAt = localTimestamp()
    const controller = new AbortController()
    this.controllers.set(personId, controller)
    const task = (async () => {
      let state = await this.readState(personId)
      state = {
        ...state,
        updatedAt: startedAt,
        analysis: { ...state.analysis, status: 'running', startedAt, updatedAt: startedAt, error: null },
      }
      try {
        try { await this.writeState(personId, state) } catch {}
        if (!this.inferenceEnabled()) {
          const stopped = {
            ...state,
            updatedAt: localTimestamp(),
            analysis: { ...state.analysis, status: 'idle', updatedAt: localTimestamp(), startedAt: null, error: null },
          }
          await this.writeState(personId, stopped)
          return
        }
        const info = await this.evidenceData(personId)
        const recentDays = Number(this.settings()?.memory?.alertRecentDays) > 0 ? Number(this.settings().memory.alertRecentDays) : 14
        const alerts = evaluateRules(info.person, info.events, info.records, { recentDays }).alerts
        let model = state.analysis.model || ''
        try {
          const route = await this.advisor.resolveModel()
          if (route && route.provider && route.model) model = `${route.provider}/${route.model}`
        } catch {}
        const existing = await this.readState(personId)
        const { prompt, allowed } = this.buildEvidencePrompt(info.person, info.events, info.records, alerts, existing)
        const raw = await this.advisor.complete({
          system: SYSTEM_PROMPT,
          user: prompt,
          maxTokens: INFERENCE_MAX_TOKENS,
          signal: controller.signal,
          sessionId: `health-manager:${personId}:hypotheses`,
        })
        const parsed = parseModelJson(raw)
        if (parsed === undefined || parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('模型返回的内容不是有效 JSON 对象')
        }
        const merged = mergeResult(parsed, existing, allowed, model, this.maxHypotheses())
        const now = localTimestamp()
        const done = {
          ...existing,
          version: 1,
          personId,
          updatedAt: now,
          evidenceHash: info.hash,
          analysis: { status: 'done', startedAt, updatedAt: now, error: null, model },
          ...merged,
        }
        await this.writeState(personId, done)
      } catch (error) {
        const now = localTimestamp()
        const current = await this.readState(personId)
        const message = error instanceof Error ? error.message : String(error)
        const failed = {
          ...current,
          updatedAt: now,
          analysis: {
            ...current.analysis,
            status: 'error',
            startedAt,
            updatedAt: now,
            error: `风险评估暂时失败：${message}`.slice(0, 400),
          },
        }
        try { await this.writeState(personId, failed) } catch {}
      }
    })()
    this.running.set(personId, task)
    let shouldRerun = false
    try {
      await task
    } finally {
      this.running.delete(personId)
      this.controllers.delete(personId)
      shouldRerun = this.dirty.delete(personId)
    }
    if (shouldRerun) {
      try { await this.schedule(personId, { force: true }) } catch {}
    }
    return await this.readState(personId)
  }

  /** Force one immediate evaluation and wait for it to settle. */
  async refresh(personId, options = {}) {
    await this.memory.requirePerson(personId)
    if (this.timers.has(personId)) {
      clearTimeout(this.timers.get(personId))
      this.timers.delete(personId)
    }
    if (this.running.has(personId)) {
      try { await this.running.get(personId) } catch {}
    }
    if (this.timers.has(personId)) {
      clearTimeout(this.timers.get(personId))
      this.timers.delete(personId)
    }
    this.dirty.delete(personId)
    if (!this.inferenceEnabled()) {
      return await this.schedule(personId, { force: true })
    }
    await this.run(personId, { force: options?.force !== false })
    return await this.getState(personId)
  }

  /** Record user/clinician feedback and persist the resulting hypothesis status. */
  async feedback(personId, hypothesisId, feedback) {
    await this.memory.requirePerson(personId)
    const value = normalizeFeedbackValue(feedback)
    const status = FEEDBACK_STATUS[value]
    if (status === undefined) throw Object.assign(new Error('未知的反馈类型'), { statusCode: 400 })
    const state = await this.readState(personId)
    const target = (state.hypotheses || []).find((item) => item.id === String(hypothesisId))
    if (target === undefined) throw Object.assign(new Error('这条健康假设不存在或已被更新'), { statusCode: 404 })
    const now = localTimestamp()
    const hypotheses = state.hypotheses.map((item) => item.id === target.id
      ? { ...item, status, feedback: value, feedbackAt: now, updatedAt: now }
      : item)
    const next = { ...state, hypotheses, updatedAt: now }
    await this.writeState(personId, next)
    return await this.getState(personId)
  }

  /** Cancel timers and in-flight model calls on plugin unload. */
  dispose() {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    for (const controller of this.controllers.values()) {
      try { controller.abort(new Error('插件已卸载')) } catch {}
    }
    this.controllers.clear()
    this.dirty.clear()
  }
}

export { HYPOTHESES_FILE, SYSTEM_PROMPT, defaultState, mergeResult, FEEDBACK_STATUS }
