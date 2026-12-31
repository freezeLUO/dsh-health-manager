/**
 * Deep analysis (Agent mode) manager.
 *
 * Owns the per-person single active run, the global concurrency cap, the
 * independent DSH side-session lifecycle, hard budgets (steps / tool calls /
 * wall clock), trace persistence, cancellation, result validation hand-off
 * and stale detection. All model access goes through the Agent runtime; this
 * module never calls the LLM directly and never writes the fast-channel data
 * (health advices, hypotheses, feedback).
 */
import { randomUUID } from 'node:crypto'
import { localTimestamp } from './store.js'
import { DeepAnalysisStore, ANALYSIS_ID_PATTERN } from './deep-store.js'
import {
  DEEP_PROMPT_VERSION,
  buildDeepSnapshot,
  computeCurrentEvidenceHash,
} from './deep-snapshot.js'
import { SYSTEM_PROMPT, buildDeepPrompt } from './deep-validate.js'
import { registerDeepTools, DEEP_TOOL_NAMES } from './deep-tools.js'

/** Defaults for `settings.deepAnalysis` (see cordis.patch.yml). */
export const DEEP_ANALYSIS_DEFAULTS = Object.freeze({
  enabled: true,
  provider: '',
  model: '',
  // Generous safety ceilings for long background reviews. The model is told
  // these are ceilings, not targets: most reviews should submit far earlier.
  maxSteps: 30,
  maxToolCalls: 80,
  timeLimitMs: 1800000,
  softWarnMs: 1500000,
  toolTimeoutMs: 15000,
  maxToolOutputChars: 8000,
  maxToolOutputCharsTotal: 160000,
  // Deep analysis submits a large structured tool call, and reasoning-capable
  // models also spend output tokens on internal reasoning before that call.
  maxOutputTokens: 24000,
  // Explicit reasoning level keeps latency/cost predictable on routes such as
  // opencode-go/deepseek-v4.1-flash whose default thinking can exhaust the
  // output budget before a tool call is emitted. '' follows the adapter default.
  reasoningEffort: 'low',
  // Background etiquette: pause briefly between model steps, and let busy
  // foreground DSH agents finish before each subsequent step when possible.
  stepPacingMs: 1200,
  cooperateWithForeground: true,
  foregroundYieldMaxMs: 30000,
  foregroundQuietMs: 1500,
  maxRetained: 10,
  maxConcurrentRuns: 2,
})

/** System prompt section identity registered on each run's Agent scope. */
export const DEEP_PROMPT_SECTION = 'health-manager:deep-analysis'
/** Source kind carried by the initial UserMessage. */
export const DEEP_MESSAGE_SOURCE = 'health-manager-deep'
const PERSIST_THROTTLE_MS = 400
/** Slice for cancellable background waits so user stop/timeout is prompt. */
const BACKGROUND_WAIT_SLICE_MS = 200
const ALLOWED_TOOL_NAMES = new Set(DEEP_TOOL_NAMES)

/** Build an Error carrying an HTTP status code for the API envelope. */
function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode })
}

/** Deep clone plain JSON data. */
function clone(value) {
  if (value === undefined) return undefined
  return JSON.parse(JSON.stringify(value))
}

/** Bounded integer config value, falling back on invalid input. */
function intInRange(value, min, max, fallback) {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  const integer = Math.trunc(number)
  return integer >= min && integer <= max ? integer : fallback
}

/**
 * Read and bound `settings.deepAnalysis`. Invalid values fall back to the
 * defaults; no value is trusted as-is.
 * @param {object} settings whole plugin settings
 */
export function resolveDeepConfig(settings) {
  const raw = settings !== null && typeof settings === 'object' && settings.deepAnalysis !== null && typeof settings.deepAnalysis === 'object'
    ? settings.deepAnalysis
    : {}
  const timeLimitMs = intInRange(raw.timeLimitMs, 30000, 3600000, DEEP_ANALYSIS_DEFAULTS.timeLimitMs)
  const maxToolOutputChars = intInRange(raw.maxToolOutputChars, 1000, 12000, DEEP_ANALYSIS_DEFAULTS.maxToolOutputChars)
  let maxToolOutputCharsTotal = intInRange(raw.maxToolOutputCharsTotal, 4000, 500000, DEEP_ANALYSIS_DEFAULTS.maxToolOutputCharsTotal)
  if (maxToolOutputCharsTotal < maxToolOutputChars) maxToolOutputCharsTotal = maxToolOutputChars
  const softWarnFallback = Math.min(DEEP_ANALYSIS_DEFAULTS.softWarnMs, timeLimitMs)
  let softWarnMs = intInRange(raw.softWarnMs, 1000, timeLimitMs, softWarnFallback)
  if (softWarnMs > timeLimitMs) softWarnMs = timeLimitMs
  return {
    enabled: raw.enabled !== false,
    provider: typeof raw.provider === 'string' ? raw.provider.trim() : '',
    model: typeof raw.model === 'string' ? raw.model.trim() : '',
    maxSteps: intInRange(raw.maxSteps, 2, 60, DEEP_ANALYSIS_DEFAULTS.maxSteps),
    maxToolCalls: intInRange(raw.maxToolCalls, 1, 200, DEEP_ANALYSIS_DEFAULTS.maxToolCalls),
    timeLimitMs,
    softWarnMs,
    toolTimeoutMs: intInRange(raw.toolTimeoutMs, 1000, 60000, DEEP_ANALYSIS_DEFAULTS.toolTimeoutMs),
    maxToolOutputChars,
    maxToolOutputCharsTotal,
    maxOutputTokens: intInRange(raw.maxOutputTokens, 1000, 64000, DEEP_ANALYSIS_DEFAULTS.maxOutputTokens),
    reasoningEffort: normalizeReasoningEffort(raw.reasoningEffort),
    stepPacingMs: intInRange(raw.stepPacingMs, 0, 10000, DEEP_ANALYSIS_DEFAULTS.stepPacingMs),
    cooperateWithForeground: raw.cooperateWithForeground !== false,
    foregroundYieldMaxMs: intInRange(raw.foregroundYieldMaxMs, 0, 300000, DEEP_ANALYSIS_DEFAULTS.foregroundYieldMaxMs),
    foregroundQuietMs: intInRange(raw.foregroundQuietMs, 0, 30000, DEEP_ANALYSIS_DEFAULTS.foregroundQuietMs),
    maxRetained: intInRange(raw.maxRetained, 1, 50, DEEP_ANALYSIS_DEFAULTS.maxRetained),
    maxConcurrentRuns: intInRange(raw.maxConcurrentRuns, 1, 8, DEEP_ANALYSIS_DEFAULTS.maxConcurrentRuns),
  }
}

/**
 * Normalize `settings.deepAnalysis.reasoningEffort`. `undefined` keeps the
 * plugin default; an explicit empty string means "adapter default" and
 * suppresses the AgentOptions field. Provider-specific effort ids are passed
 * through as-is when they are short identifier-like strings.
 * @param {unknown} value raw configured value
 */
function normalizeReasoningEffort(value) {
  if (value === undefined || value === null) return DEEP_ANALYSIS_DEFAULTS.reasoningEffort
  if (typeof value !== 'string') return DEEP_ANALYSIS_DEFAULTS.reasoningEffort
  const text = value.trim()
  if (text === '') return ''
  return /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(text) ? text : DEEP_ANALYSIS_DEFAULTS.reasoningEffort
}

/**
 * Deterministic upgrade suggestion from the validated fast hypotheses state.
 * Emergency rule alerts are deliberately NOT counted here: they drive the
 * always-on top banner and must never be framed as “wait for deep analysis”.
 * @param {{hypothesesState?: object, records?: object[], events?: object[], alerts?: object[], snapshotStats?: object}} input
 * @returns {{recommended: boolean, reasons: {code: string, label: string, detail?: string}[]}}
 */
export function computeDeepSuggestion({ hypothesesState, records, events, alerts, snapshotStats } = {}) {
  const hypotheses = Array.isArray(hypothesesState?.hypotheses) ? hypothesesState.hypotheses : []
  const recordList = Array.isArray(records) ? records : []
  const eventList = Array.isArray(events) ? events : []
  const reasons = []
  const conflict = hypotheses.filter((item) => Array.isArray(item?.contradicting) && item.contradicting.length > 0)
  if (conflict.length > 0) reasons.push({ code: 'conflict', label: '存在相反证据', detail: `${conflict.length} 条假设有反证` })
  const urgent = hypotheses.filter((item) => item?.urgency === 'urgent' && item?.confidence !== 'low')
  if (urgent.length >= 2) reasons.push({ code: 'multiple_urgent', label: `${urgent.length} 条需尽快评估` })
  const unsure = hypotheses.filter((item) => item?.urgency === 'insufficient' || (Array.isArray(item?.missingInfo) ? item.missingInfo.length : 0) > 0)
  const hasUnexplored = recordList.length > 12 || eventList.length > 45
    || recordList.some((record) => typeof record?.rawText === 'string' && record.rawText.length > 0)
    || recordList.some((record) => typeof record?.notes === 'string' && record.notes.length > 0)
  if (unsure.length > 0 && hasUnexplored) reasons.push({ code: 'insufficient', label: '信息不足，可核对完整资料' })
  const lowUrgent = hypotheses.filter((item) => item?.urgency === 'urgent' && item?.confidence === 'low')
  if (lowUrgent.length > 0) reasons.push({ code: 'low_confidence_urgent', label: '需尽快评估但证据偏弱' })
  return { recommended: reasons.length > 0, reasons: reasons.slice(0, 3) }
}

/** Normalize the requested focus. */
function normalizeFocus(focus) {
  if (focus === undefined || focus === null || focus === '') return 'all'
  if (focus === 'all' || focus === 'advice' || focus === 'hypotheses') return focus
  throw httpError(400, '无效的分析重点（focus 只支持 all、advice、hypotheses）')
}

/** Normalize the trigger/reason object persisted on the analysis. */
function normalizeTrigger(reason) {
  if (reason === undefined || reason === null) return { kind: 'manual' }
  if (typeof reason === 'string') {
    if (reason === 'manual') return { kind: 'manual' }
    if (reason === 'suggestion') return { kind: 'suggestion' }
    throw httpError(400, '无效的触发原因（reason.kind 只支持 manual 或 suggestion）')
  }
  if (typeof reason !== 'object' || Array.isArray(reason)) throw httpError(400, '无效的触发原因')
  if (reason.kind !== undefined && reason.kind !== 'manual' && reason.kind !== 'suggestion') {
    throw httpError(400, '无效的触发原因（reason.kind 只支持 manual 或 suggestion）')
  }
  if (reason.kind !== 'suggestion') return { kind: 'manual' }
  const reasons = []
  for (const item of Array.isArray(reason.reasons) ? reason.reasons.slice(0, 6) : []) {
    if (typeof item === 'string' && item.trim().length > 0) {
      reasons.push({ code: item.trim().slice(0, 40), label: item.trim().slice(0, 80) })
    } else if (item !== null && typeof item === 'object') {
      const code = String(item.code ?? '').trim().slice(0, 40)
      const label = String(item.label ?? '').trim().slice(0, 80) || code
      if (code.length > 0 || label.length > 0) reasons.push({ code, label })
    }
  }
  return { kind: 'suggestion', ...(reasons.length > 0 ? { reasons } : {}) }
}

/** Validate and normalize a start target against the live records. */
function normalizeTarget(target, records) {
  if (target === undefined || target === null) return { kind: 'person' }
  if (typeof target !== 'object' || Array.isArray(target)) throw httpError(400, '无效的分析目标')
  const kind = target.kind === undefined ? 'person' : target.kind
  if (kind === 'person') return { kind: 'person' }
  if (kind !== 'record') throw httpError(400, '无效的分析目标（target.kind 只支持 person 或 record）')
  const recordId = typeof target.recordId === 'string' ? target.recordId.trim() : ''
  if (recordId.length === 0) throw httpError(400, '记录级分析需要提供 target.recordId')
  const record = (Array.isArray(records) ? records : []).find((entry) => entry.id === recordId)
  if (record === undefined) throw httpError(400, `目标记录不存在：${recordId}`)
  return { kind: 'record', recordId: record.id }
}

/** Whether two persisted targets are the same analysis scope. */
function sameTarget(left, right) {
  const leftKind = left?.kind === 'record' ? 'record' : 'person'
  const rightKind = right?.kind === 'record' ? 'record' : 'person'
  if (leftKind !== rightKind) return false
  if (leftKind === 'person') return true
  return String(left?.recordId ?? '') === String(right?.recordId ?? '')
}

/** Deferred helper. */
function deferred() {
  let resolve
  const promise = new Promise((res) => { resolve = res })
  return { promise, resolve }
}

/** Safely derive a DSH-safe independent session id from the analysis id. */
function sessionIdFor(analysisId) {
  const candidate = `deep_${String(analysisId).replace(/^d_/, '')}`
  return /^[A-Za-z0-9_-]{6,128}$/.test(candidate) ? candidate : `deep_${randomUUID()}`
}

/** Build a concise summary object from a full analysis view. */
function summaryOfView(view) {
  const summary = {
    id: view.id,
    personId: view.personId,
    status: view.status,
    target: clone(view.target),
    focus: view.focus,
    trigger: clone(view.trigger),
    createdAt: view.createdAt,
  }
  for (const key of ['startedAt', 'finishedAt', 'durationMs', 'model', 'overallRiskLevel', 'summary']) {
    if (view[key] !== undefined) summary[key] = view[key]
  }
  summary.stale = view.stale === true
  if (view.staleReason !== undefined) summary.staleReason = view.staleReason
  summary.error = view.error ?? null
  if (view.resultSummary !== undefined) summary.resultSummary = view.resultSummary
  return summary
}

/** Classify a thrown Agent/model failure into a friendly error record. */
function classifyAgentFailure(error) {
  const raw = error instanceof Error ? error.message : String(error ?? '未知错误')
  const message = raw.slice(0, 300)
  if (/no provider\/model|no provider|没有可用的默认模型|未提供模型服务|模型服务|provider|model selection/i.test(message)) {
    return { code: 'DEEP_MODEL_UNAVAILABLE', message: `模型服务不可用或未正确配置：${message}。请检查模型设置后重试。`.slice(0, 500) }
  }
  if (/Agent 服务/i.test(message)) {
    return { code: 'DEEP_AGENTS_UNAVAILABLE', message: `${message}。请确认 Harness Agent 服务已启用后重试。`.slice(0, 500) }
  }
  return { code: 'DEEP_AGENT_ERROR', message: `深度分析运行失败：${message}。请稍后重试或更换模型。`.slice(0, 500) }
}

/**
 * Deep-analysis manager bound to one plugin instance.
 */
export class HealthDeepAnalysis {
  /**
   * @param {object} options
   * @param {import('./store.js').HealthStore} options.store
   * @param {import('./memory.js').HealthMemory|undefined} options.memory
   * @param {import('./inference.js').HealthInference|undefined} options.inference
   * @param {import('./llm.js').HealthAdvisor|object} [options.advisor]
   * @param {() => object} [options.config] returns whole plugin settings
   * @param {() => object|undefined} [options.getAgents] resolves `ctx.get('agents')` lazily
   * @param {() => Date} [options.now]
   * @param {typeof setTimeout} [options.setTimeout]
   * @param {typeof clearTimeout} [options.clearTimeout]
   * @param {object} [options.agents] injected fake agents service (tests)
   * @param {DeepAnalysisStore} [options.deepStore] injected store (tests)
   */
  constructor(options = {}) {
    this.store = options.store
    this.memory = options.memory
    this.inference = options.inference
    this.advisor = options.advisor
    this.config = typeof options.config === 'function' ? options.config : () => ({})
    this.getAgents = typeof options.getAgents === 'function' ? options.getAgents : () => undefined
    this.now = typeof options.now === 'function' ? options.now : () => new Date()
    this.setTimeout = typeof options.setTimeout === 'function' ? options.setTimeout : setTimeout
    this.clearTimeout = typeof options.clearTimeout === 'function' ? options.clearTimeout : clearTimeout
    if (options.agents !== undefined) {
      const injected = options.agents
      this.getAgents = () => injected
    }
    if (options.deepStore instanceof DeepAnalysisStore) {
      this.deepStore = options.deepStore
    } else if (this.store !== undefined && typeof this.store.dataDir === 'string') {
      this.deepStore = new DeepAnalysisStore(this.store.dataDir)
    } else {
      throw new Error('深度分析缺少数据目录（store.dataDir）')
    }
    /** @type {Map<string, object>} active runs keyed by personId (single active per member) */
    this.activeRuns = new Map()
    /** @type {Map<string, Promise<void>>} per-person start serialization */
    this.startLocks = new Map()
    /** Monotonic process-local run sequence (orders runs created in the same second). */
    this.runSeq = 0
    this.disposed = false
  }

  /** Current plugin settings object. */
  settings() {
    const value = this.config()
    return value !== null && typeof value === 'object' ? value : {}
  }

  /** Bounded deep-analysis config. */
  deepSettings() {
    return resolveDeepConfig(this.settings())
  }

  /** Injected clock as a valid Date. */
  nowDate() {
    const value = this.now()
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? new Date() : date
  }

  /** Injected clock in milliseconds. */
  nowMs() {
    return this.nowDate().getTime()
  }

  /** Format milliseconds as local timestamp. */
  timestamp(ms) {
    return localTimestamp(new Date(ms))
  }

  /** Ensure a usable member id argument. */
  requirePersonInput(personId) {
    if (typeof personId !== 'string' || personId.length === 0) throw httpError(400, '缺少成员参数')
    return personId
  }

  /** Active analysis ids for one person (for store recovery). */
  activeIdsFor(personId, extra = []) {
    const ids = new Set(Array.isArray(extra) ? extra.map(String) : [])
    const run = this.activeRuns.get(personId)
    if (run !== undefined) ids.add(run.id)
    return Array.from(ids)
  }

  /** Resolve which provider/model a run would use, or throw 503. */
  async resolveRoute(cfg = this.deepSettings()) {
    if (typeof cfg.provider === 'string' && cfg.provider.length > 0 && typeof cfg.model === 'string' && cfg.model.length > 0) {
      return { provider: cfg.provider, model: cfg.model }
    }
    const advisor = this.advisor
    if (advisor === undefined || advisor === null || typeof advisor.resolveModel !== 'function') {
      throw httpError(503, '当前 Harness 未提供模型服务，无法确定深度分析使用的模型')
    }
    let route
    try {
      route = await advisor.resolveModel()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw httpError(503, `模型服务不可用：${message}`)
    }
    if (route === null || typeof route !== 'object' || typeof route.provider !== 'string' || route.provider.length === 0 || typeof route.model !== 'string' || route.model.length === 0) {
      throw httpError(503, '没有可用的默认模型，请在模型设置中选择一个模型')
    }
    return { provider: route.provider, model: route.model }
  }

  /**
   * Feature availability. Never throws; `state` surfaces the reason and still
   * computes the suggestion when possible.
   * @returns {Promise<{available: boolean, unavailableReason?: string}>}
   */
  async available() {
    if (this.disposed) return { available: false, unavailableReason: '插件正在卸载或已卸载，暂时无法开始新的深度分析' }
    const cfg = this.deepSettings()
    if (!cfg.enabled) return { available: false, unavailableReason: '深度分析已在设置中关闭（deepAnalysis.enabled=false）' }
    let agents
    try {
      agents = this.getAgents()
    } catch {
      agents = undefined
    }
    if (agents === undefined || agents === null || typeof agents.create !== 'function') {
      return { available: false, unavailableReason: '当前 Harness 未提供 Agent 服务（agents），无法启动深度分析' }
    }
    try {
      await this.resolveRoute(cfg)
    } catch (error) {
      return { available: false, unavailableReason: error instanceof Error ? error.message : String(error) }
    }
    return { available: true }
  }

  /**
   * Suggestion computed from the fast hypotheses state + live records/events.
   * @param {string} personId
   * @param {{records?: object[], events?: object[], hypothesesState?: object, alerts?: object[]}} [context]
   */
  async computeSuggestion(personId, context = {}) {
    let records = context.records
    let events = context.events
    let hypothesesState = context.hypothesesState
    if (records === undefined) {
      try { records = await this.store.listRecords(personId) } catch { records = [] }
    }
    if (events === undefined) {
      try {
        events = this.memory !== undefined && this.memory !== null && typeof this.memory.activeEvents === 'function'
          ? await this.memory.activeEvents(personId)
          : []
      } catch {
        events = []
      }
    }
    if (hypothesesState === undefined) {
      if (this.inference !== undefined && this.inference !== null && typeof this.inference.getState === 'function') {
        try { hypothesesState = await this.inference.getState(personId) } catch { hypothesesState = { hypotheses: [] } }
      } else {
        hypothesesState = { hypotheses: [] }
      }
    }
    return computeDeepSuggestion({
      hypothesesState,
      records: Array.isArray(records) ? records : [],
      events: Array.isArray(events) ? events : [],
      alerts: context.alerts ?? hypothesesState?.alerts ?? [],
    })
  }

  /** Serialize starts per member so concurrent requests share one run. */
  async withStartLock(personId, task) {
    const previous = this.startLocks.get(personId) ?? Promise.resolve()
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const tail = previous.then(() => gate, () => gate)
    this.startLocks.set(personId, tail)
    try {
      await previous.catch(() => {})
      return await task()
    } finally {
      release()
      if (this.startLocks.get(personId) === tail) this.startLocks.delete(personId)
    }
  }

  /* ------------------------------------------------------------------ */
  /* Views                                                               */
  /* ------------------------------------------------------------------ */

  /** Live view for an active run, merging in-memory trace/progress. */
  activeView(run) {
    const elapsed = Math.min(run.cfg.timeLimitMs, Math.max(0, this.nowMs() - run.startedAtMs))
    const base = run.baseRecord ?? {}
    return {
      id: run.id,
      personId: run.personId,
      status: 'running',
      target: clone(run.target),
      focus: run.focus,
      trigger: clone(run.trigger),
      createdAt: run.createdAt,
      startedAt: base.startedAt ?? run.createdAt,
      model: clone(run.route),
      stale: false,
      sessionId: run.sessionId,
      promptVersion: DEEP_PROMPT_VERSION,
      evidence: clone(base.evidence ?? { hash: run.snapshot.hash, snapshotAt: run.snapshot.builtAt, recordCount: run.snapshot.stats.recordCount, eventCount: run.snapshot.stats.eventCount }),
      budget: clone(base.budget ?? { maxSteps: run.cfg.maxSteps, maxToolCalls: run.cfg.maxToolCalls, timeLimitMs: run.cfg.timeLimitMs, maxOutputTokens: run.cfg.maxOutputTokens }),
      progress: {
        steps: Number(run.state.steps) || 0,
        toolCalls: Number(run.state.toolCalls) || 0,
        elapsedMs: elapsed,
        maxSteps: run.cfg.maxSteps,
        maxToolCalls: run.cfg.maxToolCalls,
        timeLimitMs: run.cfg.timeLimitMs,
        softWarnMs: run.cfg.softWarnMs,
      },
      trace: clone(run.trace),
      result: null,
      error: null,
    }
  }

  /** Staleness of one persisted record (only done results can be stale). */
  async staleInfo(personId, record, cache) {
    if (record.status !== 'done') return { stale: false }
    const target = record.target?.kind === 'record' ? record.target : { kind: 'person' }
    const key = target.kind === 'record' ? `record:${target.recordId}` : 'person'
    // Cache only the live evidence fact (current hash / deleted target) per
    // target; each result compares that fact with its own saved evidence hash.
    let live = cache !== undefined ? cache.get(key) : undefined
    if (live === undefined) {
      if (target.kind === 'record') {
        const records = await this.store.listRecords(personId)
        const targetRecord = records.find((entry) => entry.id === target.recordId)
        if (targetRecord === undefined) {
          live = { deleted: true }
        } else {
          let liveHash = ''
          try {
            liveHash = await computeCurrentEvidenceHash({ store: this.store, memory: this.memory, personId, cutoffDate: targetRecord.date })
          } catch {
            liveHash = ''
          }
          live = { hash: liveHash }
        }
      } else {
        let liveHash = ''
        try {
          liveHash = await computeCurrentEvidenceHash({ store: this.store, memory: this.memory, personId })
        } catch {
          liveHash = ''
        }
        live = { hash: liveHash }
      }
      if (cache !== undefined) cache.set(key, live)
    }
    if (live.deleted === true) return { stale: true, staleReason: 'record_deleted' }
    return live.hash === record.evidence?.hash ? { stale: false } : { stale: true, staleReason: 'evidence_changed' }
  }

  /** Full AnalysisView from one persisted record. */
  async storedView(personId, record, cache) {
    const info = await this.staleInfo(personId, record, cache)
    const result = record.result ?? null
    const budget = record.budget !== null && typeof record.budget === 'object'
      ? record.budget
      : { maxSteps: DEEP_ANALYSIS_DEFAULTS.maxSteps, maxToolCalls: DEEP_ANALYSIS_DEFAULTS.maxToolCalls, timeLimitMs: DEEP_ANALYSIS_DEFAULTS.timeLimitMs }
    const timeLimitMs = Number(budget.timeLimitMs) || DEEP_ANALYSIS_DEFAULTS.timeLimitMs
    const storedProgress = record.progress !== null && typeof record.progress === 'object' ? record.progress : {}
    const durationMs = Number.isFinite(record.durationMs) ? record.durationMs : undefined
    const progress = {
      steps: Number(storedProgress.steps) || 0,
      toolCalls: Number(storedProgress.toolCalls) || 0,
      elapsedMs: Number.isFinite(storedProgress.elapsedMs) ? storedProgress.elapsedMs : (durationMs ?? 0),
      maxSteps: Number(storedProgress.maxSteps) || (Number(budget.maxSteps) || DEEP_ANALYSIS_DEFAULTS.maxSteps),
      maxToolCalls: Number(storedProgress.maxToolCalls) || (Number(budget.maxToolCalls) || DEEP_ANALYSIS_DEFAULTS.maxToolCalls),
      timeLimitMs: Number(storedProgress.timeLimitMs) || timeLimitMs,
      softWarnMs: Number.isFinite(storedProgress.softWarnMs) ? storedProgress.softWarnMs : Math.min(DEEP_ANALYSIS_DEFAULTS.softWarnMs, timeLimitMs),
    }
    const overallRiskLevel = record.overallRiskLevel ?? result?.overallRiskLevel
    const summary = record.summary ?? result?.summary
    const resultSummary = record.resultSummary ?? result?.summary
    const view = {
      id: record.id,
      personId: record.personId,
      status: record.status,
      target: clone(record.target ?? { kind: 'person' }),
      focus: record.focus ?? 'all',
      trigger: clone(record.trigger ?? { kind: 'manual' }),
      createdAt: record.createdAt,
    }
    if (typeof record.startedAt === 'string') view.startedAt = record.startedAt
    if (typeof record.finishedAt === 'string') view.finishedAt = record.finishedAt
    if (durationMs !== undefined) view.durationMs = durationMs
    view.model = clone(record.model ?? { provider: '', model: '' })
    view.stale = info.stale === true
    if (info.staleReason !== undefined) view.staleReason = info.staleReason
    if (typeof overallRiskLevel === 'string') view.overallRiskLevel = overallRiskLevel
    if (typeof summary === 'string' && summary.length > 0) view.summary = summary
    if (typeof resultSummary === 'string' && resultSummary.length > 0) view.resultSummary = resultSummary
    view.error = record.error ?? null
    view.sessionId = record.sessionId
    view.promptVersion = Number.isInteger(record.promptVersion) ? record.promptVersion : DEEP_PROMPT_VERSION
    view.evidence = clone(record.evidence ?? { hash: '', snapshotAt: record.createdAt, recordCount: 0, eventCount: 0 })
    view.budget = clone(budget)
    view.progress = progress
    view.trace = Array.isArray(record.trace) ? clone(record.trace) : []
    view.result = result === null ? null : clone(result)
    if (record.validation !== undefined) view.validation = clone(record.validation)
    if (record.overlap !== undefined) view.overlap = clone(record.overlap)
    return view
  }

  /* ------------------------------------------------------------------ */
  /* Public operations                                                   */
  /* ------------------------------------------------------------------ */

  /**
   * Read the member's deep-analysis state: availability (never throws when the
   * feature is unavailable), suggestion, live active view, latest terminal
   * analysis and the newest-first history summaries with staleness.
   */
  async state(personId) {
    const safePersonId = this.requirePersonInput(personId)
    const person = await this.store.getPerson(safePersonId)
    if (person === undefined) throw httpError(404, '成员不存在')
    const activeRun = this.activeRuns.get(safePersonId)
    const activeIds = activeRun !== undefined ? [activeRun.id] : []
    try { await this.deepStore.recoverInterrupted(safePersonId, activeIds) } catch {}
    const availability = await this.available()
    let model = null
    try { model = await this.resolveRoute(this.deepSettings()) } catch { model = null }
    let suggestion = { recommended: false, reasons: [] }
    try { suggestion = await this.computeSuggestion(safePersonId) } catch { suggestion = { recommended: false, reasons: [] } }
    let records = []
    try { records = await this.deepStore.list(safePersonId, { full: true, activeIds }) } catch { records = [] }
    const cache = new Map()
    const views = []
    for (const record of records) {
      try { views.push(await this.storedView(safePersonId, record, cache)) } catch {}
    }
    let active = null
    if (activeRun !== undefined) {
      active = this.activeView(activeRun)
      const index = views.findIndex((view) => view.id === activeRun.id)
      if (index >= 0) views[index] = active
      else views.unshift(active)
    }
    const latest = views.find((view) => view.status !== 'running') ?? null
    const history = views.map((view) => summaryOfView(view))
    return {
      available: availability.available,
      ...(availability.available ? {} : { unavailableReason: availability.unavailableReason }),
      model,
      suggestion,
      active,
      latest,
      history,
    }
  }

  /**
   * Start a run (or reuse the person's active run / current done result).
   * Resolves as soon as the running record is persisted and the Agent launch
   * is kicked off; the run itself continues in the background.
   */
  async start(personId, options = {}) {
    const safePersonId = this.requirePersonInput(personId)
    const opts = options !== null && typeof options === 'object' ? options : {}
    return await this.withStartLock(safePersonId, async () => {
      if (this.disposed) throw httpError(503, '插件正在卸载，无法开始新的深度分析')
      const person = await this.store.getPerson(safePersonId)
      if (person === undefined) throw httpError(404, '成员不存在')
      const activeRun = this.activeRuns.get(safePersonId)
      if (activeRun !== undefined) return { analysis: this.activeView(activeRun), started: false }
      const focus = normalizeFocus(opts.focus)
      const trigger = normalizeTrigger(opts.reason)
      const liveRecords = await this.store.listRecords(safePersonId)
      const target = normalizeTarget(opts.target, liveRecords)
      // 1) Reuse a done result for the same scope + current evidence hash (cheap
      //    check before resolving a model or building a full snapshot).
      const liveHash = target.kind === 'record'
        ? await computeCurrentEvidenceHash({ store: this.store, memory: this.memory, personId: safePersonId, cutoffDate: liveRecords.find((record) => record.id === target.recordId).date })
        : await computeCurrentEvidenceHash({ store: this.store, memory: this.memory, personId: safePersonId })
      if (opts.force !== true) {
        const reused = await this.findReusableResult(safePersonId, target, liveHash)
        if (reused !== undefined) return { analysis: await this.storedView(safePersonId, reused, new Map()), started: false }
      }
      // 2) Availability + route.
      const availability = await this.available()
      if (!availability.available) throw httpError(503, `深度分析暂不可用：${availability.unavailableReason}`)
      const cfg = this.deepSettings()
      const route = await this.resolveRoute(cfg)
      if (this.activeRuns.size >= cfg.maxConcurrentRuns) {
        throw httpError(429, `同时进行的深度分析已达上限（${cfg.maxConcurrentRuns} 个），请稍后再试或等待当前分析完成`)
      }
      // 3) Frozen snapshot.
      const snapshotStartMs = this.nowMs()
      const snapshot = await buildDeepSnapshot({
        store: this.store,
        memory: this.memory,
        inference: this.inference,
        personId: safePersonId,
        target,
        now: this.nowDate(),
      })
      const snapshotDurationMs = Math.max(0, this.nowMs() - snapshotStartMs)
      if (opts.force !== true) {
        const reused = await this.findReusableResult(safePersonId, target, snapshot.hash)
        if (reused !== undefined) return { analysis: await this.storedView(safePersonId, reused, new Map()), started: false }
      }
      if (this.activeRuns.size >= cfg.maxConcurrentRuns) {
        throw httpError(429, `同时进行的深度分析已达上限（${cfg.maxConcurrentRuns} 个），请稍后再试或等待当前分析完成`)
      }
      if (this.disposed) throw httpError(503, '插件正在卸载，无法开始新的深度分析')
      // 4) Persist the running record, then launch in the background.
      const nowMs = this.nowMs()
      const createdAt = this.timestamp(nowMs)
      this.runSeq = (Number(this.runSeq) || 0) + 1
      const orderSeq = this.runSeq
      const id = `d_${randomUUID().replace(/-/g, '').slice(0, 10)}`
      const sessionId = sessionIdFor(id)
      const evidence = {
        hash: snapshot.hash,
        ...(snapshot.targetDate !== undefined ? { targetDate: snapshot.targetDate } : {}),
        snapshotAt: snapshot.builtAt,
        recordCount: snapshot.stats.recordCount,
        eventCount: snapshot.stats.eventCount,
        sources: clone(snapshot.sources),
      }
      const budget = { maxSteps: cfg.maxSteps, maxToolCalls: cfg.maxToolCalls, timeLimitMs: cfg.timeLimitMs, maxOutputTokens: cfg.maxOutputTokens }
      const progress = {
        steps: 0,
        toolCalls: 0,
        elapsedMs: 0,
        maxSteps: cfg.maxSteps,
        maxToolCalls: cfg.maxToolCalls,
        timeLimitMs: cfg.timeLimitMs,
        softWarnMs: cfg.softWarnMs,
      }
      const trace = [{
        type: 'snapshot',
        at: snapshot.builtAt,
        durationMs: snapshotDurationMs,
        summary: `记录 ${snapshot.stats.recordCount} 条 · 记忆 ${snapshot.stats.eventCount} 条`,
      }]
      const requestedRecord = {
        version: 1,
        id,
        personId: safePersonId,
        status: 'running',
        target,
        focus,
        trigger,
        createdAt,
        orderMs: nowMs,
        orderSeq,
        startedAt: createdAt,
        model: route,
        sessionId,
        promptVersion: DEEP_PROMPT_VERSION,
        evidence,
        budget,
        progress,
        trace,
        result: null,
        error: null,
      }
      let stored
      try {
        stored = await this.deepStore.create(safePersonId, requestedRecord)
      } catch (error) {
        if (error?.statusCode === 409) throw httpError(500, '无法分配分析记录，请重试')
        throw error
      }
      // Final atomic check right before registering the active run.
      if (this.activeRuns.size >= cfg.maxConcurrentRuns) {
        try { await this.deepStore.delete(safePersonId, stored.id) } catch {}
        throw httpError(429, `同时进行的深度分析已达上限（${cfg.maxConcurrentRuns} 个），请稍后再试或等待当前分析完成`)
      }
      const run = this.createRun({ stored, snapshot, cfg, route, sessionId, target, focus, trigger, startedAtMs: nowMs })
      this.activeRuns.set(safePersonId, run)
      run.timer = this.setTimeout(() => { this.handleRunTimeout(run) }, cfg.timeLimitMs)
      if (run.timer !== null && typeof run.timer === 'object' && typeof run.timer.unref === 'function') run.timer.unref()
      void this.launch(run).catch(() => {})
      return { analysis: this.activeView(run), started: true }
    })
  }

  /** Find the newest done record matching scope + evidence hash. */
  async findReusableResult(personId, target, hash) {
    if (typeof hash !== 'string' || hash.length === 0) return undefined
    let records = []
    try {
      records = await this.deepStore.list(personId, { full: true, activeIds: this.activeIdsFor(personId) })
    } catch {
      return undefined
    }
    return records.find((record) => record.status === 'done' && sameTarget(record.target, target) && record.evidence?.hash === hash)
  }

  /** Build the in-memory active run object. */
  createRun({ stored, snapshot, cfg, route, sessionId, target, focus, trigger, startedAtMs }) {
    const finished = deferred()
    const state = {
      steps: 0,
      toolCalls: 0,
      totalOutputChars: 0,
      submitCalls: 0,
      submitted: false,
      resultDraft: null,
      errors: [],
      output: [],
      trace: [],
      currentStep: 0,
      lastErrors: [],
    }
    const run = {
      id: stored.id,
      personId: stored.personId,
      target: clone(target),
      focus,
      trigger: clone(trigger),
      cfg,
      route: clone(route),
      sessionId,
      snapshot,
      baseRecord: clone(stored),
      trace: clone(stored.trace),
      state,
      status: 'running',
      terminal: false,
      startedAtMs,
      createdAt: stored.createdAt,
      finishedAtMs: null,
      durationMs: null,
      userCancelled: false,
      timedOut: false,
      stopKind: null,
      stopRequested: false,
      submitStop: false,
      currentStep: 0,
      currentStepAtMs: startedAtMs,
      stepEntries: new Map(),
      stepStarts: new Map(),
      timer: null,
      handle: null,
      agentCtx: null,
      disposeTools: null,
      persistChain: Promise.resolve(),
      lastPersistAtMs: 0,
      finalPatch: null,
      finished: finished.promise,
      resolveFinished: finished.resolve,
    }
    run.state.trace = run.trace
    return run
  }

  /** Schedule one running-state persist (serialized, throttled, errors swallowed). */
  scheduleRunningPersist(run, force = false) {
    if (run.terminal) return
    const realNow = Date.now()
    if (!force && run.lastPersistAtMs > 0 && realNow - run.lastPersistAtMs < PERSIST_THROTTLE_MS) return
    run.lastPersistAtMs = realNow
    const traceSnapshot = clone(run.trace)
    const elapsed = Math.min(run.cfg.timeLimitMs, Math.max(0, this.nowMs() - run.startedAtMs))
    const progressSnapshot = {
      steps: Number(run.state.steps) || 0,
      toolCalls: Number(run.state.toolCalls) || 0,
      elapsedMs: elapsed,
      maxSteps: run.cfg.maxSteps,
      maxToolCalls: run.cfg.maxToolCalls,
      timeLimitMs: run.cfg.timeLimitMs,
      softWarnMs: run.cfg.softWarnMs,
    }
    run.persistChain = run.persistChain.then(async () => {
      try {
        if (run.terminal) return
        await this.deepStore.update(run.personId, run.id, { trace: traceSnapshot, progress: progressSnapshot })
      } catch {}
    }).catch(() => {})
  }

  /** Queue one persistence task behind earlier writes for this run. */
  enqueuePersist(run, task) {
    run.persistChain = run.persistChain.then(async () => {
      try { await task() } catch {}
    }).catch(() => {})
    return run.persistChain
  }

  /** Step-close helper: set duration + summary on an open step trace entry. */
  closeStepEntry(run, step, nowMs) {
    const entry = run.stepEntries.get(step)
    if (entry === undefined || entry.durationMs !== undefined) return
    const startedMs = run.stepStarts.get(step) ?? run.currentStepAtMs
    entry.durationMs = Math.max(0, nowMs - startedMs)
    if (entry.summary === undefined) {
      const tools = Array.isArray(entry.tools) ? entry.tools : []
      const submit = tools.find((tool) => tool?.name === 'submit_deep_analysis')
      if (submit !== undefined) entry.summary = submit.status === 'ok' ? '提交分析结果' : '提交未通过校验'
      else if (tools.length === 0) entry.summary = '模型响应'
      else entry.summary = `调用 ${tools.length} 个工具`
    }
  }

  /** Close every still-open step entry (at next step start or run finish). */
  closeOpenSteps(run, nowMs) {
    for (const step of run.stepEntries.keys()) this.closeStepEntry(run, step, nowMs)
  }

  /** Record a newly accepted model step in the trace. */
  beginStep(run, step) {
    const nowMs = this.nowMs()
    if (run.stepEntries.has(step)) {
      run.currentStep = step
      run.state.currentStep = step
      return
    }
    // Close the previous step's duration before opening the next one.
    for (const previous of run.stepEntries.keys()) this.closeStepEntry(run, previous, nowMs)
    const entry = { type: 'step', step, at: this.timestamp(nowMs), tools: [] }
    run.trace.push(entry)
    run.stepEntries.set(step, entry)
    run.stepStarts.set(step, nowMs)
    run.currentStep = step
    run.currentStepAtMs = nowMs
    run.state.currentStep = step
    run.state.steps = Math.max(Number(run.state.steps) || 0, step)
    this.scheduleRunningPersist(run, true)
  }

  /** Trace hooks handed to the tool wrappers. */
  createToolHooks(run) {
    return {
      onToolStart: (entry) => {
        if (run.terminal) return
        let stepEntry = run.stepEntries.get(run.currentStep)
        if (stepEntry === undefined) {
          const steps = run.trace.filter((item) => item.type === 'step')
          stepEntry = steps.at(-1)
        }
        if (stepEntry !== undefined) {
          if (!Array.isArray(stepEntry.tools)) stepEntry.tools = []
          if (!stepEntry.tools.includes(entry)) stepEntry.tools.push(entry)
        }
      },
      onToolEnd: () => {
        if (run.terminal) return
        this.scheduleRunningPersist(run, false)
      },
    }
  }

  /** Cancel the run's Agent with one DSH cause. */
  cancelAgent(run, cause, payloadAgent) {
    const candidate = payloadAgent !== undefined && payloadAgent !== null && typeof payloadAgent.cancel === 'function'
      ? payloadAgent
      : run.handle?.agent
    try {
      if (candidate !== undefined && candidate !== null && typeof candidate.cancel === 'function') candidate.cancel(cause)
    } catch {}
  }

  /** Whether this run has been stopped, timed out, cancelled, or unloaded. */
  runStopped(run) {
    return Boolean(run.terminal || run.stopRequested || run.userCancelled || run.timedOut || this.disposed)
  }

  /**
   * Cancellable background wait. Uses the injected timer and works in short
   * slices so a user stop, timeout or unload is observed promptly.
   * @returns {Promise<boolean>} false when the run stopped while waiting
   */
  async waitRun(run, ms) {
    let remaining = Math.max(0, Number(ms) || 0)
    while (remaining > 0) {
      if (this.runStopped(run)) return false
      const slice = Math.min(remaining, BACKGROUND_WAIT_SLICE_MS)
      await new Promise((resolve) => { this.setTimeout(resolve, slice) })
      remaining -= slice
    }
    return !this.runStopped(run)
  }

  /**
   * True when any live DSH Agent other than this run / other deep runs is busy.
   * Busy foreground chats (including subagents and side sessions) make the deep
   * Agent yield between steps so it does not compete with active user work.
   * @param {unknown} list snapshot returned by `ctx.agents.list()`
   */
  hasForegroundActivity(list, run) {
    if (!Array.isArray(list)) return false
    const deepSessions = new Set()
    if (typeof run.sessionId === 'string') deepSessions.add(run.sessionId)
    for (const active of this.activeRuns.values()) {
      if (active !== null && typeof active === 'object' && typeof active.sessionId === 'string') deepSessions.add(active.sessionId)
    }
    for (const agent of list) {
      if (agent === null || typeof agent !== 'object' || agent.status !== 'running') continue
      if (agent === run.handle?.agent) continue
      const id = typeof agent.id === 'string' ? agent.id : ''
      if (id.length > 0 && (deepSessions.has(id) || id.startsWith('deep_'))) continue
      return true
    }
    return false
  }

  /**
   * Cooperative background scheduling: if another live agent is running when
   * the deep Agent is about to start its next model step, wait for a quiet
   * window (up to `foregroundYieldMaxMs` per step). When nothing else is busy,
   * return immediately; when the registry is unavailable (tests), skip.
   */
  async waitForForegroundQuiet(run) {
    const cfg = run.cfg
    if (!cfg.cooperateWithForeground || !(cfg.foregroundYieldMaxMs > 0)) return
    let agents
    try { agents = this.getAgents() } catch { return }
    if (agents === undefined || agents === null || typeof agents.list !== 'function') return
    const started = this.nowMs()
    let quietSince = null
    let sawBusy = false
    while (!this.runStopped(run)) {
      let list
      try { list = agents.list() } catch { return }
      const busy = this.hasForegroundActivity(list, run)
      const now = this.nowMs()
      if (busy) {
        sawBusy = true
        quietSince = null
      } else if (!sawBusy) {
        return
      } else {
        if (quietSince === null) quietSince = now
        if (now - quietSince >= cfg.foregroundQuietMs) return
      }
      const elapsed = now - started
      if (elapsed >= cfg.foregroundYieldMaxMs) return
      let sleepMs = Math.min(350, cfg.foregroundYieldMaxMs - elapsed)
      if (quietSince !== null) sleepMs = Math.min(sleepMs, Math.max(1, cfg.foregroundQuietMs - (now - quietSince)))
      await this.waitRun(run, Math.max(1, sleepMs))
    }
  }

  /** Enforce step budget, background pacing + stop-after-submit in `agent/pre-step`. */
  async handlePreStep(run, payload, next) {
    if (run.terminal || run.stopRequested || run.userCancelled) return { kind: 'reject' }
    if (run.state.submitted) {
      run.submitStop = true
      this.cancelAgent(run, { kind: 'hook', reason: 'deep-submitted' }, payload?.agent)
      return { kind: 'reject' }
    }
    const rawStep = Number(payload?.step)
    const step = Number.isFinite(rawStep) && rawStep >= 1 ? Math.trunc(rawStep) : (Number(run.state.steps) || 0) + 1
    if (step > run.cfg.maxSteps) {
      run.stopKind = 'step-limit'
      run.stopRequested = true
      this.cancelAgent(run, { kind: 'hook', reason: 'deep-step-limit' }, payload?.agent)
      return { kind: 'reject' }
    }
    // Background etiquette between steps: a short pause plus yielding to busy
    // foreground agents. The first step starts immediately after the user's
    // confirmation; later steps are low priority. All waiting stays within the
    // wall-clock budget and is interrupted by stop/cancel/timeout/unload.
    if (step > 1) {
      if (run.cfg.stepPacingMs > 0) {
        const paced = await this.waitRun(run, run.cfg.stepPacingMs)
        if (!paced || this.runStopped(run)) return { kind: 'reject' }
      }
      await this.waitForForegroundQuiet(run)
      if (this.runStopped(run)) return { kind: 'reject' }
    }
    this.beginStep(run, step)
    return await next()
  }

  /** Wall-clock timeout handler. */
  handleRunTimeout(run) {
    if (run.terminal || run.stopRequested || run.userCancelled || run.state.submitted) return
    run.timedOut = true
    run.stopKind = 'timeout'
    run.stopRequested = true
    this.cancelAgent(run, { kind: 'hook', reason: 'deep-time-limit' })
  }

  /**
   * Launch the independent side session and run it to completion. Always
   * finalizes (persists terminal status, disposes handle, clears active map).
   */
  async launch(run) {
    let failure = null
    try {
      if (this.disposed) {
        run.stopKind = run.stopKind ?? 'unload'
        run.stopRequested = true
      }
      if (run.stopRequested || run.userCancelled) return
      const agents = this.getAgents()
      if (agents === undefined || agents === null || typeof agents.create !== 'function') {
        throw new Error('当前 Harness 未提供 Agent 服务（agents）')
      }
      const handle = await agents.create({
        sessionId: run.sessionId,
        meta: { origin: 'side' },
        agentOptions: {
          provider: run.route.provider,
          model: run.route.model,
          maxTokens: run.cfg.maxOutputTokens,
          ...(run.cfg.reasoningEffort ? { reasoningEffort: run.cfg.reasoningEffort } : {}),
        },
        setup: async (agentCtx, agent) => {
          run.agentCtx = agentCtx
          if (run.stopRequested || run.terminal || this.disposed) return
          const tools = agentCtx?.tools
          if (tools === undefined || tools === null || typeof tools.register !== 'function') {
            throw new Error('Agent 作用域未提供工具注册能力（tools.register），无法装配只读工具')
          }
          if (typeof tools.restrict !== 'function') {
            throw new Error('Agent 作用域未提供工具隔离能力（tools.restrict），已中止分析')
          }
          tools.restrict({ allow: [] })
          if (typeof tools.guard === 'function') {
            tools.guard((exec) => {
              const name = typeof exec?.name === 'string' ? exec.name : ''
              if (ALLOWED_TOOL_NAMES.has(name)) return undefined
              return `深度分析仅允许调用内置只读分析工具（deep_* 与 submit_deep_analysis），禁止调用 ${name || '未知工具'}`
            })
          }
          const systemPrompt = agentCtx?.systemPrompt
          if (systemPrompt === undefined || systemPrompt === null || typeof systemPrompt.section !== 'function') {
            throw new Error('Agent 作用域未提供系统提示注册能力（systemPrompt.section），已中止分析')
          }
          systemPrompt.section({
            name: DEEP_PROMPT_SECTION,
            order: 0,
            text: SYSTEM_PROMPT,
            interpolate: false,
            complete: true,
          })
          run.disposeTools = registerDeepTools(agentCtx, {
            runId: run.id,
            personId: run.personId,
            snapshot: run.snapshot,
            state: run.state,
            cfg: { ...run.cfg, setTimeout: this.setTimeout, clearTimeout: this.clearTimeout },
            hooks: this.createToolHooks(run),
            model: `${run.route.provider}/${run.route.model}`,
            now: () => this.nowDate(),
          })
          if (typeof agentCtx.on === 'function') {
            agentCtx.on('agent/pre-step', async (payload, next) => this.handlePreStep(run, payload, next))
          } else {
            throw new Error('Agent 作用域未提供事件监听能力（on），无法强制预算')
          }
        },
      })
      run.handle = handle
      if (handle === undefined || handle === null || handle.agent === undefined || handle.agent === null || typeof handle.agent.followup !== 'function') {
        throw new Error('Agent 服务未返回有效的运行句柄')
      }
      if (run.stopRequested || run.userCancelled || this.disposed) return
      const prompt = buildDeepPrompt({
        snapshot: run.snapshot,
        focus: run.focus,
        trigger: run.trigger,
        budget: { ...run.cfg },
      })
      const message = {
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: prompt }],
        source: { kind: DEEP_MESSAGE_SOURCE },
      }
      const followResult = handle.agent.followup(message)
      if (followResult !== undefined && followResult !== null && typeof followResult.then === 'function') await followResult
      if (typeof handle.agent.whenIdle !== 'function') throw new Error('Agent 句柄缺少 whenIdle()，无法等待分析完成')
      await handle.agent.whenIdle()
    } catch (error) {
      failure = error
    } finally {
      await this.finalizeRun(run, failure)
    }
  }

  /** Compute overlap between the quick hypotheses evidence set and the deep citations. */
  computeOverlap(snapshot, result) {
    const quickSet = new Set()
    const quickHypotheses = Array.isArray(snapshot?.baseline?.hypothesesState?.hypotheses) ? snapshot.baseline.hypothesesState.hypotheses : []
    for (const hypothesis of quickHypotheses) {
      const items = [...(Array.isArray(hypothesis?.supporting) ? hypothesis.supporting : []), ...(Array.isArray(hypothesis?.contradicting) ? hypothesis.contradicting : [])]
      for (const item of items) {
        const id = typeof item === 'string' ? item : (item?.eventId ?? item?.id)
        if (typeof id === 'string' && id.length > 0) quickSet.add(id)
      }
    }
    const quickEvidenceIds = Array.from(quickSet).sort()
    const deepSet = new Set()
    for (const citation of Array.isArray(result?.citations) ? result.citations : []) {
      if (typeof citation?.eventId === 'string' && citation.eventId.length > 0) deepSet.add(citation.eventId)
    }
    let newEvidenceCount = 0
    for (const id of deepSet) if (!quickSet.has(id)) newEvidenceCount += 1
    return {
      quickEvidenceIds,
      newEvidenceCount,
      citedEvidenceCount: deepSet.size,
      quickCitedCount: quickSet.size,
    }
  }

  /** Decide the final status/result/error for a run that is winding down. */
  resolveOutcome(run, failure) {
    if (run.userCancelled) return { status: 'cancelled', result: null, error: null }
    const draft = run.state.submitted === true && run.state.resultDraft !== null && run.state.resultDraft !== undefined
      ? run.state.resultDraft
      : null
    if (draft !== null) {
      const citations = Array.isArray(draft.citations) ? draft.citations.length : 0
      return {
        status: 'done',
        result: draft,
        error: null,
        validation: { checked: true, citations, warnings: [] },
        overlap: this.computeOverlap(run.snapshot, draft),
      }
    }
    if (run.stopKind === 'evidence-deleted' || run.stopKind === 'person-deleted') return { status: 'cancelled', result: null, error: null }
    if (run.timedOut === true || run.stopKind === 'timeout') {
      return {
        status: 'error',
        result: null,
        error: {
          code: 'DEEP_TIMEOUT',
          message: `本次分析超过 ${run.cfg.timeLimitMs % 60000 === 0 ? `${run.cfg.timeLimitMs / 60000} 分钟` : `${Math.round(run.cfg.timeLimitMs / 1000)} 秒`}上限已停止，未生成有效结论。已有记录与快速建议不受影响，可重试或更换更快的模型。`,
        },
      }
    }
    if (run.stopKind === 'unload' || this.disposed) {
      return {
        status: 'error',
        result: null,
        error: { code: 'DEEP_UNLOADED', message: '插件已卸载或重载，本次分析已停止，未生成有效结论。请重新发起分析。' },
      }
    }
    if (run.stopKind === 'step-limit') {
      return {
        status: 'error',
        result: null,
        error: {
          code: 'DEEP_STEP_LIMIT',
          message: `已达到步数上限（${run.cfg.maxSteps} 步），未生成有效结论。可以重试，或换用更擅长工具调用的模型。`,
        },
      }
    }
    if (failure !== null && failure !== undefined) {
      const info = classifyAgentFailure(failure)
      return { status: 'error', result: null, error: info }
    }
    const failures = Array.isArray(run.state.errors) ? run.state.errors : []
    if (failures.length > 0) {
      const last = failures.at(-1)
      const lastErrors = Array.isArray(last?.errors) ? last.errors : []
      const detail = lastErrors.slice(0, 2).join('；')
      return {
        status: 'error',
        result: null,
        error: {
          code: 'DEEP_VALIDATION_FAILED',
          message: `模型提交的分析结果未通过校验，未生成有效结论。${detail ? `最近的问题：${detail}` : '请重试。'}`.slice(0, 420),
        },
      }
    }
    if ((Number(run.state.toolCalls) || 0) === 0 && (Number(run.state.submitCalls) || 0) === 0) {
      return {
        status: 'error',
        result: null,
        error: {
          code: 'MODEL_NO_TOOL_CALL',
          message: '模型没有调用任何工具（可能不支持工具调用），未生成有效结论。请更换支持工具调用的模型后重试。',
        },
      }
    }
    return {
      status: 'error',
      result: null,
      error: {
        code: 'DEEP_NO_RESULT',
        message: '模型未调用 submit_deep_analysis 提交结果（也可能在思考或输出阶段耗尽了输出 token），未生成有效结论。请重试或更换更擅长工具调用的模型。',
      },
    }
  }

  /** Persist the terminal state, clean up resources, remove the active run. */
  async finalizeRun(run, failure = null) {
    if (run.terminal === true) return
    run.terminal = true
    if (run.timer !== null && run.timer !== undefined) {
      try { this.clearTimeout(run.timer) } catch {}
      run.timer = null
    }
    const nowMs = this.nowMs()
    try {
      this.closeOpenSteps(run, nowMs)
      const durationMs = Math.max(0, nowMs - run.startedAtMs)
      run.durationMs = durationMs
      run.finishedAtMs = nowMs
      const outcome = this.resolveOutcome(run, failure)
      const progress = {
        steps: Number(run.state.steps) || 0,
        toolCalls: Number(run.state.toolCalls) || 0,
        elapsedMs: durationMs,
        maxSteps: run.cfg.maxSteps,
        maxToolCalls: run.cfg.maxToolCalls,
        timeLimitMs: run.cfg.timeLimitMs,
        softWarnMs: run.cfg.softWarnMs,
      }
      const patch = {
        status: outcome.status,
        finishedAt: this.timestamp(nowMs),
        durationMs,
        progress,
        trace: clone(run.trace),
        result: outcome.result === null ? null : clone(outcome.result),
        error: outcome.error ?? null,
      }
      if (outcome.status === 'done' && outcome.result !== null) {
        patch.overallRiskLevel = outcome.result.overallRiskLevel
        patch.summary = outcome.result.summary
        patch.resultSummary = outcome.result.summary
        patch.validation = outcome.validation
        patch.overlap = outcome.overlap
      }
      run.finalPatch = patch
      const skipPersist = run.stopKind === 'person-deleted'
      if (!skipPersist) {
        await this.enqueuePersist(run, async () => {
          await this.deepStore.update(run.personId, run.id, patch)
          try {
            await this.deepStore.prune(run.personId, { maxRetained: run.cfg.maxRetained, activeIds: this.activeIdsFor(run.personId) })
          } catch {}
        })
      }
      // Deep hypotheses feed the same clue pool as the background engine. The
      // Agent stays read-only; only the manager commits validated results, and
      // importExternalClues never overrides a user's dismissal.
      if (!skipPersist && outcome.status === 'done' && outcome.result !== null
        && this.inference !== undefined && this.inference !== null
        && typeof this.inference.importExternalClues === 'function') {
        const modelLabel = run.route !== undefined && run.route !== null
          ? `${run.route.provider || ''}/${run.route.model || ''}`.replace(/^\/|\/$/g, '')
          : ''
        try {
          await this.inference.importExternalClues(run.personId, outcome.result.hypotheses, {
            source: 'deep',
            ...(modelLabel.length > 0 ? { model: modelLabel } : {}),
            analysisId: run.id,
          })
        } catch {}
      }
    } catch {
      // Finalization must still release the active slot and wake waiters.
    } finally {
      // Let any already-started running-state write settle before the member
      // folder may be removed or waiters resume (skipPersist path included).
      try { await run.persistChain } catch {}
      if (this.activeRuns.get(run.personId) === run) this.activeRuns.delete(run.personId)
      try {
        if (typeof run.disposeTools === 'function') run.disposeTools()
      } catch {}
      try {
        if (run.handle !== undefined && run.handle !== null && typeof run.handle.dispose === 'function') {
          await Promise.resolve(run.handle.dispose()).catch(() => {})
        }
      } catch {}
      run.status = run.finalPatch?.status ?? 'error'
      run.resolveFinished()
    }
  }

  /**
   * Get one analysis for a member, including the live active view.
   * @returns {Promise<{analysis: object}>}
   */
  async get(personId, analysisId) {
    const safePersonId = this.requirePersonInput(personId)
    const person = await this.store.getPerson(safePersonId)
    if (person === undefined) throw httpError(404, '成员不存在')
    if (typeof analysisId !== 'string' || !ANALYSIS_ID_PATTERN.test(analysisId)) throw httpError(404, '分析结果不存在')
    const activeRun = this.activeRuns.get(safePersonId)
    if (activeRun !== undefined && activeRun.id === analysisId) return { analysis: this.activeView(activeRun) }
    const activeIds = this.activeIdsFor(safePersonId)
    try { await this.deepStore.recoverInterrupted(safePersonId, activeIds) } catch {}
    const record = await this.deepStore.get(safePersonId, analysisId, { activeIds })
    if (record === undefined) throw httpError(404, '分析结果不存在')
    return { analysis: await this.storedView(safePersonId, record, new Map()) }
  }

  /**
   * Cancel the member's active analysis. Idempotent: terminal records are
   * returned unchanged; active runs are cancelled as user and awaited to
   * termination, with no result saved.
   * @returns {Promise<{analysis: object}>}
   */
  async cancel(personId, analysisId) {
    const safePersonId = this.requirePersonInput(personId)
    const person = await this.store.getPerson(safePersonId)
    if (person === undefined) throw httpError(404, '成员不存在')
    if (typeof analysisId !== 'string' || !ANALYSIS_ID_PATTERN.test(analysisId)) throw httpError(404, '分析结果不存在')
    const activeRun = this.activeRuns.get(safePersonId)
    if (activeRun !== undefined && activeRun.id === analysisId) {
      // A validated submission has already completed the analysis; let it land
      // as done instead of discarding it.
      if (!activeRun.terminal && !activeRun.state.submitted) {
        activeRun.userCancelled = true
        activeRun.stopKind = 'user'
        activeRun.stopRequested = true
        this.cancelAgent(activeRun, { kind: 'user' })
      }
      await activeRun.finished
      const current = this.activeRuns.get(safePersonId)
      if (current !== undefined && current.id === analysisId) return { analysis: this.activeView(current) }
      const activeIds = this.activeIdsFor(safePersonId)
      let record
      try { record = await this.deepStore.get(safePersonId, analysisId, { activeIds }) } catch { record = undefined }
      if (record !== undefined) return { analysis: await this.storedView(safePersonId, record, new Map()) }
      if (activeRun.finalPatch !== null) {
        const fallback = { ...activeRun.baseRecord, ...activeRun.finalPatch, trace: clone(activeRun.trace) }
        return { analysis: await this.storedView(safePersonId, fallback, new Map()) }
      }
    }
    const activeIds = this.activeIdsFor(safePersonId)
    try { await this.deepStore.recoverInterrupted(safePersonId, activeIds) } catch {}
    const record = await this.deepStore.get(safePersonId, analysisId, { activeIds })
    if (record === undefined) throw httpError(404, '分析结果不存在')
    return { analysis: await this.storedView(safePersonId, record, new Map()) }
  }

  /**
   * Delete one stored analysis. An active run must be stopped first.
   * @returns {Promise<{deleted: true}>}
   */
  async delete(personId, analysisId) {
    const safePersonId = this.requirePersonInput(personId)
    const person = await this.store.getPerson(safePersonId)
    if (person === undefined) throw httpError(404, '成员不存在')
    if (typeof analysisId !== 'string' || !ANALYSIS_ID_PATTERN.test(analysisId)) throw httpError(404, '分析结果不存在')
    const activeRun = this.activeRuns.get(safePersonId)
    if (activeRun !== undefined && activeRun.id === analysisId) {
      throw httpError(409, '分析正在进行中，请先停止分析后再删除')
    }
    const activeIds = this.activeIdsFor(safePersonId)
    try { await this.deepStore.recoverInterrupted(safePersonId, activeIds) } catch {}
    const existing = await this.deepStore.get(safePersonId, analysisId, { activeIds })
    if (existing === undefined) throw httpError(404, '分析结果不存在')
    await this.deepStore.delete(safePersonId, analysisId)
    return { deleted: true }
  }

  /**
   * Remove stored analyses that target or cite a deleted record/memory event.
   * If an active run's frozen snapshot contains the deleted evidence, that run
   * is cancelled first and its non-result record removed as well; other saved
   * analyses are left in place and become stale via the evidence hash.
   * @returns {Promise<{deleted: string[]}>}
   */
  async purgeForEvidence(personId, evidence = {}) {
    if (typeof personId !== 'string' || personId.length === 0) return { deleted: [] }
    const recordId = typeof evidence?.recordId === 'string' && evidence.recordId.length > 0 ? evidence.recordId : undefined
    const eventId = typeof evidence?.eventId === 'string' && evidence.eventId.length > 0 ? evidence.eventId : undefined
    if (recordId === undefined && eventId === undefined) return { deleted: [] }
    const run = this.activeRuns.get(personId)
    if (run !== undefined && run.snapshot !== undefined) {
      const inSnapshot = (recordId !== undefined && (run.snapshot.records ?? []).some((record) => record.id === recordId))
        || (eventId !== undefined && (run.snapshot.events ?? []).some((event) => event.id === eventId))
      if (inSnapshot) {
        if (!run.terminal && !run.state.submitted) {
          run.stopKind = 'evidence-deleted'
          run.stopRequested = true
          if (run.timer !== null && run.timer !== undefined) {
            try { this.clearTimeout(run.timer) } catch {}
            run.timer = null
          }
          this.cancelAgent(run, { kind: 'hook', reason: 'deep-evidence-deleted' })
        }
        try { await run.finished } catch {}
        if (!run.state.submitted) {
          try { await this.deepStore.delete(personId, run.id) } catch {}
        }
      }
    }
    try {
      return await this.deepStore.purgeForEvidence(personId, { recordId, eventId })
    } catch {
      return { deleted: [] }
    }
  }

  /**
   * Stop the member's active run before the member folder is removed. The run
   * is cancelled without persisting (the whole folder is about to be deleted).
   */
  async forgetPerson(personId) {
    if (typeof personId !== 'string' || personId.length === 0) return
    const run = this.activeRuns.get(personId)
    if (run === undefined) return
    if (!run.terminal) {
      run.stopKind = 'person-deleted'
      run.stopRequested = true
      if (run.timer !== null && run.timer !== undefined) {
        try { this.clearTimeout(run.timer) } catch {}
        run.timer = null
      }
      this.cancelAgent(run, { kind: 'hook', reason: 'deep-person-deleted' })
    }
    try { await run.finished } catch {}
  }

  /** Cancel every active run on plugin unload and wait for cleanup. */
  async dispose() {
    this.disposed = true
    const runs = Array.from(this.activeRuns.values())
    for (const run of runs) {
      if (run.terminal) continue
      if (!run.userCancelled) {
        run.stopKind = 'unload'
        run.stopRequested = true
      }
      if (run.timer !== null && run.timer !== undefined) {
        try { this.clearTimeout(run.timer) } catch {}
        run.timer = null
      }
      this.cancelAgent(run, { kind: 'hook', reason: 'deep-unload' })
    }
    await Promise.allSettled(runs.map((run) => run.finished))
  }
}
