/**
 * Cross-layer UI contract check for the deep-analysis (Agent mode) tab.
 *
 * Uses the real Host snapshot + validator to build a validated DeepResult and
 * an AnalysisView shaped like `deepAnalysis.state`/`get`, then renders the
 * real client.js deep UI with the stubbed React pattern from render-check.mjs.
 * Catches backend/frontend contract drift without a browser, model, or network.
 *
 * Run: node test/deep-ui-check.mjs
 */
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HealthStore } from '../host/store.js'
import { HealthMemory } from '../host/memory.js'
import { buildDeepSnapshot, snapshotSources, DEEP_PROMPT_VERSION } from '../host/deep-snapshot.js'
import { validateDeepSubmission } from '../host/deep-validate.js'

const failures = []
let lastRenderErrors = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ok  ${name}`)
  else {
    failures.push(name)
    console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`)
  }
}

// ---------------------------------------------------------------- stub React
let stateQueue = []
let definition
const fakeReact = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (initial) => {
    const value = stateQueue.length > 0 ? stateQueue.shift() : typeof initial === 'function' ? initial() : initial
    return [value, () => {}]
  },
  useEffect: () => {},
  useCallback: (fn) => fn,
  useRef: (value) => ({ current: value }),
  Fragment: 'Fragment',
}
globalThis.window = { __ModuleLoader__: { load: (value) => { definition = value } }, innerWidth: 1440 }
globalThis.document = undefined

/** Recursively invoke function components and walk the produced element tree. */
function walk(node, path) {
  if (node === null || node === undefined || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return
  if (Array.isArray(node)) {
    node.forEach((child, index) => walk(child, `${path}[${index}]`))
    return
  }
  if (typeof node !== 'object') return
  const { type, props, children } = node
  if (typeof type === 'function') {
    const name = type.name || 'component'
    try {
      const produced = type({ ...props, children: children.length > 0 ? children : props?.children })
      walk(produced, `${path}/${name}`)
    } catch (error) {
      failures.push(`${path}/${name}: ${error && error.stack ? error.stack.split('\n').slice(0, 3).join(' | ') : error}`)
    }
    return
  }
  walk(children, path)
  if (props && props.children) walk(props.children, `${path}.props.children`)
}

/** Collect visible text from an element tree, expanding function components. */
function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (typeof node !== 'object') return ''
  const { type, props, children } = node
  if (typeof type === 'function') {
    const produced = type({ ...props, children: children.length > 0 ? children : props?.children })
    return textOf(produced)
  }
  const valueText = type === 'textarea' || type === 'input'
    ? (props && props.value !== undefined && props.value !== null ? String(props.value) : '')
    : ''
  return [valueText, textOf(children), props && props.children ? textOf(props.children) : ''].filter(Boolean).join(' ')
}

/** Count occurrences of a pattern in the expanded tree (attributes + text). */
function countIn(node, pattern, seen = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return 0
  if (typeof node === 'string' || typeof node === 'number') return pattern.test(String(node)) ? 1 : 0
  if (Array.isArray(node)) return node.reduce((total, child) => total + countIn(child, pattern, seen), 0)
  if (typeof node !== 'object' || seen.includes(node)) return 0
  seen.push(node)
  const { type, props, children } = node
  if (typeof type === 'function') {
    try {
      return countIn(type({ ...props, children: children.length > 0 ? children : props?.children }), pattern, seen)
    } catch {
      return 0
    }
  }
  let count = countIn(children, pattern, seen)
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (key === 'children' || typeof value === 'function') continue
      if (typeof value === 'string' && pattern.test(value)) count += 1
      else if (key === 'style' && value && typeof value === 'object') {
        // no text expected, skip
      }
    }
    if (props.children) count += countIn(props.children, pattern, seen)
  }
  return count
}

function render(component, props = {}, width = 1440) {
  const failuresBefore = failures.length
  lastRenderErrors = []
  try { globalThis.window.innerWidth = width } catch {}
  stateQueue = []
  let tree
  try {
    tree = component(props)
  } catch (error) {
    failures.push(`${component.name || 'component'} render threw: ${error && error.stack ? error.stack.split('\n').slice(0, 4).join(' | ') : error}`)
    lastRenderErrors = failures.slice(failuresBefore)
    return ''
  }
  walk(tree, component.name || 'component')
  stateQueue = []
  const text = textOf(tree)
  lastRenderErrors = failures.slice(failuresBefore)
  return text
}

// Build the real client module with deep components exposed for this check.
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(
  "    return {\n      inject: ['slots'],",
  "    return {\n      __test: { DeepAnalysisTab, DeepUpgradeNudge, DeepConfirmDialog, DeepRunningView, DeepSummaryCard },\n      inject: ['slots'],",
)
new Function(source)()
const exported = definition.factory((name) => {
  if (name === 'react') return fakeReact
  throw new Error(`unexpected require(${name})`)
})
const ui = exported.__test || {}
const requiredComponents = ['DeepAnalysisTab', 'DeepUpgradeNudge', 'DeepConfirmDialog', 'DeepRunningView']
check('client exposes deep UI components for the contract check', requiredComponents.every((name) => typeof ui[name] === 'function'), requiredComponents.filter((name) => typeof ui[name] !== 'function').join(', '))

// ----------------------------------------------------- real store + snapshot
const root = await mkdtemp(join(tmpdir(), 'dsh-deep-ui-'))
const store = new HealthStore(root)
await store.init()
const memory = new HealthMemory({ store })
const person = await store.createPerson({ name: '界面测试成员', sex: 'female', birthDate: '1984-05-01', heightCm: 165 })
const dec = await store.addRecord(person.id, {
  kind: 'checkup', date: '2026-12-20',
  summary: '血脂、肝酶轻度升高，建议复查',
  notes: '建议近期复查肝功能与血脂',
  indicators: [
    { name: 'LDL-C', value: 3.8, unit: 'mmol/L', refLow: 0, refHigh: 3.4 },
    { name: 'ALT', value: 58, unit: 'U/L', refLow: 7, refHigh: 40 },
  ],
  rawText: '体检小结：LDL-C 3.8 mmol/L，ALT 58 U/L。',
})
const oct = await store.addRecord(person.id, {
  kind: 'checkup', date: '2026-10-12',
  summary: '既往体检基本正常',
  indicators: [
    { name: 'LDL-C', value: 3.1, unit: 'mmol/L', refLow: 0, refHigh: 3.4 },
    { name: 'ALT', value: 36, unit: 'U/L', refLow: 7, refHigh: 40 },
  ],
})
const chest = await memory.addEvent(person.id, { date: '2026-11-02', category: 'symptom', text: '11 月 2 日夜里胸闷、心悸约 10 分钟，没有胸痛。' })
const statin = await memory.addEvent(person.id, { date: '2026-11-20', category: 'medication', text: '11 月 20 日开始服用阿托伐他汀 10 mg 每晚，医生建议复查肝酶。' })
const fatigue = await memory.addEvent(person.id, { date: '2026-12-05', category: 'symptom', text: '12 月 5 日近两周乏力、食欲差，还没有复查肝功能。' })

const inferenceStub = {
  async getState() {
    return {
      analysis: { status: 'done', updatedAt: '2026-12-26T00:45:00', startedAt: '2026-12-26T00:44:50', error: null, model: 'deepseek/deepseek-v4.1-flash' },
      alerts: [],
      hypotheses: [
        {
          id: 'h_quick1', label: '血脂偏高相关风险？', urgency: 'see-doctor', confidence: 'moderate',
          summary: '快速通道的参考方向。', supporting: [{ id: dec.record.id, quote: 'LDL-C 3.8 mmol/L' }], contradicting: [], missingInfo: [], nextSteps: [],
        },
      ],
      summary: '快速通道参考结论', questions: [],
    }
  },
}

let snapshot
let validated
let view
let deepStateDone
try {
  snapshot = await buildDeepSnapshot({
    store, memory, inference: inferenceStub, personId: person.id, target: { kind: 'person' }, now: new Date('2026-12-26T00:48:15'),
  })
  const rawSubmission = {
    summary: '结合近期体检与长期记忆，胸闷症状需要尽快就医评估；肝酶升高与近期用药时间接近，需由医生复核；部分信息不足。',
    overallRiskLevel: 'medium',
    hypotheses: [
      {
        label: '胸闷症状需尽快就医评估',
        urgency: 'urgent', confidence: 'moderate',
        summary: '近期有夜间胸闷、心悸记录，同时存在血脂等风险因素；建议心内科门诊评估，若再次发作或出现胸痛、气短请立即就医。',
        supporting: [
          { eventId: chest.id, quote: '夜里胸闷、心悸约 10 分钟' },
          { eventId: dec.record.id, quote: '低密度脂蛋白胆固醇 3.8 mmol/L' },
        ],
        contradicting: [],
        missingInfo: ['胸闷是否与活动或情绪相关？', '是否伴随出汗或呼吸困难？'],
        nextSteps: [
          { type: 'doctor', text: '尽快至心内科门诊评估，携带两次体检与用药记录', timeframe: '1 周内' },
          { type: 'monitor', text: '如再次发作，记录持续时间与伴随症状', timeframe: '即日起' },
        ],
        cannotMiss: ['再次出现胸痛、明显气短或大汗时请立即拨打 120 或前往急诊。'],
        whenToSeekCare: ['胸痛、呼吸困难、晕厥或大汗时立即就医。'],
      },
      {
        label: '肝酶升高需复核，可能与近期用药相关',
        urgency: 'see-doctor', confidence: 'moderate',
        summary: 'ALT 较用药前上升，时间上与开始服用阿托伐他汀接近；需要联系开药医生复查肝功能，不建议自行停药或调整剂量。',
        supporting: [
          { eventId: dec.record.id, quote: '谷丙转氨酶(ALT) 58 U/L' },
          { eventId: statin.id, quote: '开始服用阿托伐他汀 10 mg 每晚' },
          { eventId: fatigue.id, quote: '近两周乏力、食欲差' },
        ],
        contradicting: [{ eventId: oct.record.id, quote: '谷丙转氨酶(ALT) 36 U/L' }],
        missingInfo: ['是否饮酒或自行服用其他保健品？'],
        nextSteps: [
          { type: 'doctor', text: '联系开药医生复查肝功能，评估是否需要调整方案', timeframe: '1–2 周内' },
        ],
        cannotMiss: ['如出现皮肤或眼白发黄、尿色明显加深，请尽快就医。'],
        whenToSeekCare: ['出现黄疸、持续呕吐或明显腹痛时尽快就医。'],
      },
      {
        label: '近期复查依从性信息不足',
        urgency: 'insufficient', confidence: 'low',
        summary: '目前只有开始用药的记录，没有看到后续复查结果，暂不能判断用药后的变化。',
        supporting: [{ eventId: statin.id, quote: '建议复查肝酶' }],
        contradicting: [],
        missingInfo: ['开始用药后是否已经复查过肝功能？结果如何？'],
        nextSteps: [{ type: 'test', text: '如尚未复查，联系开药医生安排肝功能复查', timeframe: '1–2 周内' }],
        cannotMiss: [],
        whenToSeekCare: [],
      },
    ],
    advice: {
      summary: '胸闷与肝酶升高需要医生复核；血脂偏高需要结合整体风险评估。',
      overallRiskLevel: 'medium',
      systems: [
        { system: '脂蛋白结构与脂质转运系统', status: '关注', finding: 'LDL-C 3.8 mmol/L，高于参考范围，且较 10 月的 3.1 mmol/L 上升。', advice: '减少饱和脂肪与反式脂肪，规律有氧运动，由医生结合整体风险确定目标。' },
        { system: '肝脏与蛋白稳态系统', status: '关注', finding: 'ALT 58 U/L 高于参考范围，10 月为 36 U/L；开始阿托伐他汀后出现乏力、食欲差。', advice: '联系开药医生复查肝功能，不要自行停药或调整剂量。' },
        { system: '代谢失衡系统', status: '数据不足', finding: '缺少血糖、糖化血红蛋白与腰围等指标，暂不做判断。', advice: '可补充空腹血糖、HbA1c 与腰围记录。' },
      ],
      risks: [
        { level: 'high', system: '心血管老化系统', title: '胸闷症状需尽快就医评估', detail: '近期有夜间胸闷、心悸记录，建议 1 周内至心内科门诊评估；再次发作时立即就医。' },
        { level: 'medium', system: '肝脏与蛋白稳态系统', title: '肝酶升高与近期用药风险', detail: 'ALT 较用药前升高，时间上与开始阿托伐他汀接近；建议 1–2 周内复查肝功能，由开药医生判断。' },
      ],
      diet: [
        { title: '减少饱和脂肪与反式脂肪', detail: '少吃肥肉、油炸食品和加工肉，烹调油适量。' },
        { title: '增加可溶性膳食纤维', detail: '每天安排燕麦、豆类、苹果、柑橘等食物。' },
        { title: '避免饮酒与自行加用保健品', detail: '在肝功能复查前避免饮酒，不自行服用护肝类保健品或偏方。' },
      ],
      fitness: [
        { title: '从低强度有氧开始', detail: '在胸闷原因明确前，先进行快走、骑车等温和运动，每周 3–5 次。' },
        { title: '避免突然高强度运动', detail: '如运动中出现胸闷、气短或明显不适，请立即停止并就医。' },
        { title: '逐步加入抗阻训练', detail: '在医生评估后从弹力带、自重训练开始，每周 2 次。' },
      ],
      monitoring: [
        { title: '心内科门诊评估', detail: '携带两次体检报告和用药记录，评估是否需要心电图等检查（1 周内）。' },
        { title: '复查肝功能', detail: '复查 ALT、AST、GGT 等，由开药医生判断是否与用药相关（1–2 周内）。' },
      ],
      trend: [
        'LDL-C 从 3.1 升至 3.8 mmol/L，较 10 月上升，建议结合饮食、运动与用药情况由医生评估。',
        'ALT 从 36 升至 58 U/L，时间上出现在开始服用阿托伐他汀之后，需要医生复核。',
      ],
    },
    adviceCitations: [
      { path: 'risks[0]', eventIds: [chest.id, dec.record.id] },
      { path: 'risks[1]', eventIds: [dec.record.id, statin.id] },
      { path: 'systems[0]', eventIds: [dec.record.id, oct.record.id] },
      { path: 'systems[1]', eventIds: [dec.record.id, statin.id, fatigue.id] },
      { path: 'trend[0]', eventIds: [dec.record.id, oct.record.id] },
      { path: 'trend[1]', eventIds: [dec.record.id, oct.record.id, statin.id] },
    ],
  }
  validated = validateDeepSubmission(rawSubmission, snapshot, { now: '2026-12-26T00:49:00', model: 'deepseek/deepseek-v4.1-flash' })
  check('real host validator accepts the UI fixture', validated.ok === true, validated.ok ? '' : validated.errors.join('; '))

  const result = validated.result || {}
  const evidenceIds = new Set(result.citations.map((item) => item.eventId))
  const quickIds = [dec.record.id, oct.record.id]
  const newer = Array.from(evidenceIds).filter((id) => !quickIds.includes(id))
  view = {
    id: 'd_ui0check01', personId: person.id, status: 'done', target: { kind: 'person' }, focus: 'all',
    trigger: { kind: 'suggestion', reasons: [{ code: 'conflict', label: '存在相反证据' }, { code: 'multiple_urgent', label: '2 条需尽快评估' }] },
    createdAt: '2026-12-26T00:48:15', startedAt: '2026-12-26T00:48:16', finishedAt: '2026-12-26T00:49:04', durationMs: 48000,
    model: { provider: 'deepseek', model: 'deepseek-v4.1-flash' },
    sessionId: 'deep_ui0check01', promptVersion: DEEP_PROMPT_VERSION,
    stale: false, overallRiskLevel: result.overallRiskLevel, summary: result.summary,
    evidence: {
      hash: snapshot.hash, snapshotAt: snapshot.builtAt, recordCount: snapshot.stats.recordCount, eventCount: snapshot.stats.eventCount,
      sources: snapshotSources(snapshot),
    },
    budget: { maxSteps: 6, maxToolCalls: 10, timeLimitMs: 120000, softWarnMs: 90000, maxOutputTokens: 8000 },
    progress: { steps: 4, toolCalls: 5, elapsedMs: 48000, maxSteps: 6, maxToolCalls: 10, timeLimitMs: 120000, softWarnMs: 90000 },
    trace: [
      { type: 'snapshot', at: '2026-12-26T00:48:16', durationMs: 12, summary: '记录 2 条 · 记忆 3 条' },
      {
        type: 'step', step: 1, at: '2026-12-26T00:48:16', durationMs: 8200, summary: '调用 2 个工具',
        tools: [
          { name: 'deep_overview', label: '读取基线概况与快速结果', durationMs: 12, status: 'ok', resultSummary: '记录 2 · 记忆 3' },
          { name: 'deep_search_memory', label: '检索长期记忆：胸闷 / 心悸', durationMs: 5, status: 'ok', resultSummary: '1 条匹配' },
        ],
      },
      {
        type: 'step', step: 2, at: '2026-12-26T00:48:24', durationMs: 14000, summary: '调用 3 个工具',
        tools: [
          { name: 'deep_get_record', label: '查看体检记录 2026-12-20', durationMs: 6, status: 'ok', resultSummary: '17 项指标' },
          { name: 'deep_get_record', label: '查看体检记录 2026-10-12', durationMs: 4, status: 'ok', resultSummary: '15 项指标' },
          { name: 'deep_search_memory', label: '检索长期记忆：他汀 / 肝酶', durationMs: 7, status: 'ok', resultSummary: '2 条匹配' },
        ],
      },
      {
        type: 'step', step: 3, at: '2026-12-26T00:48:38', durationMs: 18000, summary: '调用 2 个工具',
        tools: [
          { name: 'deep_search_memory', label: '检索长期记忆：乏力 / 食欲', durationMs: 8, status: 'ok', resultSummary: '1 条匹配' },
          { name: 'deep_trends', label: '查看趋势：LDL-C / ALT', durationMs: 5, status: 'ok', resultSummary: '2 项指标' },
        ],
      },
      {
        type: 'step', step: 4, at: '2026-12-26T00:48:56', durationMs: 8200, summary: '提交分析结果',
        tools: [{ name: 'submit_deep_analysis', label: '提交分析结果', durationMs: 3200, status: 'ok', resultSummary: '校验通过 · 7 条引用' }],
      },
    ],
    result,
    validation: { checked: true, citations: result.citations.length, warnings: [] },
    overlap: { quickEvidenceIds: quickIds, newEvidenceCount: newer.length, citedEvidenceCount: evidenceIds.size, quickCitedCount: quickIds.length },
    error: null,
  }
  deepStateDone = {
    available: true,
    model: { provider: 'deepseek', model: 'deepseek-v4.1-flash' },
    suggestion: {
      recommended: true,
      reasons: [
        { code: 'conflict', label: '存在相反证据', detail: '1 条假设有反证' },
        { code: 'multiple_urgent', label: '2 条需尽快评估' },
      ],
    },
    active: null, latest: view, history: [view],
  }

  const personProp = { ...person, name: '界面测试成员' }
  const recordsProp = await store.listRecords(person.id)
  const baseTabProps = {
    person: personProp, personId: person.id, deepState: deepStateDone, deepError: '', deepStarting: false,
    records: recordsProp, available: true, historyCount: 1,
    onRefresh: () => {}, onStartNew: () => {}, onRerun: () => {}, onCancel: () => {}, onOpenSource: () => {}, onDelete: () => {},
  }

  console.log('deep UI: completed result')
  const doneText = render(ui.DeepAnalysisTab, baseTabProps)
  check('done render throws no error', lastRenderErrors.length === 0, lastRenderErrors.slice(0, 3).join(' ; '))
  check('done shows agent heading and metadata', doneText.includes('深度分析') && doneText.includes('Agent 模式') && doneText.includes('deepseek-v4.1-flash') && doneText.includes('4 / 6 步') === false && doneText.includes('4/6 步') || doneText.includes('4 / 6'), doneText.slice(0, 240))
  check('done shows summary and counts', doneText.includes('总体风险') && doneText.includes('风险分层') && doneText.includes('关注系统 2 个') && doneText.includes('建议与医生讨论 2 个方向'), doneText.slice(0, 600))
  check('done shows non-diagnosis safety note', doneText.includes('仅供健康管理参考') && doneText.includes('不能替代医生面诊或诊断') && doneText.includes('拨打 120'))
  check('done shows hypotheses from validated backend result', doneText.includes('胸闷症状需尽快就医评估') && doneText.includes('肝酶升高需复核，可能与近期用药相关') && doneText.includes('近期复查依从性信息不足'))
  check('done shows evidence map and citation quotes', doneText.includes('证据如何支撑结论') && doneText.includes('夜里胸闷、心悸约 10 分钟') && doneText.includes('谷丙转氨酶(ALT) 58 U/L'))
  check('done shows evidence timeline and 12-system matrix', doneText.includes('证据时间线') && doneText.includes('长寿系统关注矩阵') && doneText.includes('脂质') && doneText.includes('肝脏') && doneText.includes('代谢'))
  check('done shows advice sections and evidence-backed advice', doneText.includes('健康建议') && doneText.includes('减少饱和脂肪与反式脂肪') && doneText.includes('复查肝功能') && doneText.includes('趋势解读'))
  check('done shows trace accordion metadata', doneText.includes('分析过程') && doneText.includes('4 步') && doneText.includes('只读检索'))
  check('done marks read-only result and does not render fast feedback buttons', doneText.includes('只读') && !doneText.includes('符合我的情况') && !doneText.includes('医生已确认'))

  console.log('deep UI: stale / error / cancelled / unavailable / empty')
  const staleView = { ...view, stale: true, staleReason: 'evidence_changed' }
  const staleText = render(ui.DeepAnalysisTab, { ...baseTabProps, deepState: { ...deepStateDone, latest: staleView, history: [staleView] } })
  check('stale banner explains staleness and offers rerun', staleText.includes('分析完成后有新的健康记录或长期记忆更新') && staleText.includes('基于最新资料重新分析') && lastRenderErrors.length === 0, staleText.slice(0, 300))
  const errorView = {
    ...view, id: 'd_ui0error1', status: 'error', result: null, summary: '', overallRiskLevel: undefined,
    error: { code: 'DEEP_TIMEOUT', message: '分析超过时间上限' }, finishedAt: '2026-12-26T00:50:15', durationMs: 120000,
  }
  const errorText = render(ui.DeepAnalysisTab, { ...baseTabProps, deepState: { ...deepStateDone, latest: errorView, history: [errorView] } })
  check('timeout error view shows friendly reason and retry', errorText.includes('本次分析超过时间上限') && errorText.includes('未生成有效结论') && errorText.includes('重试') && lastRenderErrors.length === 0, errorText.slice(0, 200))
  const cancelledView = { ...view, id: 'd_ui0cancel0', status: 'cancelled', result: null, summary: '', overallRiskLevel: undefined, error: null, durationMs: 12000 }
  const cancelledText = render(ui.DeepAnalysisTab, { ...baseTabProps, deepState: { ...deepStateDone, latest: cancelledView, history: [cancelledView] } })
  check('cancelled view states no conclusion was saved', cancelledText.includes('已停止分析，不保存结论') && cancelledText.includes('已有记录、快速建议与急症提示均不受影响') && lastRenderErrors.length === 0, cancelledText.slice(0, 240))
  const unavailableText = render(ui.DeepAnalysisTab, { ...baseTabProps, deepState: { available: false, unavailableReason: '当前没有可用的 Agent 服务', suggestion: { recommended: false, reasons: [] }, active: null, latest: null, history: [] } })
  check('unavailable view explains reason and keeps fallback copy', unavailableText.includes('当前无法使用深度分析') && unavailableText.includes('当前没有可用的 Agent 服务') && unavailableText.includes('快速评估、规则预警与已有健康记录仍然可用') && lastRenderErrors.length === 0, unavailableText.slice(0, 240))
  const emptyText = render(ui.DeepAnalysisTab, { ...baseTabProps, deepState: { ...deepStateDone, latest: null, history: [], active: null } })
  check('empty view explains deep analysis and shows start CTA', emptyText.includes('按需升级的 AI 复核') && emptyText.includes('开始深度分析（Agent 模式）') && emptyText.includes('只读') && emptyText.includes('不会被自动触发') && emptyText.includes('预计 1–15 分钟') && emptyText.includes('后台低优先级运行') && lastRenderErrors.length === 0, emptyText.slice(0, 260))

  console.log('deep UI: running state')
  const runStart = Date.now() - 37000
  const pad = (value) => String(value).padStart(2, '0')
  const localIso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` }
  const runningStartStamp = localIso(runStart)
  const runningCreatedStamp = localIso(runStart - 1000)
  const runningView = {
    ...view, id: 'd_ui0run001', status: 'running', createdAt: runningCreatedStamp, startedAt: runningStartStamp, finishedAt: undefined, durationMs: undefined,
    result: null, summary: '', overallRiskLevel: undefined, stale: false, error: null,
    progress: { steps: 2, toolCalls: 3, elapsedMs: 37000, maxSteps: 6, maxToolCalls: 10, timeLimitMs: 120000, softWarnMs: 90000 },
    trace: [
      { type: 'snapshot', at: '2026-12-26T00:48:16', durationMs: 12, summary: '记录 2 条 · 记忆 3 条' },
      {
        type: 'step', step: 1, at: '2026-12-26T00:48:16', durationMs: 8200, summary: '调用 2 个工具',
        tools: [
          { name: 'deep_overview', label: '读取基线概况与快速结果', durationMs: 12, status: 'ok', resultSummary: '记录 2 · 记忆 3' },
          { name: 'deep_search_memory', label: '检索长期记忆：胸闷 / 心悸', durationMs: 5, status: 'ok', resultSummary: '1 条匹配' },
        ],
      },
      {
        type: 'step', step: 2, at: '2026-12-26T00:48:24', durationMs: undefined, summary: undefined,
        tools: [{ name: 'deep_get_record', label: '查看体检记录 2026-12-20', durationMs: undefined, resultSummary: undefined, status: 'ok' }],
      },
    ],
  }
  const runningState = { ...deepStateDone, active: runningView, latest: null, history: [runningView] }
  const runningText = render(ui.DeepAnalysisTab, { ...baseTabProps, deepState: runningState })
  check('running render throws no error', lastRenderErrors.length === 0, lastRenderErrors.slice(0, 2).join(' ; '))
  check('running shows live progress and controls', runningText.includes('正在只读分析中') && runningText.includes('停止分析') && runningText.includes('实时检索活动') && runningText.includes('查看体检记录 2026-12-20'))
  check('running shows budget counters and step progress', /2\s*\/\s*6\s*步/.test(runningText) && /3\s*\/\s*10\s*次/.test(runningText) && /(37|38)\s*秒/.test(runningText) && /0?0:(37|38)/.test(runningText), runningText.slice(0, 300))
  check('running marks in-flight tool as running, not completed', runningText.includes('进行中…') && lastRenderErrors.length === 0, runningText.slice(0, 300))
  check('running displays read-only and emergency-rule note', runningText.includes('只读分析中') && runningText.includes('急症规则提示始终独立生效'))
  check('running explains low-priority background yielding and pacing', runningText.includes('后台低优先级运行') && runningText.includes('后台会让位于正在进行的对话，并在步骤间短暂停顿'))
  const generousView = {
    ...runningView,
    budget: { ...runningView.budget, maxSteps: 30, maxToolCalls: 80, timeLimitMs: 1800000, softWarnMs: 1500000, maxOutputTokens: 24000 },
    progress: { ...runningView.progress, steps: 5, toolCalls: 9, elapsedMs: 44000, maxSteps: 30, maxToolCalls: 80, timeLimitMs: 1800000, softWarnMs: 1500000 },
  }
  const generousText = render(ui.DeepAnalysisTab, { ...baseTabProps, deepState: { ...deepStateDone, active: generousView, latest: null, history: [generousView] } })
  check('generous limits display as 30 steps / 80 reads / 30 minutes', /5\s*\/\s*30\s*步/.test(generousText) && /9\s*\/\s*80\s*次/.test(generousText) && /25\s*分钟后提示接近上限/.test(generousText) && /30\s*分钟自动停止/.test(generousText) && /上限\s*30\s*分钟/.test(generousText) && /00:44\s*\/\s*30:00/.test(generousText) && lastRenderErrors.length === 0, generousText.slice(0, 360))
  const narrowRunningText = render(ui.DeepAnalysisTab, { ...baseTabProps, deepState: runningState }, 430)
  check('narrow viewport renders running state without errors', lastRenderErrors.length === 0 && narrowRunningText.includes('正在只读分析中'), lastRenderErrors.slice(0, 2).join(' ; '))
  const narrowDoneText = render(ui.DeepAnalysisTab, baseTabProps, 430)
  check('narrow viewport falls back to stacked/list layout', lastRenderErrors.length === 0 && narrowDoneText.includes('切换为列表') === false && narrowDoneText.includes('胸闷症状需尽快就医评估'), lastRenderErrors.slice(0, 2).join(' ; '))

  console.log('deep UI: upgrade nudge and confirm dialog')
  const nudgeText = render(ui.DeepUpgradeNudge, { suggestion: deepStateDone.suggestion, latest: null, active: null, available: true, busy: false, dismissed: false, onOpen: () => {}, onStart: () => {}, onDismiss: () => {} })
  check('upgrade nudge explains recommendation reasons and is user-triggered', nudgeText.includes('快速结果里有值得进一步核对的信号') && nudgeText.includes('存在相反证据') && nudgeText.includes('深度分析（Agent 模式）') && nudgeText.includes('暂不需要') && lastRenderErrors.length === 0, nudgeText.slice(0, 260))
  const noNudgeText = render(ui.DeepUpgradeNudge, { suggestion: { recommended: false, reasons: [] }, latest: null, active: null, available: true, busy: false, dismissed: false })
  check('upgrade nudge is absent when no recommendation/result/active', noNudgeText.trim() === '' && lastRenderErrors.length === 0)
  const confirmText = render(ui.DeepConfirmDialog, {
    person: personProp, records: recordsProp, memory: { stats: { total: 3 }, events: [] }, target: { kind: 'record', recordId: dec.record.id }, focus: 'all',
    defaultModel: deepStateDone.model, latest: view, available: true, unavailableReason: '', busy: false, error: '', onClose: () => {}, onConfirm: () => {},
  })
  check('confirm dialog shows scope, model, cost and read-only promises', confirmText.includes('深度分析（Agent 模式）') && confirmText.includes('界面测试成员') && confirmText.includes('2026-12-20') && confirmText.includes('deepseek-v4.1-flash') && confirmText.includes('多次调用模型') && confirmText.includes('不会修改任何健康数据') && confirmText.includes('不会诊断') && confirmText.includes('开始分析') && confirmText.includes('后台低优先级运行') && confirmText.includes('会让位于繁忙的前台对话') && lastRenderErrors.length === 0, confirmText.slice(0, 300))
  const generousConfirmText = render(ui.DeepConfirmDialog, {
    person: personProp, records: recordsProp, memory: { stats: { total: 3 }, events: [] }, target: { kind: 'person' }, focus: 'all',
    defaultModel: deepStateDone.model, latest: null, available: true, unavailableReason: '', busy: false, error: '', onClose: () => {}, onConfirm: () => {},
  })
  check('confirm dialog falls back to generous defaults (30 minutes / 30 steps / 1–15 min estimate)', generousConfirmText.includes('约 1–15 分钟') && generousConfirmText.includes('安全上限 30 分钟 / 30 步') && generousConfirmText.includes('后台低优先级运行') && lastRenderErrors.length === 0, generousConfirmText.slice(0, 360))
} finally {
  await rm(root, { recursive: true, force: true }).catch(() => {})
}

if (failures.length > 0) {
  console.log('FAILURES:')
  for (const failure of failures) console.log(` - ${failure}`)
  process.exitCode = 1
} else {
  console.log('ALL DEEP UI CHECKS OK')
}
