/**
 * Background health clues ("健康线索") for the long-term memory.
 *
 * v2 design:
 *  - `clues` / `watching` are engine-owned; `decisions` are user/clinician-owned
 *    and are never overwritten by a model run.
 *  - Facts are derived from the whole history; candidates come from a small
 *    catalog of hidden-condition patterns plus model review, then go through a
 *    second evidence-verification pass before they can become active.
 *  - User dismissals are hard filters keyed by a stable clue key, so a reworded
 *    hypothesis cannot come back under a new title.
 *
 * This is a health-management aid, never a diagnosis.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parseModelJson } from './llm.js'
import { localTimestamp } from './store.js'
import { evaluateRules } from './inference-rules.js'
import {
  buildFacts,
  buildDocuments,
  buildEvidenceMap,
  relatedDocs,
  renderFactsSummary,
  selectPromptDocs,
} from './clue-facts.js'
import {
  CLUE_CATALOG,
  CLUE_CATALOG_VERSION,
  catalogFor,
  resolveClueKey,
  triggerCatalog,
} from './clue-catalog.js'

const HYPOTHESES_FILE = 'hypotheses.json'
const STATE_VERSION = 2
const PROMPT_VERSION = 'hidden-clues-v2.1'
const DEFAULT_DEBOUNCE_MS = 1500
const DEFAULT_MAX_ACTIVE = 3
const MAX_WATCHING = 20
const MAX_ARCHIVE = 60
const MAX_EVIDENCE = 4
const MAX_AGAINST = 2
const MAX_GENERATED_CANDIDATES = 6
const INFERENCE_MAX_TOKENS = 12000
const VERIFY_MAX_TOKENS = 9000
const PRIORITIES = ['soon', 'routine', 'watch']
const CONFIDENCES = ['low', 'moderate', 'high']
const ACTION_TYPES = ['doctor', 'test', 'monitor', 'lifestyle']
const PRIORITY_RANK = { soon: 0, routine: 1, watch: 2 }
const CONFIDENCE_RANK = { high: 0, moderate: 1, low: 2 }
const DECISION_VALUES = ['dismissed', 'ruled-out', 'confirmed']
const FEEDBACK_STATUS = {
  helpful: 'supported',
  'not-relevant': 'dismissed',
  'doctor-confirmed': 'confirmed',
  'ruled-out': 'ruled-out',
  dismissed: 'dismissed',
  'ruled out': 'ruled-out',
  confirmed: 'confirmed',
}
const DIAGNOSIS_PATTERN = /确诊|患有|诊断为|一定是|肯定是|必定是|必然是|就是.{0,8}(?:病|高血压|糖尿病|贫血|癌|瘤|炎|衰竭|梗死|中风|卒中|甲亢|甲减)|得了.{0,8}(?:病|高血压|糖尿病|贫血|癌|瘤|炎|衰竭|梗死|中风|卒中|甲亢|甲减)/

const NEEDS_CARE_SYSTEM = `你是「健康管理」插件的隐藏健康线索发现助手，不是医生，也不能替代医生面诊。

你的任务不是复述体检报告或罗列异常指标，而是从成员的长期记忆与健康记录中，找出“通过时间积累和跨线索组合才看得出来的、值得门诊排查的隐藏健康问题方向”。例如反复腰背痛+晨僵+活动后缓解可能提示需要排查炎性脊柱关节病；但你必须谨慎、具体，并说明为什么。

【硬性要求】
1. 证据只能来自 <evidence> 中真实出现的 id（记忆 m_…、健康记录 r_…）；不得编造 id、日期、检查数值或原文。每条候选必须给出证据数组 [{id, quote}]，quote 摘录原文短句（不超过 160 字）。
2. 只提出证据足够的候选：至少 2 条相互独立的线索且分布在至少 2 个日期，或 1 条客观检查异常 + 1 条相关症状/病史。只有单个异常指标、单次不适或泛泛感受时不要提出。
3. 优先提出需要跨时间/跨系统组合才能发现的隐匿问题，不要提出近视、无症状窦性心动过缓、单次轻度血脂/尿酸偏高、普通感冒、已确诊且正在管理中的疾病，也不要复述已有活跃线索的换皮版本。
4. 急症/需立即处理的危险信号由规则层单独负责，不要把胸痛、呼吸困难、卒中征象等包装成普通隐藏线索。
5. 已确诊或已管理的疾病不得作为新线索；若缺少关键信息，可以保留候选并写入 missingInfo，由复核阶段决定是否只放观察池。
6. 一次最多提出 3 个新方向；没有足够证据就返回空数组，绝不凑数。
7. 对“已驳回/已排除”的 key 不得再次提出，也不得换一个同义词绕过；相关方向已在输入中明确列出。
8. 不确诊、不开处方、不推荐具体药物/剂量、不建议自行停药；使用“可能需要排查/建议医生评估”这样的谨慎措辞。
9. 只输出一个 JSON 对象，不要 markdown 代码块、注释或额外解释。

JSON 结构：
{
  "summary": "可选：一句话总体观察（仅内部参考）",
  "questions": ["可选：就诊前值得补充的问题"],
  "candidates": [
    {
      "key": "目录 key，或 other:<简短英文标识>",
      "title": "观察到的模式，例如：反复腰背痛，晨起重、活动后缓解",
      "condition": "可能需要排查的方向，例如：脊柱关节炎（含强直性脊柱炎）",
      "priority": "soon|routine|watch",
      "confidence": "low|moderate|high",
      "reason": "一两句理由，包含关键时间/次数/数值",
      "evidence": [{"id": "m_… 或 r_…", "quote": "原文短句"}],
      "missingInfo": ["还需要确认什么"],
      "action": {"type": "doctor|test|monitor|lifestyle", "department": "建议科室（可空）", "text": "一个最值得做的行动", "timeframe": "时间窗"},
      "redFlags": ["出现哪些表现需要尽快就医"]
    }
  ]
}`

const VERIFY_SYSTEM = `你是「健康管理」插件的健康线索复核助手，不是医生。你负责对“候选线索”做一次反方审查，避免把常见、暂时或已解释的现象当成隐藏疾病提示。

【复核要求】
1. 对每个候选逐条判断：证据是否真实、是否跨时间/跨类型成立、是否存在已确诊疾病/药物作用/暂时性因素/正常复查等合理解释。
2. 检查支持证据与相反证据。只能引用 <evidence> 中真实存在的 id 和原文短句；不得编造。quote 不超过 160 字。
3. 判定 verdict：
   - active：证据达到门槛，值得展示给用户。至少 2 条独立支持证据且跨至少 2 个日期，或 1 条客观检查异常 + 1 条相关症状/病史。
   - watching：有苗头但证据不足，不应展示，放入内部观察池。
   - drop：证据不成立、已解释、已管理或只是常见良性问题，丢弃。
   - resolved：仅用于已有活跃线索，且必须有明确的客观反证（例如相关检查正常/已排除的记录）。
4. 不要因为候选来自目录就放行；目录只是提示检查方向。也不要因为某病罕见就忽略有组合证据的线索。
5. 不确诊、不写“患有/确诊/一定是”；使用“可能需要排查/建议医生评估”。不推荐药物或剂量。
6. 只输出一个 JSON 对象，不要 markdown 代码块。

JSON 结构：
{
  "results": [
    {
      "key": "与候选相同的 key",
      "verdict": "active|watching|drop|resolved",
      "title": "观察到的模式（简洁中文）",
      "condition": "建议排查方向（简洁中文）",
      "priority": "soon|routine|watch",
      "confidence": "low|moderate|high",
      "reason": "一两句给用户看的理由；写清日期/次数/数值等依据",
      "action": {"type": "doctor|test|monitor|lifestyle", "department": "科室", "text": "一个最值得做的行动", "timeframe": "时间窗"},
      "supporting": [{"id": "m_… 或 r_…", "quote": "原文短句"}],
      "contradicting": [{"id": "…", "quote": "原文短句"}],
      "missingInfo": ["还缺什么"],
      "redFlags": ["需要立即/尽快就医的表现"]
    }
  ]
}`

const SYSTEM_PROMPT = NEEDS_CARE_SYSTEM

function clean(value, max = 500) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function normalizeQuoteForMatch(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
}

function newClueId() {
  return `h_${randomUUID().replace(/-/g, '').slice(0, 10)}`
}

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function uniqueBy(items, keyOf) {
  const seen = new Set()
  const output = []
  for (const item of Array.isArray(items) ? items : []) {
    const key = keyOf(item)
    if (seen.has(key)) continue
    seen.add(key)
    output.push(item)
  }
  return output
}

function normalizeFeedbackValue(value) {
  if (typeof value === 'string') return value.trim()
  if (value && typeof value === 'object') {
    const candidate = value.value || value.choice || value.feedback || value.kind || ''
    return typeof candidate === 'string' ? candidate.trim() : ''
  }
  return ''
}

function normalizeDecisionValue(value) {
  const raw = normalizeFeedbackValue(value).toLowerCase()
  if (raw === 'not-relevant' || raw === 'dismiss' || raw === 'dismissed') return 'dismissed'
  if (raw === 'ruled-out' || raw === 'ruled out' || raw === 'excluded') return 'ruled-out'
  if (raw === 'doctor-confirmed' || raw === 'confirmed') return 'confirmed'
  if (raw === 'restore' || raw === 'helpful' || raw === 'supported' || raw === 'acknowledged') return raw === 'acknowledged' ? 'helpful' : raw
  return ''
}

function normalizePriority(value) {
  if (PRIORITIES.includes(value)) return value
  switch (String(value || '')) {
    case 'emergency':
    case 'urgent':
    case 'see-doctor':
      return 'soon'
    case 'routine':
      return 'routine'
    case 'self-monitor':
    case 'insufficient':
      return 'watch'
    default:
      return 'routine'
  }
}

function priorityToUrgency(priority) {
  if (priority === 'soon') return 'urgent'
  if (priority === 'watch') return 'self-monitor'
  return 'see-doctor'
}

function normalizeConfidence(value) {
  return CONFIDENCES.includes(value) ? value : 'low'
}

function normalizeStoredAction(input, catalog) {
  const fallbackDepartment = catalog?.department || ''
  const fallbackTimeframe = catalog?.timeframe || ''
  if (typeof input === 'string') {
    return { type: 'doctor', department: fallbackDepartment, text: clean(input, 200), timeframe: fallbackTimeframe }
  }
  if (!input || typeof input !== 'object') {
    return {
      type: 'doctor',
      department: fallbackDepartment,
      text: fallbackDepartment ? `建议带资料到${fallbackDepartment}门诊评估是否需要进一步检查。` : '建议和医生讨论是否需要进一步评估。',
      timeframe: fallbackTimeframe,
    }
  }
  return {
    type: ACTION_TYPES.includes(input.type) ? input.type : 'doctor',
    department: clean(input.department, 50) || fallbackDepartment,
    text: clean(input.text || input.detail || input.title || '', 220) || (fallbackDepartment ? `建议带资料到${fallbackDepartment}门诊评估是否需要进一步检查。` : '建议和医生讨论是否需要进一步评估。'),
    timeframe: clean(input.timeframe || input.when, 50) || fallbackTimeframe,
  }
}

function normalizeStoredEvidence(input, role) {
  if (!input || typeof input !== 'object') return undefined
  const id = clean(input.id || input.eventId || input.evidenceId, 80)
  if (id.length === 0) return undefined
  return {
    role: input.role === 'against' || input.role === 'contradict' ? 'against' : (role || (input.role === 'support' ? 'support' : 'support')),
    id,
    quote: clean(input.quote, 200),
    date: clean(input.date, 20),
    label: clean(input.label, 80),
    kind: input.kind === 'record' ? 'record' : 'memory',
  }
}

function normalizeStoredClue(raw, fallbackStage = 'active') {
  if (!raw || typeof raw !== 'object') return undefined
  const rawTitle = clean(raw.title || raw.label || raw.observedPattern || '', 100)
  const rawCondition = clean(raw.condition || raw.conditionDirection || '', 100)
  const key = resolveClueKey(raw.key, rawTitle, rawCondition || rawTitle)
  const catalog = catalogFor(key)
  const title = rawTitle || rawCondition || catalog?.patternTitle || catalog?.condition || '健康线索'
  const condition = rawCondition || (catalog ? catalog.condition : '')
  if (title.length === 0) return undefined
  const evidenceInput = Array.isArray(raw.evidence)
    ? raw.evidence
    : [
        ...asArray(raw.supporting).map((item) => ({ ...item, role: 'support' })),
        ...asArray(raw.contradicting).map((item) => ({ ...item, role: 'against' })),
      ]
  const evidence = uniqueBy(
    evidenceInput
      .map((item) => normalizeStoredEvidence(item, item?.role === 'against' ? 'against' : 'support'))
      .filter(Boolean),
    (item) => `${item.role}:${item.id}`,
  ).slice(0, MAX_EVIDENCE + MAX_AGAINST)
  const now = localTimestamp()
  const priority = normalizePriority(raw.priority || raw.urgency)
  const feedback = normalizeFeedbackValue(raw.feedback)
  return {
    id: typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : newClueId(),
    key,
    stage: raw.stage === 'watching' || fallbackStage === 'watching' ? 'watching' : 'active',
    title,
    condition,
    priority,
    confidence: normalizeConfidence(raw.confidence),
    summary: clean(raw.summary || raw.reason || '', 600),
    action: normalizeStoredAction(raw.action || asArray(raw.nextSteps)[0], catalog),
    evidence,
    missingInfo: asArray(raw.missingInfo).map((item) => clean(typeof item === 'string' ? item : item?.text || '', 200)).filter(Boolean).slice(0, 5),
    redFlags: asArray(raw.redFlags || raw.whenToSeekCare || raw.cannotMiss).map((item) => clean(typeof item === 'string' ? item : item?.text || '', 200)).filter(Boolean).slice(0, 5),
    source: clean(raw.source || '', 40) || 'legacy',
    firstSeenAt: typeof raw.firstSeenAt === 'string' ? raw.firstSeenAt : (typeof raw.createdAt === 'string' ? raw.createdAt : (typeof raw.generatedAt === 'string' ? raw.generatedAt : now)),
    lastConfirmedAt: typeof raw.lastConfirmedAt === 'string' ? raw.lastConfirmedAt : (typeof raw.updatedAt === 'string' ? raw.updatedAt : now),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : (typeof raw.generatedAt === 'string' ? raw.generatedAt : now),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
    generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : now,
    model: typeof raw.model === 'string' ? raw.model : '',
    promptVersion: typeof raw.promptVersion === 'string' ? raw.promptVersion : '',
    status: typeof raw.status === 'string' ? raw.status : 'new',
    ...(feedback.length > 0 ? { feedback } : {}),
    ...(feedback === 'helpful' ? { acknowledged: true } : {}),
    ...(typeof raw.feedbackAt === 'string' ? { feedbackAt: raw.feedbackAt } : {}),
    ...(typeof raw.analysisId === 'string' ? { analysisId: raw.analysisId } : {}),
  }
}

function normalizeStoredDecision(raw, fallbackKey) {
  if (!raw || typeof raw !== 'object') return undefined
  const value = normalizeDecisionValue(raw.value || raw.feedback)
  if (!DECISION_VALUES.includes(value)) return undefined
  const key = typeof raw.key === 'string' && raw.key.length > 0 ? raw.key : fallbackKey
  if (typeof key !== 'string' || key.length === 0) return undefined
  return {
    key,
    value,
    clueId: typeof raw.clueId === 'string' ? raw.clueId : '',
    reason: clean(raw.reason, 240),
    at: typeof raw.at === 'string' ? raw.at : localTimestamp(),
    source: clean(raw.source || 'user', 30),
    titleSnapshot: clean(raw.titleSnapshot || raw.title || '', 100),
    conditionSnapshot: clean(raw.conditionSnapshot || raw.condition || '', 100),
  }
}

function normalizeArchiveClue(raw) {
  const clue = normalizeStoredClue(raw, 'active')
  if (clue === undefined) return undefined
  return {
    ...clue,
    archiveReason: clean(raw.archiveReason || raw.reason, 40) || 'resolved',
    archivedAt: typeof raw.archivedAt === 'string' ? raw.archivedAt : localTimestamp(),
  }
}

function defaultState(personId) {
  return {
    version: STATE_VERSION,
    personId,
    updatedAt: null,
    evidenceHash: '',
    promptVersion: PROMPT_VERSION,
    analysis: { status: 'idle', updatedAt: null, startedAt: null, error: null, model: null },
    summary: '',
    questions: [],
    clues: [],
    watching: [],
    decisions: {},
    archive: [],
  }
}

/** Migrate a v1 hypotheses file (and normalize v2) into the in-memory v2 model. */
function normalizeState(raw, personId) {
  const base = defaultState(personId)
  if (!raw || typeof raw !== 'object') return base
  const analysis = raw.analysis && typeof raw.analysis === 'object' ? raw.analysis : {}
  const status = ['idle', 'pending', 'running', 'done', 'error'].includes(analysis.status) ? analysis.status : 'idle'
  const analysisOut = {
    status,
    updatedAt: typeof analysis.updatedAt === 'string' ? analysis.updatedAt : null,
    startedAt: typeof analysis.startedAt === 'string' ? analysis.startedAt : null,
    error: typeof analysis.error === 'string' ? analysis.error : null,
    model: typeof analysis.model === 'string' ? analysis.model : null,
  }

  if (Number(raw.version) >= 2) {
    const decisions = {}
    for (const [key, rawDecision] of Object.entries(raw.decisions && typeof raw.decisions === 'object' ? raw.decisions : {})) {
      const decision = normalizeStoredDecision(rawDecision, key)
      if (decision !== undefined) decisions[decision.key] = decision
    }
    return {
      ...base,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
      evidenceHash: typeof raw.evidenceHash === 'string' ? raw.evidenceHash : '',
      promptVersion: typeof raw.promptVersion === 'string' ? raw.promptVersion : '',
      analysis: analysisOut,
      summary: typeof raw.summary === 'string' ? raw.summary : '',
      questions: asArray(raw.questions).filter((item) => typeof item === 'string').slice(0, 8),
      clues: asArray(raw.clues).map((item) => normalizeStoredClue(item, 'active')).filter(Boolean),
      watching: asArray(raw.watching).map((item) => normalizeStoredClue(item, 'watching')).filter(Boolean),
      decisions,
      archive: asArray(raw.archive).map(normalizeArchiveClue).filter(Boolean),
    }
  }

  // v1 migration: label-only hypotheses → keyed clues + decisions.
  const now = localTimestamp()
  const clues = []
  const decisions = {}
  const archive = []
  for (const old of asArray(raw.hypotheses)) {
    const clue = normalizeStoredClue(old, 'active')
    if (clue === undefined) continue
    clue.stage = 'active'
    const legacyStatus = String(old.status || '')
    const legacyFeedback = normalizeFeedbackValue(old.feedback)
    let decisionValue = ''
    if (legacyStatus === 'dismissed' || legacyFeedback === 'not-relevant') decisionValue = 'dismissed'
    else if (legacyStatus === 'ruled-out' || legacyFeedback === 'ruled-out') decisionValue = 'ruled-out'
    else if (legacyStatus === 'doctor-confirmed' || legacyFeedback === 'doctor-confirmed') decisionValue = 'confirmed'
    if (decisionValue.length > 0) {
      const at = typeof old.feedbackAt === 'string' ? old.feedbackAt : (typeof old.updatedAt === 'string' ? old.updatedAt : now)
      decisions[clue.key] = {
        key: clue.key,
        value: decisionValue,
        clueId: clue.id,
        reason: '',
        at,
        source: 'legacy',
        titleSnapshot: clue.title,
        conditionSnapshot: clue.condition,
      }
      archive.push({ ...clue, archiveReason: decisionValue, archivedAt: at })
    } else {
      // helpful/supported remains an active, acknowledged clue.
      if (legacyFeedback === 'helpful' || legacyStatus === 'supported') {
        clue.status = 'supported'
        clue.feedback = 'helpful'
        clue.acknowledged = true
      }
      clues.push(clue)
    }
  }
  return {
    ...base,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    evidenceHash: typeof raw.evidenceHash === 'string' ? raw.evidenceHash : '',
    promptVersion: PROMPT_VERSION,
    analysis: analysisOut,
    summary: typeof raw.summary === 'string' ? raw.summary : '',
    questions: asArray(raw.questions).filter((item) => typeof item === 'string').slice(0, 8),
    clues,
    watching: [],
    decisions,
    archive: archive.slice(-MAX_ARCHIVE),
  }
}

function mergeActiveClue(existing, incoming, now) {
  return {
    ...existing,
    ...incoming,
    id: existing?.id || incoming.id,
    key: incoming.key,
    stage: 'active',
    firstSeenAt: existing?.firstSeenAt || incoming.firstSeenAt || now,
    createdAt: existing?.createdAt || incoming.createdAt || now,
    status: existing?.status || incoming.status || 'new',
    ...(existing?.feedback ? { feedback: existing.feedback } : {}),
    ...(existing?.acknowledged ? { acknowledged: true } : {}),
    lastConfirmedAt: now,
    updatedAt: now,
  }
}

function normalizeEvidenceItem(entry, ref, role) {
  const quoteText = clean(ref?.quote, 200)
  let quote = quoteText
  if (quote.length === 0 || !normalizeQuoteForMatch(entry.quoteSource).includes(normalizeQuoteForMatch(quote))) {
    quote = entry.snippet || clean(entry.quoteSource, 160)
  }
  return {
    role,
    id: entry.id,
    quote,
    date: entry.date,
    label: entry.label,
    kind: entry.kind,
  }
}

function resolveEvidenceList(input, allowed, role, limit) {
  const output = []
  const seen = new Set()
  for (const item of asArray(input)) {
    const rawId = typeof item === 'string' ? item : (item?.eventId ?? item?.id ?? item?.evidenceId)
    const id = String(rawId || '')
    const entry = allowed.get(id)
    if (entry === undefined || seen.has(id)) continue
    seen.add(id)
    output.push(normalizeEvidenceItem(entry, typeof item === 'object' ? item : {}, role))
    if (output.length >= limit) break
  }
  return output
}

function extractEvidenceRefs(input, allowed) {
  const ids = []
  for (const item of asArray(input)) {
    const rawId = typeof item === 'string' ? item : (item?.eventId ?? item?.id ?? item?.evidenceId)
    const id = String(rawId || '')
    if (allowed.has(id) && !ids.includes(id)) ids.push(id)
  }
  return ids
}

function cleanStringList(input, limit = 5, length = 180) {
  return uniqueBy(
    asArray(input)
      .map((item) => clean(typeof item === 'string' ? item : item?.text || item?.detail || item?.title || '', length))
      .filter((item) => item.length > 0),
    (item) => item,
  ).slice(0, limit)
}

function hasDiagnosticWording(value) {
  return DIAGNOSIS_PATTERN.test(String(value ?? ''))
}

function passesEvidenceGate(evidence) {
  const supporting = evidence.filter((item) => item.role === 'support')
  if (supporting.length === 0) return false
  const ids = new Set(supporting.map((item) => item.id))
  if (ids.size >= 2) {
    const dates = new Set(supporting.map((item) => item.date).filter(Boolean))
    const hasRecord = supporting.some((item) => item.kind === 'record')
    const hasMemory = supporting.some((item) => item.kind === 'memory')
    if (dates.size >= 2 || (hasRecord && hasMemory)) return true
  }
  return false
}

function formatDecisionList(decisions) {
  const list = Object.values(decisions || {})
  if (list.length === 0) return '（无）'
  return list.map((item) => `${item.key}｜${item.titleSnapshot || item.key}｜${item.value}${item.reason ? `｜原因：${item.reason}` : ''}`).join('\n')
}

function formatActiveList(state) {
  const lines = []
  for (const item of asArray(state?.clues)) {
    lines.push(`- [活跃] ${item.key}｜${item.title}${item.condition ? ` → ${item.condition}` : ''}`)
  }
  for (const item of asArray(state?.watching)) {
    lines.push(`- [观察池] ${item.key}｜${item.title}${item.condition ? ` → ${item.condition}` : ''}`)
  }
  return lines.length > 0 ? lines.join('\n') : '（无）'
}

function formatAlerts(alerts) {
  const list = asArray(alerts)
  if (list.length === 0) return '（无）'
  return list.map((alert) => `- [${alert.severity || 'alert'}] ${alert.title || '规则警示'}（${asArray(alert.evidence).map((item) => item.id).filter(Boolean).join('、') || '无证据'}）`).join('\n')
}

function resolveEvidenceRefsFromRaw(input, allowed) {
  return extractEvidenceRefs(input, allowed)
}

function sanitizeGeneratedCandidate(raw, {
  allowed,
  decisions,
  seedsByKey,
  existing,
  model,
}) {
  if (!raw || typeof raw !== 'object') return undefined
  const rawKey = clean(raw.key || '', 80)
  const titleRaw = clean(raw.title || raw.label || raw.observedPattern || '', 100)
  const conditionRaw = clean(raw.condition || raw.conditionDirection || '', 100)
  const key = resolveClueKey(rawKey, titleRaw, conditionRaw)
  if (decisions[key] !== undefined) return undefined
  const catalog = catalogFor(key)
  const seed = seedsByKey.get(key)
  const title = titleRaw || catalog?.patternTitle || clean(raw.label, 100) || catalog?.condition || '健康线索'
  const condition = conditionRaw || catalog?.condition || ''
  const evidenceInput = Array.isArray(raw.evidence) ? raw.evidence : [...asArray(raw.supporting), ...asArray(raw.contradicting)]
  const evidenceIds = extractEvidenceRefs(evidenceInput, allowed)
  if (evidenceIds.length === 0) return undefined
  const reason = clean(raw.reason || raw.summary || '', 500)
  if (hasDiagnosticWording(title) || hasDiagnosticWording(condition) || hasDiagnosticWording(reason)) return undefined
  const priority = normalizePriority(raw.priority || raw.urgency || seed?.priority)
  const confidence = normalizeConfidence(raw.confidence || seed?.confidence)
  const action = normalizeStoredAction(raw.action || asArray(raw.nextSteps)[0], catalog)
  return {
    key,
    title,
    condition,
    priority,
    confidence,
    reason,
    evidenceIds,
    evidenceQuotes: asArray(evidenceInput).map((item) => ({ id: String(item?.eventId ?? item?.id ?? item?.evidenceId ?? ''), quote: clean(item?.quote, 160) })),
    missingInfo: cleanStringList(raw.missingInfo ?? raw.missing, 5, 180),
    action,
    redFlags: cleanStringList(raw.redFlags ?? raw.whenToSeekCare ?? raw.cannotMiss, 5, 180),
    source: seed !== undefined ? 'catalog+llm' : 'llm',
    seed,
    existing: existing.clues.find((item) => item.key === key),
    fromModel: true,
  }
}

function sanitizeVerificationResult(raw, context) {
  const { candidate, allowed, decisions, facts, existing, model, now } = context
  if (!raw || typeof raw !== 'object') return undefined
  const rawKey = clean(raw.key || candidate.key, 80)
  const titleRaw = clean(raw.title || candidate.title || '', 100)
  const conditionRaw = clean(raw.condition || candidate.condition || '', 100)
  const key = resolveClueKey(rawKey, titleRaw, conditionRaw)
  if (decisions[key] !== undefined) return undefined
  const catalog = catalogFor(key)
  const title = titleRaw || catalog?.patternTitle || '健康线索'
  const condition = conditionRaw || catalog?.condition || ''
  const verdictRaw = clean(raw.verdict, 20)
  const verdict = ['active', 'watching', 'drop', 'resolved'].includes(verdictRaw)
    ? verdictRaw
    : (candidate.evidenceIds.length >= 2 ? 'active' : 'watching')
  if (verdict === 'drop') return { key, verdict }

  const supportingInput = Array.isArray(raw.supporting) ? raw.supporting : (Array.isArray(raw.evidence) ? raw.evidence : asArray(candidate.evidenceIds).map((id) => ({ id })))
  let supporting = resolveEvidenceList(supportingInput, allowed, 'support', MAX_EVIDENCE)
  let contradicting = resolveEvidenceList(raw.contradicting, allowed, 'against', MAX_AGAINST)
  if (supporting.length === 0) {
    supporting = resolveEvidenceList(candidate.evidenceIds, allowed, 'support', MAX_EVIDENCE)
  }
  if (supporting.length === 0) return { key, verdict: 'drop' }
  const supportIds = new Set(supporting.map((item) => item.id))
  contradicting = contradicting.filter((item) => !supportIds.has(item.id))

  const existingActive = existing.clues.find((item) => item.key === key)
  const existingWatching = existing.watching.find((item) => item.key === key)
  const existingClue = existingActive || existingWatching
  const gate = passesEvidenceGate(supporting) || (existingActive !== undefined && supporting.length >= 1)
  let finalVerdict = verdict
  if (finalVerdict === 'active' && !gate) finalVerdict = 'watching'
  if (finalVerdict === 'resolved' && (!existingActive || contradicting.length === 0)) {
    // A "resolved" without an existing active clue or objective counter-evidence
    // is not allowed to hide a card.
    return existingActive !== undefined ? undefined : undefined
  }

  const reason = clean(raw.reason || raw.summary || candidate.reason || '', 500)
  if (hasDiagnosticWording(title) || hasDiagnosticWording(condition) || hasDiagnosticWording(reason)) return undefined
  const action = normalizeStoredAction(raw.action || candidate.action, catalog)
  const priority = normalizePriority(raw.priority || candidate.priority || 'routine')
  const confidence = normalizeConfidence(raw.confidence || candidate.confidence || 'low')
  const evidence = [...supporting, ...contradicting]
  const nowValue = now || localTimestamp()
  const clue = {
    id: existingClue?.id || newClueId(),
    key,
    stage: finalVerdict === 'active' ? 'active' : 'watching',
    title,
    condition,
    priority,
    confidence,
    summary: reason || candidate.reason || '记录中出现需要进一步了解的线索，建议和医生讨论是否需要评估。',
    action,
    evidence,
    missingInfo: uniqueBy([...cleanStringList(raw.missingInfo, 5, 180), ...candidate.missingInfo], (item) => item).slice(0, 5),
    redFlags: uniqueBy([...cleanStringList(raw.redFlags, 5, 180), ...candidate.redFlags], (item) => item).slice(0, 5),
    source: catalog ? (candidate.source === 'catalog' ? 'catalog+llm' : 'catalog+llm') : (candidate.source || 'llm'),
    firstSeenAt: existingClue?.firstSeenAt || nowValue,
    lastConfirmedAt: nowValue,
    createdAt: existingClue?.createdAt || nowValue,
    updatedAt: nowValue,
    generatedAt: nowValue,
    model: model || '',
    promptVersion: PROMPT_VERSION,
    status: existingClue?.status || 'new',
    ...(existingClue?.feedback ? { feedback: existingClue.feedback } : {}),
    ...(existingClue?.acknowledged ? { acknowledged: true } : {}),
  }
  return { key, verdict: finalVerdict, clue }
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
    /** @type {Map<string, Promise<unknown>>} state read-modify-write locks */
    this.locks = new Map()
  }

  settings() {
    const value = this.config()
    return value && typeof value === 'object' ? value : {}
  }

  hypothesesPath(personId) {
    return join(this.memory.memoryDir(personId), HYPOTHESES_FILE)
  }

  async readState(personId) {
    try {
      const raw = JSON.parse(await readFile(this.hypothesesPath(personId), 'utf8'))
      return normalizeState(raw, personId)
    } catch {
      return defaultState(personId)
    }
  }

  async writeState(personId, state) {
    const path = this.hypothesesPath(personId)
    await mkdir(dirname(path), { recursive: true })
    // Preserve the original v1 file once before the first v2 write. The backup
    // is created with exclusive-create so repeated writes never overwrite it.
    try {
      const previous = JSON.parse(await readFile(path, 'utf8'))
      if (Number(previous?.version ?? 1) < 2) {
        try {
          await writeFile(`${path}.v1.bak`, `${JSON.stringify(previous, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
        } catch {}
      }
    } catch {}
    const normalized = {
      ...state,
      version: STATE_VERSION,
      personId,
      promptVersion: state.promptVersion || PROMPT_VERSION,
      updatedAt: state.updatedAt || localTimestamp(),
    }
    const temporary = `${path}.${process.pid}.${Date.now()}.tmp`
    await writeFile(temporary, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
    let lastError
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await rename(temporary, path)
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

  /** Serialize read-modify-write state transitions for one member. */
  async serialize(personId, task) {
    const previous = this.locks.get(personId) ?? Promise.resolve()
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const tail = previous.then(() => gate, () => gate)
    this.locks.set(personId, tail)
    try {
      await previous.catch(() => {})
      return await task()
    } finally {
      release()
      if (this.locks.get(personId) === tail) this.locks.delete(personId)
    }
  }

  /** Gather all evidence, records and a stable hash of the evidence pool. */
  async evidenceData(personId) {
    const person = await this.memory.requirePerson(personId)
    const events = await this.memory.activeEvents(personId)
    const records = await this.store.listRecords(personId)
    const hash = createHash('sha1').update(JSON.stringify({
      promptVersion: PROMPT_VERSION,
      catalogVersion: CLUE_CATALOG_VERSION,
      events: events.map((event) => [event.id, event.date, event.category, event.title, event.text, event.updatedAt, event.status]),
      records: records.map((record) => [record.id, record.date, record.kind, record.summary, record.notes, record.indicators, record.rawText]),
    })).digest('hex')
    return { person, events, records, hash }
  }

  maxHypotheses() {
    const configured = Number(this.settings()?.memory?.maxAutoHypotheses)
    return Number.isFinite(configured) && configured > 0 ? Math.min(5, Math.max(1, Math.trunc(configured))) : DEFAULT_MAX_ACTIVE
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

  /** Build the expected client/tool view, deriving legacy fields on the fly. */
  toPublicClue(clue, knownEvidenceIds) {
    const catalog = catalogFor(clue.key)
    const supporting = []
    const contradicting = []
    let staleEvidence = false
    for (const item of asArray(clue.evidence)) {
      const missing = knownEvidenceIds !== undefined && knownEvidenceIds !== null && !knownEvidenceIds.has(item.id)
      if (missing) staleEvidence = true
      const publicItem = {
        id: item.id,
        quote: item.quote,
        date: item.date,
        label: item.label,
        kind: item.kind,
        ...(missing ? { missing: true, available: false } : {}),
      }
      if (item.role === 'against') contradicting.push(publicItem)
      else supporting.push(publicItem)
    }
    const label = clue.condition && clue.condition !== clue.title
      ? `${clue.title}：${clue.condition}`
      : (clue.title || clue.condition || '健康线索')
    return {
      ...clue,
      label,
      urgency: priorityToUrgency(clue.priority),
      supporting,
      contradicting,
      evidence: [...supporting.map((item) => ({ ...item, role: 'support' })), ...contradicting.map((item) => ({ ...item, role: 'against' }))],
      nextSteps: [clue.action],
      cannotMiss: [],
      whenToSeekCare: asArray(clue.redFlags),
      supportingEventIds: supporting.map((item) => item.id),
      contradictingEventIds: contradicting.map((item) => item.id),
      feedback: clue.feedback || null,
      staleEvidence,
      catalogDepartment: catalog?.department || clue.action?.department || '',
    }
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
      state = await this.serialize(personId, async () => {
        const current = await this.readState(personId)
        if ((current.analysis.status === 'pending' || current.analysis.status === 'running') && !this.hasActiveTask(personId)) {
          const next = {
            ...current,
            updatedAt: localTimestamp(),
            analysis: { ...current.analysis, status: 'error', error: '上次评估被中断，请点击「重新评估」', updatedAt: localTimestamp() },
          }
          await this.writeState(personId, next)
          return next
        }
        return current
      })
    }
    const knownEvidenceIds = new Set(buildDocuments(events, records).map((doc) => doc.id))
    const decisions = state.decisions || {}
    const active = asArray(state.clues)
      .filter((item) => decisions[item.key] === undefined)
      .map((item) => this.toPublicClue({ ...item, stage: 'active' }, knownEvidenceIds))
    const watching = asArray(state.watching).filter((item) => decisions[item.key] === undefined)
    const archive = asArray(state.archive).map((item) => this.toPublicClue(item, knownEvidenceIds))
    return {
      personId,
      analysis: state.analysis,
      alerts,
      hypotheses: active,
      clues: active,
      decisions,
      archive,
      watchingCount: watching.length,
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
      await this.serialize(personId, async () => {
        const current = await this.readState(personId)
        const next = {
          ...current,
          updatedAt: localTimestamp(),
          analysis: { ...current.analysis, status: 'idle', updatedAt: localTimestamp(), startedAt: null, error: null },
        }
        await this.writeState(personId, next)
      })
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
    if (!force && current.analysis.status === 'done' && current.evidenceHash === info.hash && current.promptVersion === PROMPT_VERSION && !this.dirty.has(personId)) {
      return await this.getState(personId)
    }
    const now = localTimestamp()
    await this.serialize(personId, async () => {
      const latest = await this.readState(personId)
      const pending = {
        ...latest,
        updatedAt: now,
        analysis: { ...latest.analysis, status: 'pending', updatedAt: now, startedAt: null, error: null },
      }
      await this.writeState(personId, pending)
    })
    const timer = setTimeout(() => {
      this.timers.delete(personId)
      void this.run(personId, { force }).catch(() => {})
    }, this.debounceMs())
    if (typeof timer.unref === 'function') timer.unref()
    this.timers.set(personId, timer)
    return await this.getState(personId)
  }

  buildGenerationPrompt({ facts, state, seeds, alerts, allowed }) {
    const seedIds = seeds.flatMap((seed) => seed.evidenceIds)
    const activeIds = asArray(state.clues).flatMap((item) => asArray(item.evidence).map((ev) => ev.id))
    const docs = selectPromptDocs(facts, {
      evidenceIds: [...seedIds, ...activeIds],
      searchTerms: seeds.flatMap((seed) => seed.searchTerms || []),
      limit: 75,
      budget: 26000,
    })
    const lines = []
    lines.push('请为以下成员做一次隐藏健康线索发现。只输出 JSON。')
    lines.push('')
    lines.push('【纵向事实画像】')
    lines.push(...renderFactsSummary(facts))
    lines.push('')
    lines.push('【规则层已命中的紧急/尽快就医警示】')
    lines.push(formatAlerts(alerts))
    lines.push('')
    lines.push('【已驳回 / 已就医排除 / 已确认的处理决定（禁止再提出同 key；禁止换同义词绕过）】')
    lines.push(formatDecisionList(state.decisions))
    lines.push('')
    lines.push('【已有线索（可用于更新证据，不要换皮重复）】')
    lines.push(formatActiveList(state))
    lines.push('')
    lines.push('【目录触发的候选方向（供重点核实；不要求全部采纳，采纳需给出有效证据）】')
    lines.push(JSON.stringify(seeds.map((seed) => ({
      key: seed.key,
      title: seed.title,
      condition: seed.condition,
      priority: seed.priority,
      prompt: seed.prompt,
      evidenceIds: seed.evidenceIds,
    })), null, 2))
    lines.push('')
    lines.push('<evidence>')
    lines.push(...docs)
    lines.push('</evidence>')
    lines.push('')
    lines.push(`今天：${new Date().toISOString().slice(0, 10)}。请只基于上面的 <evidence> 输出 JSON；没有足够证据的候选不要输出。`)
    return lines.join('\n')
  }

  buildVerificationPrompt({ facts, state, candidates, alerts }) {
    const lines = []
    lines.push('请复核下面的候选健康线索，做反方审查后只输出 JSON。')
    lines.push('')
    lines.push('【纵向事实画像】')
    lines.push(...renderFactsSummary(facts))
    lines.push('')
    lines.push('【规则层警示】')
    lines.push(formatAlerts(alerts))
    lines.push('')
    lines.push('【已驳回 / 已排除 / 已确认的处理决定（禁止恢复同 key）】')
    lines.push(formatDecisionList(state.decisions))
    lines.push('')
    lines.push('【已有活跃线索】')
    lines.push(formatActiveList(state))
    lines.push('')
    lines.push('【候选列表】')
    lines.push(JSON.stringify(candidates.map((candidate) => ({
      key: candidate.key,
      title: candidate.title,
      condition: candidate.condition,
      priority: candidate.priority,
      confidence: candidate.confidence,
      reason: candidate.reason,
      evidenceIds: candidate.evidenceIds,
      catalogPrompt: candidate.seed?.prompt || '',
    })), null, 2))
    lines.push('')
    let used = 0
    const budget = 36000
    for (const candidate of candidates) {
      const catalog = catalogFor(candidate.key)
      const docs = relatedDocs(facts, {
        evidenceIds: candidate.evidenceIds,
        searchTerms: catalog?.searchTerms || [],
        limit: 12,
      })
      const block = []
      block.push(`### 候选 ${candidate.key} 的相关原始资料`)
      for (const doc of docs) {
        const line = `[${doc.id}] ${doc.date || ''} · ${doc.kind === 'record' ? '健康记录' : '长期记忆'} · ${doc.label}\n${clean(doc.text, 500)}`
        block.push(line)
      }
      const text = block.join('\n')
      if (used + text.length > budget) break
      used += text.length
      lines.push(text)
      lines.push('')
    }
    lines.push('请对以上每个候选给出 verdict（active/watching/drop；已有活跃线索有明确客观反证时可用 resolved）。支持证据必须来自上面的资料且跨至少 2 个日期，或客观检查异常 + 相关症状/病史；不足则 watching/drop。')
    return lines.join('\n')
  }

  async generateCandidates({ info, facts, state, seeds, alerts, allowed, signal }) {
    const prompt = this.buildGenerationPrompt({ facts, state, seeds, alerts, allowed })
    const raw = await this.advisor.complete({
      system: NEEDS_CARE_SYSTEM,
      user: prompt,
      maxTokens: INFERENCE_MAX_TOKENS,
      signal,
      sessionId: `health-manager:${info.person.id}:hypotheses`,
    })
    const parsed = parseModelJson(raw)
    if (parsed === undefined || parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('模型返回的内容不是有效 JSON 对象')
    }
    const seedsByKey = new Map(seeds.map((seed) => [seed.key, seed]))
    const existing = state
    const modelSeeds = asArray(parsed.candidates)
      .map((item) => sanitizeGeneratedCandidate(item, { allowed, decisions: state.decisions, seedsByKey, existing, model: '' }))
      .filter(Boolean)
    const union = []
    const seen = new Set()
    for (const candidate of modelSeeds) {
      if (seen.has(candidate.key)) continue
      seen.add(candidate.key)
      union.push(candidate)
      if (union.length >= MAX_GENERATED_CANDIDATES) break
    }
    // Deterministic catalog seeds are always verified, even if the model forgot
    // to echo them. This preserves recall for known hidden-condition patterns.
    for (const seed of seeds) {
      if (seen.has(seed.key)) continue
      seen.add(seed.key)
      union.push({
        key: seed.key,
        title: seed.title,
        condition: seed.condition,
        priority: seed.priority,
        confidence: seed.confidence,
        reason: seed.reason,
        evidenceIds: seed.evidenceIds,
        evidenceQuotes: [],
        missingInfo: [],
        action: normalizeStoredAction({ type: 'doctor', department: seed.department, text: `建议带资料到${seed.department || '相关科室'}门诊评估是否需要进一步检查。`, timeframe: seed.timeframe }, catalogFor(seed.key)),
        redFlags: [],
        source: 'catalog',
        seed,
        existing: existing.clues.find((item) => item.key === seed.key),
        fromModel: false,
      })
      if (union.length >= MAX_GENERATED_CANDIDATES) break
    }
    return {
      candidates: union,
      summary: clean(parsed.summary || '', 800),
      questions: cleanStringList(parsed.questions, 5, 160),
    }
  }

  async verifyCandidates({ info, facts, state, candidates, alerts, allowed, signal, now }) {
    if (candidates.length === 0) return []
    const prompt = this.buildVerificationPrompt({ facts, state, candidates, alerts })
    const raw = await this.advisor.complete({
      system: VERIFY_SYSTEM,
      user: prompt,
      maxTokens: VERIFY_MAX_TOKENS,
      signal,
      sessionId: `health-manager:${info.person.id}:hypotheses-verify`,
    })
    const parsed = parseModelJson(raw)
    if (parsed === undefined || parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('复核阶段返回的内容不是有效 JSON 对象')
    }
    const results = asArray(parsed.results)
    if (results.length === 0 && candidates.length > 0) {
      // An explicit empty results array means all candidates were dropped.
      return []
    }
    const byKey = new Map()
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index]
      const result = results.find((item) => resolveClueKey(item?.key, item?.title, item?.condition) === candidate.key)
        ?? results[index]
      if (result === undefined) continue
      byKey.set(candidate.key, result)
    }
    const verified = []
    for (const candidate of candidates) {
      const result = byKey.get(candidate.key)
      if (result === undefined) continue
      const sanitized = sanitizeVerificationResult(result, {
        candidate,
        allowed,
        decisions: state.decisions,
        facts,
        existing: state,
        model: info.model || '',
        now,
      })
      if (sanitized !== undefined) verified.push(sanitized)
    }
    return verified
  }

  mergeVerifiedState(latest, verified, { now, maxActive, model }) {
    const decisions = { ...latest.decisions }
    let active = asArray(latest.clues).filter((item) => decisions[item.key] === undefined).map((item) => ({ ...item, stage: 'active' }))
    let watching = asArray(latest.watching).filter((item) => decisions[item.key] === undefined && !active.some((clue) => clue.key === item.key)).map((item) => ({ ...item, stage: 'watching' }))
    let archive = asArray(latest.archive).slice()
    const archiveClue = (clue, reason) => {
      archive = archive.filter((item) => item.key !== clue.key)
      archive.push({ ...clue, stage: 'active', archiveReason: reason, archivedAt: now })
      if (archive.length > MAX_ARCHIVE) archive = archive.slice(-MAX_ARCHIVE)
    }

    for (const result of verified) {
      if (decisions[result.key] !== undefined) continue
      if (result.verdict === 'drop') continue
      if (result.verdict === 'resolved') {
        const index = active.findIndex((item) => item.key === result.key)
        if (index >= 0) {
          archiveClue(active[index], 'resolved')
          active = active.filter((item) => item.key !== result.key)
        }
        watching = watching.filter((item) => item.key !== result.key)
        continue
      }
      if (result.clue === undefined || result.clue === null) continue
      const incoming = { ...result.clue }
      const activeIndex = active.findIndex((item) => item.key === incoming.key)
      const watchingIndex = watching.findIndex((item) => item.key === incoming.key)
      if (activeIndex >= 0) {
        if (result.verdict === 'active') {
          active[activeIndex] = mergeActiveClue(active[activeIndex], incoming, now)
        }
        continue
      }
      if (watchingIndex >= 0) {
        if (result.verdict === 'active' && active.length < maxActive) {
          const merged = mergeActiveClue(watching[watchingIndex], { ...incoming, stage: 'active' }, now)
          watching.splice(watchingIndex, 1)
          active.push(merged)
        } else {
          watching[watchingIndex] = { ...watching[watchingIndex], ...incoming, id: watching[watchingIndex].id, firstSeenAt: watching[watchingIndex].firstSeenAt || now, stage: 'watching', updatedAt: now, lastConfirmedAt: now }
        }
        continue
      }
      if (result.verdict === 'active' && active.length < maxActive) {
        active.push(mergeActiveClue(undefined, { ...incoming, stage: 'active' }, now))
      } else if (watching.length < MAX_WATCHING) {
        watching.push({ ...incoming, stage: 'watching' })
      }
    }

    const sortClues = (list, activeMode) => list.slice().sort((left, right) => {
      const pr = (PRIORITY_RANK[left.priority] ?? 9) - (PRIORITY_RANK[right.priority] ?? 9)
      if (pr !== 0) return pr
      const cr = (CONFIDENCE_RANK[left.confidence] ?? 9) - (CONFIDENCE_RANK[right.confidence] ?? 9)
      if (cr !== 0) return cr
      return String(right.lastConfirmedAt || right.updatedAt || '').localeCompare(String(left.lastConfirmedAt || left.updatedAt || ''))
    })
    active = sortClues(active, true)
    watching = sortClues(watching, false).slice(0, MAX_WATCHING)
    return {
      ...latest,
      clues: active,
      watching,
      archive,
      decisions,
      promptVersion: PROMPT_VERSION,
      updatedAt: now,
    }
  }

  /** Run the generation + verification pipeline and persist once atomically. */
  async executeRun(personId, { startedAt, signal, model }) {
    if (!this.inferenceEnabled()) {
      return await this.serialize(personId, async () => {
        const current = await this.readState(personId)
        const next = {
          ...current,
          updatedAt: localTimestamp(),
          analysis: { ...current.analysis, status: 'idle', updatedAt: localTimestamp(), startedAt: null, error: null },
        }
        await this.writeState(personId, next)
        return next
      })
    }
    const info = await this.evidenceData(personId)
    const facts = buildFacts({ person: info.person, events: info.events, records: info.records, catalog: CLUE_CATALOG, now: new Date() })
    const recentDays = Number(this.settings()?.memory?.alertRecentDays) > 0 ? Number(this.settings().memory.alertRecentDays) : 14
    const alerts = evaluateRules(info.person, info.events, info.records, { recentDays }).alerts
    const existing = await this.readState(personId)
    const allowed = buildEvidenceMap(facts.docs)
    const seedCandidates = triggerCatalog(facts).filter((seed) => existing.decisions[seed.key] === undefined)
    const generation = await this.generateCandidates({ info, facts, state: existing, seeds: seedCandidates, alerts, allowed, signal })
    const now = localTimestamp()
    const verified = await this.verifyCandidates({
      info: { ...info, model },
      facts,
      state: existing,
      candidates: generation.candidates,
      alerts,
      allowed,
      signal,
      now,
    })
    return await this.serialize(personId, async () => {
      const latest = await this.readState(personId)
      const merged = this.mergeVerifiedState(latest, verified, { now, maxActive: this.maxHypotheses(), model })
      const finished = {
        ...merged,
        evidenceHash: info.hash,
        promptVersion: PROMPT_VERSION,
        summary: generation.summary || latest.summary || '',
        questions: generation.questions.length > 0 ? generation.questions : (latest.questions || []),
        analysis: { status: 'done', startedAt, updatedAt: now, error: null, model },
        updatedAt: now,
      }
      await this.writeState(personId, finished)
      return finished
    })
  }

  /** Run the pipeline once, persist done/error, and keep previous clues on error. */
  async run(personId, options = {}) {
    if (this.running.has(personId)) {
      this.dirty.add(personId)
      return await this.running.get(personId)
    }
    const startedAt = localTimestamp()
    const controller = new AbortController()
    this.controllers.set(personId, controller)
    const task = (async () => {
      let model = ''
      try {
        const route = await this.advisor.resolveModel()
        if (route && route.provider && route.model) model = `${route.provider}/${route.model}`
      } catch {}
      await this.serialize(personId, async () => {
        const current = await this.readState(personId)
        await this.writeState(personId, {
          ...current,
          updatedAt: startedAt,
          analysis: { ...current.analysis, status: 'running', startedAt, updatedAt: startedAt, error: null, model: model || current.analysis.model || null },
        })
      })
      try {
        await this.executeRun(personId, { startedAt, signal: controller.signal, model })
      } catch (error) {
        const now = localTimestamp()
        await this.serialize(personId, async () => {
          const current = await this.readState(personId)
          const message = error instanceof Error ? error.message : String(error)
          await this.writeState(personId, {
            ...current,
            updatedAt: now,
            analysis: {
              ...current.analysis,
              status: 'error',
              startedAt,
              updatedAt: now,
              error: `健康线索评估暂时失败：${message}`.slice(0, 400),
            },
          })
        })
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

  /**
   * Record user/clinician feedback. `helpful` acknowledges an active clue;
   * dismissed/ruled-out/confirmed become durable decisions; `restore` removes
   * a decision and puts the archived clue back (manual restore only).
   */
  async feedback(personId, hypothesisId, feedback, options = {}) {
    await this.memory.requirePerson(personId)
  const value = normalizeDecisionValue(feedback)
    if (value === '') throw Object.assign(new Error('未知的反馈类型'), { statusCode: 400 })
    const id = String(hypothesisId ?? '')
    if (id.length === 0) throw Object.assign(new Error('缺少线索标识'), { statusCode: 400 })
    await this.serialize(personId, async () => {
      let state = await this.readState(personId)
      const now = localTimestamp()
      const findIn = (list) => asArray(list).find((item) => item.id === id || item.key === id)
      let target = findIn(state.clues) || findIn(state.watching) || findIn(state.archive)
      const decisionByClueId = Object.values(state.decisions).find((item) => item && item.clueId === id)
      const existingDecision = state.decisions[id] || (target !== undefined ? state.decisions[target.key] : undefined) || decisionByClueId
      const key = target?.key || existingDecision?.key || id

      if (value === 'helpful') {
        const active = findIn(state.clues)
        if (active === undefined) throw Object.assign(new Error('这条健康线索不存在或已被更新'), { statusCode: 404 })
        state.clues = state.clues.map((item) => item.id === active.id ? { ...item, status: 'supported', feedback: 'helpful', acknowledged: true, feedbackAt: now, updatedAt: now } : item)
        await this.writeState(personId, { ...state, updatedAt: now })
        return
      }

      if (value === 'restore') {
        if (state.decisions[key] === undefined) throw Object.assign(new Error('这条线索没有被驳回或排除'), { statusCode: 404 })
        delete state.decisions[key]
        const archiveIndex = state.archive.findIndex((item) => item.key === key)
        if (archiveIndex >= 0) {
          const archived = state.archive[archiveIndex]
          state.archive.splice(archiveIndex, 1)
          const existsActive = state.clues.some((item) => item.key === key)
          const existsWatching = state.watching.some((item) => item.key === key)
          if (!existsActive && !existsWatching) {
            const { archiveReason, archivedAt, ...restored } = archived
            const clue = { ...restored, stage: 'active', status: 'new', updatedAt: now, lastConfirmedAt: now }
            delete clue.feedback
            delete clue.feedbackAt
            delete clue.acknowledged
            if (state.clues.length >= this.maxHypotheses()) state.watching.push({ ...clue, stage: 'watching' })
            else state.clues.push(clue)
          }
        }
        await this.writeState(personId, { ...state, updatedAt: now })
        return
      }

      if (!DECISION_VALUES.includes(value)) throw Object.assign(new Error('未知的反馈类型'), { statusCode: 400 })
      if (target === undefined && existingDecision === undefined) {
        throw Object.assign(new Error('这条健康线索不存在或已被更新'), { statusCode: 404 })
      }
      const snapshotSource = target || {
        id: existingDecision?.clueId || '',
        key,
        title: existingDecision?.titleSnapshot || '',
        condition: existingDecision?.conditionSnapshot || '',
      }
      if (target !== undefined) {
        if (state.clues.some((item) => item.id === target.id)) {
          state.clues = state.clues.filter((item) => item.id !== target.id)
        }
        if (state.watching.some((item) => item.id === target.id)) {
          state.watching = state.watching.filter((item) => item.id !== target.id)
        }
        state.archive = state.archive.filter((item) => item.key !== key)
        state.archive.push({ ...target, stage: 'active', archiveReason: value, archivedAt: now })
        if (state.archive.length > MAX_ARCHIVE) state.archive = state.archive.slice(-MAX_ARCHIVE)
      }
      state.decisions[key] = {
        key,
        value,
        clueId: snapshotSource.id || '',
        reason: clean(options?.reason || existingDecision?.reason || '', 240),
        at: now,
        source: 'user',
        titleSnapshot: snapshotSource.title || existingDecision?.titleSnapshot || '',
        conditionSnapshot: snapshotSource.condition || existingDecision?.conditionSnapshot || '',
      }
      await this.writeState(personId, { ...state, updatedAt: now })
    })
    return await this.getState(personId)
  }

  /**
   * Merge hypotheses from a validated deep analysis into the same clue pool.
   * The Agent itself stays read-only; this method only accepts the already
   * validated result and never overrides a user decision.
   */
  async importExternalClues(personId, rawHypotheses, options = {}) {
    const list = asArray(rawHypotheses)
    if (list.length === 0) return await this.getState(personId)
    let info
    try {
      info = await this.evidenceData(personId)
    } catch {
      return await this.getState(personId)
    }
    const facts = buildFacts({ person: info.person, events: info.events, records: info.records, catalog: CLUE_CATALOG, now: new Date() })
    const allowed = buildEvidenceMap(facts.docs)
    const source = typeof options.source === 'string' && options.source.length > 0 ? options.source : 'deep'
    const model = typeof options.model === 'string' ? options.model : ''
    await this.serialize(personId, async () => {
      const latest = await this.readState(personId)
      const decisions = latest.decisions || {}
      let active = asArray(latest.clues).filter((item) => decisions[item.key] === undefined).map((item) => ({ ...item, stage: 'active' }))
      let watching = asArray(latest.watching).filter((item) => decisions[item.key] === undefined).map((item) => ({ ...item, stage: 'watching' }))
      const now = localTimestamp()
      const maxActive = this.maxHypotheses()
      for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue
        const label = clean(raw.label || raw.title || raw.condition || raw.conditionDirection || '', 100)
        if (label.length === 0) continue
        const rawCondition = clean(raw.condition || raw.conditionDirection || '', 100)
        const key = resolveClueKey(raw.key, raw.title || raw.label || '', rawCondition || label)
        if (decisions[key] !== undefined) continue
        const catalog = catalogFor(key)
        const supporting = resolveEvidenceList(raw.supporting, allowed, 'support', MAX_EVIDENCE)
        const contradicting = resolveEvidenceList(raw.contradicting, allowed, 'against', MAX_AGAINST).filter((item) => !supporting.some((sup) => sup.id === item.id))
        if (supporting.length === 0) continue
        const evidence = [...supporting, ...contradicting]
        const existingActive = active.find((item) => item.key === key)
        const existingWatching = watching.find((item) => item.key === key)
        const existingClue = existingActive || existingWatching
        const priority = normalizePriority(raw.priority || raw.urgency || existingClue?.priority)
        const confidence = normalizeConfidence(raw.confidence || existingClue?.confidence)
        const title = existingClue?.title || clean(raw.title || raw.label || '', 100) || catalog?.patternTitle || catalog?.condition || '健康线索'
        const condition = existingClue?.condition || rawCondition || catalog?.condition || ''
        if (hasDiagnosticWording(title) || hasDiagnosticWording(condition) || hasDiagnosticWording(clean(raw.summary || raw.reason || '', 500))) continue
        const action = normalizeStoredAction(raw.action || asArray(raw.nextSteps)[0] || existingClue?.action, catalog)
        const incoming = {
          id: existingClue?.id || newClueId(),
          key,
          stage: existingActive ? 'active' : (existingWatching?.stage || 'watching'),
          title,
          condition,
          priority,
          confidence,
          summary: clean(raw.summary || raw.reason || existingClue?.summary || '', 500),
          action,
          evidence: uniqueBy([...asArray(existingClue?.evidence), ...evidence], (item) => `${item.role}:${item.id}`).slice(0, MAX_EVIDENCE + MAX_AGAINST),
          missingInfo: uniqueBy([...asArray(existingClue?.missingInfo), ...cleanStringList(raw.missingInfo, 5, 180)], (item) => item).slice(0, 5),
          redFlags: uniqueBy([...asArray(existingClue?.redFlags), ...cleanStringList(raw.redFlags ?? raw.whenToSeekCare ?? raw.cannotMiss, 5, 180)], (item) => item).slice(0, 5),
          source: existingClue?.source && existingClue.source !== 'llm' ? existingClue.source : source,
          firstSeenAt: existingClue?.firstSeenAt || now,
          lastConfirmedAt: now,
          createdAt: existingClue?.createdAt || now,
          updatedAt: now,
          generatedAt: now,
          model: model || existingClue?.model || '',
          promptVersion: PROMPT_VERSION,
          status: existingClue?.status || 'new',
          ...(existingClue?.feedback ? { feedback: existingClue.feedback } : {}),
          ...(existingClue?.acknowledged ? { acknowledged: true } : {}),
          ...(typeof options.analysisId === 'string' ? { analysisId: options.analysisId } : {}),
        }
        if (existingActive) {
          active = active.map((item) => item.key === key ? mergeActiveClue(item, incoming, now) : item)
        } else if (existingWatching) {
          if (active.length < maxActive) {
            watching = watching.filter((item) => item.key !== key)
            active.push(mergeActiveClue(existingWatching, incoming, now))
          } else {
            watching = watching.map((item) => item.key === key ? { ...incoming, stage: 'watching' } : item)
          }
        } else if (active.length < maxActive) {
          active.push({ ...incoming, stage: 'active' })
        } else if (watching.length < MAX_WATCHING) {
          watching.push({ ...incoming, stage: 'watching' })
        }
      }
      const merged = this.mergeVerifiedState({ ...latest, clues: active, watching, decisions }, [], { now, maxActive, model })
      await this.writeState(personId, merged)
    })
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

export {
  HYPOTHESES_FILE,
  STATE_VERSION,
  PROMPT_VERSION,
  SYSTEM_PROMPT,
  NEEDS_CARE_SYSTEM,
  VERIFY_SYSTEM,
  defaultState,
  normalizeState,
  FEEDBACK_STATUS,
}
