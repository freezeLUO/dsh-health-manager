/**
 * Per-person deep-analysis result store.
 *
 * Each member keeps an independent folder next to `health.json`:
 *
 *   <dataDir>/<personId>/deep-analysis/index.json      summary index (newest first)
 *   <dataDir>/<personId>/deep-analysis/d_xxxxxxxxxx.json  one run record
 *
 * Active runs live only in the manager's memory; a persisted `running` record
 * that no live run owns is a leftover from a previous process and is turned
 * into `error/DEEP_INTERRUPTED` on the next read. Writes are serialized with
 * an own mutex and use temp-file + atomic rename. Only Node builtins are used.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { localTimestamp } from './store.js'

export const DEEP_DIR = 'deep-analysis'
export const ANALYSIS_ID_PATTERN = /^d_[0-9a-z]{8,32}$/
export const PERSON_ID_PATTERN = /^p_[0-9a-f]{8,16}$/
export const DEEP_INTERRUPTED_MESSAGE = '上次深度分析被中断，请重新分析。'
export const DEEP_STATUSES = ['running', 'done', 'error', 'cancelled']

const INDEX_FILE = 'index.json'
const FILE_SUFFIX = '.json'

/** Build a small HTTP-aware error. */
function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode })
}

/** Serialize mutations so concurrent API calls cannot interleave. */
class Mutex {
  constructor() {
    this.tail = Promise.resolve()
  }

  run(task) {
    const next = this.tail.then(task, task)
    this.tail = next.catch(() => {})
    return next
  }
}

/** Deep clone plain JSON data. */
function clone(value) {
  if (value === undefined) return undefined
  return JSON.parse(JSON.stringify(value))
}

/** Validate a person id accepted by the health store. */
function requirePersonId(personId) {
  const value = String(personId ?? '')
  if (!PERSON_ID_PATTERN.test(value)) throw httpError(400, '无效的成员 ID')
  return value
}

/** Validate one analysis id (path-safe, fixed prefix + lowercase alnum suffix). */
function requireAnalysisId(analysisId) {
  const value = String(analysisId ?? '')
  if (!ANALYSIS_ID_PATTERN.test(value)) throw httpError(400, '无效的分析 ID')
  return value
}

/** Generate one fresh analysis id: d_ + 10 lowercase alphanumerics. */
export function newAnalysisId() {
  return `d_${randomUUID().replace(/-/g, '').slice(0, 10)}`
}

/** Atomically replace a JSON file (temp + rename, with Windows retry). */
async function writeJsonAtomic(path, value) {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  let lastError
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rename(temporary, path)
      return
    } catch (error) {
      lastError = error
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code) || attempt === 4) break
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 25 * (attempt + 1)))
    }
  }
  try { await rm(temporary, { force: true }) } catch {}
  throw lastError
}

/** Read one JSON file; undefined when missing or malformed. */
async function readJsonSafe(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return undefined
  }
}

/** Internal creation order (millisecond clock + process-local sequence). */
function orderMsOf(record) {
  const value = Number(record?.orderMs)
  if (Number.isFinite(value)) return value
  const parsed = Date.parse(String(record?.createdAt ?? ''))
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Newest-first ordering used for records and the index. Timestamps only have
 * second resolution, so runs created within the same second are ordered by the
 * internal monotonic sequence (and legacy records fall back to id).
 */
function compareNewest(left, right) {
  const byMs = orderMsOf(right) - orderMsOf(left)
  if (byMs !== 0) return byMs
  const bySeq = (Number(right?.orderSeq) || 0) - (Number(left?.orderSeq) || 0)
  if (bySeq !== 0) return bySeq
  const byCreated = String(right?.createdAt ?? '').localeCompare(String(left?.createdAt ?? ''))
  if (byCreated !== 0) return byCreated
  return String(right?.id ?? '').localeCompare(String(left?.id ?? ''))
}

/**
 * Strip heavy fields (result / trace / evidence.sources) from one record.
 * The index stores only this summary; `stale` is a read-time field added by
 * the manager and deliberately never persisted.
 */
export function summaryFromRecord(record) {
  if (record === null || typeof record !== 'object') return undefined
  const summary = {
    id: record.id,
    personId: record.personId,
    status: record.status,
    target: record.target,
    focus: record.focus,
    trigger: record.trigger,
    createdAt: record.createdAt,
  }
  for (const key of ['startedAt', 'finishedAt', 'durationMs', 'model', 'overallRiskLevel', 'summary', 'resultSummary']) {
    if (record[key] !== undefined) summary[key] = record[key]
  }
  summary.error = record.error ?? null
  return summary
}

/** Build the persisted index document from full records. */
function buildIndexDoc(personId, records) {
  const analyses = records
    .slice()
    .sort(compareNewest)
    .map((record) => summaryFromRecord(record))
    .filter((entry) => entry !== undefined)
  return { version: 1, personId, updatedAt: localTimestamp(), analyses }
}

/** Normalize a stored target so older/partial records still render. */
function normalizeTarget(target) {
  if (target !== null && typeof target === 'object' && target.kind === 'record' && typeof target.recordId === 'string' && target.recordId.length > 0) {
    return { kind: 'record', recordId: target.recordId }
  }
  return { kind: 'person' }
}

/** Normalize the persisted trigger object. */
function normalizeTrigger(trigger) {
  if (trigger !== null && typeof trigger === 'object' && trigger.kind === 'suggestion') {
    return Array.isArray(trigger.reasons)
      ? { kind: 'suggestion', reasons: trigger.reasons.map((item) => ({ code: String(item?.code ?? ''), label: String(item?.label ?? '') })).filter((item) => item.code.length > 0 || item.label.length > 0) }
      : { kind: 'suggestion' }
  }
  return { kind: 'manual' }
}

/**
 * Turn a leftover persisted `running` record into an error record.
 * @param {object} record
 * @param {Date} [now]
 */
function markInterrupted(record, now = new Date()) {
  const finishedAt = localTimestamp(now)
  const startedMs = Date.parse(String(record?.startedAt ?? record?.createdAt ?? ''))
  const durationMs = Number.isFinite(startedMs) ? Math.max(0, now.getTime() - startedMs) : (Number.isFinite(record?.durationMs) ? Math.max(0, record.durationMs) : 0)
  const progress = record?.progress !== null && typeof record?.progress === 'object' ? record.progress : {}
  return {
    ...record,
    status: 'error',
    finishedAt,
    durationMs,
    progress: { ...progress, elapsedMs: durationMs },
    result: null,
    error: { code: 'DEEP_INTERRUPTED', message: DEEP_INTERRUPTED_MESSAGE },
  }
}

/**
 * Deep-analysis persistence for all members under one data directory.
 */
export class DeepAnalysisStore {
  /**
   * @param {string|{dataDir?: string, store?: {dataDir?: string}}|{dataDir?: string}} source
   *   the health data root, a HealthStore instance, or an options object.
   */
  constructor(source) {
    const dataDir = typeof source === 'string'
      ? source
      : (typeof source?.dataDir === 'string' ? source.dataDir : (typeof source?.store?.dataDir === 'string' ? source.store.dataDir : ''))
    if (typeof dataDir !== 'string' || dataDir.length === 0) throw new Error('深度分析存储缺少数据目录')
    this.dataDir = resolve(dataDir)
    this.mutex = new Mutex()
  }

  /** Absolute deep-analysis directory of one member. */
  personDeepDir(personId) {
    return join(this.dataDir, requirePersonId(personId), DEEP_DIR)
  }

  /** Absolute path of one member's deep-analysis index. */
  indexFile(personId) {
    return join(this.personDeepDir(personId), INDEX_FILE)
  }

  /** Absolute path of one analysis record. */
  recordFile(personId, analysisId) {
    return join(this.personDeepDir(personId), `${requireAnalysisId(analysisId)}${FILE_SUFFIX}`)
  }

  /** Read every decodable record file for one member, unsorted. */
  async readAllRecords(personId) {
    const dir = this.personDeepDir(personId)
    let names = []
    try {
      names = await readdir(dir)
    } catch {
      return []
    }
    const records = []
    for (const name of names) {
      if (!name.endsWith(FILE_SUFFIX)) continue
      const id = name.slice(0, -FILE_SUFFIX.length)
      if (!ANALYSIS_ID_PATTERN.test(id)) continue
      const record = await readJsonSafe(join(dir, name))
      if (record === null || typeof record !== 'object' || record.id !== id || record.personId !== personId) continue
      records.push(record)
    }
    records.sort(compareNewest)
    return records
  }

  /** Write the index for an already-loaded record list. */
  async writeIndex(personId, records) {
    await writeJsonAtomic(this.indexFile(personId), buildIndexDoc(personId, records))
  }

  /** Re-scan files and refresh index.json. */
  async refreshIndex(personId) {
    const records = await this.readAllRecords(personId)
    await this.writeIndex(personId, records)
    return records
  }

  /**
   * Create one record. The id must match the analysis id pattern; a duplicate
   * id is rejected instead of overwriting an existing record.
   * @returns {Promise<object>} the stored record (clone)
   */
  async create(personId, input) {
    const safePersonId = requirePersonId(personId)
    const source = input !== null && typeof input === 'object' ? input : {}
    const id = source.id === undefined ? newAnalysisId() : requireAnalysisId(source.id)
    const now = localTimestamp()
    const record = {
      version: 1,
      id,
      personId: safePersonId,
      status: DEEP_STATUSES.includes(source.status) ? source.status : 'running',
      target: normalizeTarget(source.target),
      focus: ['all', 'advice', 'hypotheses'].includes(source.focus) ? source.focus : 'all',
      trigger: normalizeTrigger(source.trigger),
      createdAt: typeof source.createdAt === 'string' && source.createdAt.length > 0 ? source.createdAt : now,
      ...(Number.isFinite(Number(source.orderMs)) ? { orderMs: Math.trunc(Number(source.orderMs)) } : {}),
      ...(Number.isFinite(Number(source.orderSeq)) ? { orderSeq: Math.trunc(Number(source.orderSeq)) } : {}),
      ...(typeof source.startedAt === 'string' && source.startedAt.length > 0 ? { startedAt: source.startedAt } : {}),
      ...(typeof source.finishedAt === 'string' && source.finishedAt.length > 0 ? { finishedAt: source.finishedAt } : {}),
      ...(Number.isFinite(source.durationMs) ? { durationMs: Math.max(0, Math.trunc(source.durationMs)) } : {}),
      model: source.model !== null && typeof source.model === 'object' ? { provider: String(source.model.provider ?? ''), model: String(source.model.model ?? '') } : { provider: '', model: '' },
      ...(typeof source.sessionId === 'string' && source.sessionId.length > 0 ? { sessionId: source.sessionId } : {}),
      promptVersion: Number.isInteger(source.promptVersion) ? source.promptVersion : 1,
      evidence: source.evidence !== null && typeof source.evidence === 'object' ? clone(source.evidence) : { hash: '', snapshotAt: now, recordCount: 0, eventCount: 0 },
      budget: source.budget !== null && typeof source.budget === 'object' ? clone(source.budget) : {},
      progress: source.progress !== null && typeof source.progress === 'object' ? clone(source.progress) : {},
      trace: Array.isArray(source.trace) ? clone(source.trace) : [],
      result: source.result === undefined ? null : clone(source.result),
      ...(source.validation !== undefined ? { validation: clone(source.validation) } : {}),
      ...(source.overlap !== undefined ? { overlap: clone(source.overlap) } : {}),
      error: source.error === undefined ? null : clone(source.error),
    }
    return await this.mutex.run(async () => {
      const file = this.recordFile(safePersonId, id)
      const current = await readJsonSafe(file)
      if (current !== undefined) throw httpError(409, '分析 ID 已存在，请重试')
      await writeJsonAtomic(file, record)
      const records = await this.readAllRecords(safePersonId)
      await this.writeIndex(safePersonId, records)
      return clone(record)
    })
  }

  /** Read one record, or undefined when missing / malformed. */
  async get(personId, analysisId, options = {}) {
    const safePersonId = requirePersonId(personId)
    const id = requireAnalysisId(analysisId)
    const activeIds = Array.isArray(options?.activeIds) ? options.activeIds : []
    return await this.mutex.run(async () => {
      const file = this.recordFile(safePersonId, id)
      let record = await readJsonSafe(file)
      if (record === null || typeof record !== 'object' || record.id !== id || record.personId !== safePersonId) return undefined
      if (record.status === 'running' && !activeIds.includes(id)) {
        record = markInterrupted(record)
        await writeJsonAtomic(file, record)
        const records = await this.readAllRecords(safePersonId)
        await this.writeIndex(safePersonId, records)
      }
      return clone(record)
    })
  }

  /** Merge a shallow patch into one record and persist file + index. */
  async update(personId, analysisId, patch) {
    const safePersonId = requirePersonId(personId)
    const id = requireAnalysisId(analysisId)
    const changes = patch !== null && typeof patch === 'object' ? patch : {}
    return await this.mutex.run(async () => {
      const file = this.recordFile(safePersonId, id)
      const current = await readJsonSafe(file)
      if (current === null || typeof current !== 'object' || current.id !== id || current.personId !== safePersonId) throw httpError(404, '分析记录不存在')
      const next = { ...current, ...clone(changes), version: 1, id, personId: safePersonId }
      if (next.status !== undefined && !DEEP_STATUSES.includes(next.status)) next.status = current.status
      if (next.error === undefined) next.error = null
      if (next.result === undefined) next.result = null
      await writeJsonAtomic(file, next)
      const records = await this.readAllRecords(safePersonId)
      await this.writeIndex(safePersonId, records)
      return clone(next)
    })
  }

  /**
   * List records newest first. Any persisted `running` record that is not in
   * `activeIds` (default: none) is treated as interrupted and turned into an
   * error record before listing. The index is refreshed when it differs.
   * @param {string} personId
   * @param {{full?: boolean, activeIds?: string[], limit?: number}} [options]
   */
  async list(personId, options = {}) {
    const safePersonId = requirePersonId(personId)
    const activeIds = Array.isArray(options?.activeIds) ? options.activeIds.map(String) : []
    const limit = Number.isInteger(options?.limit) && options.limit > 0 ? options.limit : 0
    return await this.mutex.run(async () => {
      let records = await this.readAllRecords(safePersonId)
      let changed = false
      const recovered = []
      for (let index = 0; index < records.length; index += 1) {
        if (records[index].status === 'running' && !activeIds.includes(records[index].id)) {
          records[index] = markInterrupted(records[index])
          recovered.push(records[index].id)
          changed = true
        }
      }
      if (recovered.length > 0) {
        for (const id of recovered) await writeJsonAtomic(this.recordFile(safePersonId, id), records.find((entry) => entry.id === id))
      }
      records.sort(compareNewest)
      const indexDoc = buildIndexDoc(safePersonId, records)
      const currentIndex = await readJsonSafe(this.indexFile(safePersonId))
      if (changed || JSON.stringify(currentIndex) !== JSON.stringify(indexDoc)) await writeJsonAtomic(this.indexFile(safePersonId), indexDoc)
      const limited = limit > 0 ? records.slice(0, limit) : records
      return options?.full === true ? clone(limited) : limited.map((record) => summaryFromRecord(record))
    })
  }

  /** Delete one record. Returns false when it was already absent. */
  async delete(personId, analysisId) {
    const safePersonId = requirePersonId(personId)
    const id = requireAnalysisId(analysisId)
    return await this.mutex.run(async () => {
      const file = this.recordFile(safePersonId, id)
      const current = await readJsonSafe(file)
      await rm(file, { force: true })
      const records = await this.readAllRecords(safePersonId)
      await this.writeIndex(safePersonId, records)
      return current !== undefined
    })
  }

  /**
   * Turn persisted running records not owned by `activeIds` into
   * error/DEEP_INTERRUPTED. Used after a process restart or plugin reload.
   * @returns {Promise<{recovered: string[]}>}
   */
  async recoverInterrupted(personId, activeIds = []) {
    const safePersonId = requirePersonId(personId)
    const active = Array.isArray(activeIds) ? activeIds.map(String) : []
    return await this.mutex.run(async () => {
      const records = await this.readAllRecords(safePersonId)
      const recovered = []
      for (const record of records) {
        if (record.status !== 'running' || active.includes(record.id)) continue
        const next = markInterrupted(record)
        await writeJsonAtomic(this.recordFile(safePersonId, record.id), next)
        recovered.push(record.id)
      }
      if (recovered.length > 0) {
        await this.writeIndex(safePersonId, await this.readAllRecords(safePersonId))
      }
      return { recovered }
    })
  }

  /**
   * Trim oldest terminal records beyond `maxRetained`. Running records owned by
   * `activeIds` are never removed; stale running records are recovered first.
   * @param {string} personId
   * @param {{maxRetained?: number, activeIds?: string[]}} [options]
   * @returns {Promise<{deleted: string[], retained: number}>}
   */
  async prune(personId, options = {}) {
    const safePersonId = requirePersonId(personId)
    const maxRetained = Number.isInteger(options?.maxRetained) && options.maxRetained > 0 ? Math.min(100, options.maxRetained) : 10
    const activeIds = Array.isArray(options?.activeIds) ? options.activeIds.map(String) : []
    return await this.mutex.run(async () => {
      const now = new Date()
      let records = await this.readAllRecords(safePersonId)
      let changed = false
      records = records.map((record) => {
        if (record.status === 'running' && !activeIds.includes(record.id)) {
          changed = true
          return markInterrupted(record, now)
        }
        return record
      })
      records.sort(compareNewest)
      const keep = new Set()
      const deleted = []
      for (const record of records) {
        if (record.status === 'running' && activeIds.includes(record.id)) {
          keep.add(record.id)
          continue
        }
        if (keep.size < maxRetained) {
          keep.add(record.id)
          continue
        }
        deleted.push(record.id)
      }
      for (const id of deleted) await rm(this.recordFile(safePersonId, id), { force: true })
      if (deleted.length > 0 || changed) {
        const remaining = records.filter((record) => keep.has(record.id))
        // Rewrite recovered stale-running files too, not only the index.
        for (const record of remaining) {
          if (record.status === 'error' && record.error?.code === 'DEEP_INTERRUPTED' && !activeIds.includes(record.id)) {
            // Only write back when the original on disk was still running; a cheap read avoids needless writes.
            const onDisk = await readJsonSafe(this.recordFile(safePersonId, record.id))
            if (onDisk?.status === 'running') await writeJsonAtomic(this.recordFile(safePersonId, record.id), record)
          }
        }
        await this.writeIndex(safePersonId, remaining)
      }
      return { deleted, retained: keep.size }
    })
  }

  /**
   * Delete analyses whose target or cited evidence includes a deleted record /
   * memory event. Matching uses target.recordId, result citations, hypothesis
   * evidence and overlap.quickEvidenceIds — not the full snapshot source list,
   * so unrelated analyses stay available and merely become stale via the hash.
   * @param {string} personId
   * @param {{recordId?: string, eventId?: string}} [evidence]
   * @returns {Promise<{deleted: string[]}>}
   */
  async purgeForEvidence(personId, evidence = {}) {
    const safePersonId = requirePersonId(personId)
    const recordId = typeof evidence?.recordId === 'string' && evidence.recordId.length > 0 ? evidence.recordId : ''
    const eventId = typeof evidence?.eventId === 'string' && evidence.eventId.length > 0 ? evidence.eventId : ''
    if (recordId.length === 0 && eventId.length === 0) return { deleted: [] }
    return await this.mutex.run(async () => {
      const records = await this.readAllRecords(safePersonId)
      const deleted = []
      for (const record of records) {
        if (!referencesEvidence(record, { recordId, eventId })) continue
        await rm(this.recordFile(safePersonId, record.id), { force: true })
        deleted.push(record.id)
      }
      if (deleted.length > 0) {
        const remaining = records.filter((record) => !deleted.includes(record.id))
        await this.writeIndex(safePersonId, remaining)
      }
      return { deleted }
    })
  }
}

/** Whether a stored analysis targets or cites the given deleted evidence. */
export function referencesEvidence(record, { recordId = '', eventId = '' } = {}) {
  const ids = new Set()
  if (typeof record?.target?.recordId === 'string') ids.add(record.target.recordId)
  for (const citation of Array.isArray(record?.result?.citations) ? record.result.citations : []) {
    if (typeof citation?.eventId === 'string') ids.add(citation.eventId)
  }
  for (const hypothesis of Array.isArray(record?.result?.hypotheses) ? record.result.hypotheses : []) {
    for (const item of [...(Array.isArray(hypothesis?.supporting) ? hypothesis.supporting : []), ...(Array.isArray(hypothesis?.contradicting) ? hypothesis.contradicting : [])]) {
      if (typeof item?.eventId === 'string') ids.add(item.eventId)
    }
  }
  for (const id of Array.isArray(record?.overlap?.quickEvidenceIds) ? record.overlap.quickEvidenceIds : []) {
    if (typeof id === 'string') ids.add(id)
  }
  if (recordId.length > 0 && ids.has(recordId)) return true
  if (eventId.length > 0 && ids.has(eventId)) return true
  return false
}

/** Alias kept for callers that prefer the shorter name. */
export { DeepAnalysisStore as DeepStore }
