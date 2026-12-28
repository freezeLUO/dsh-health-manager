/**
 * Render check for client.js without a browser: evaluates the module with a
 * stubbed React and calls every panel component once with representative data,
 * expanding nested function components. Catches reference errors and bad
 * element shapes that a syntax check cannot.
 */
import { readFileSync } from 'node:fs'

let stateQueue = []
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

const failures = []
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
      failures.push(`${path}/${name}: ${error.message}`)
    }
    return
  }
  walk(children, path)
  if (props && props.children) walk(props.children, `${path}.props.children`)
}

/** Collect all visible text from an element tree, expanding function components. */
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

/** Find the first element in the expanded tree that owns a given handler prop. */
function findHandler(node, name) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findHandler(child, name)
      if (hit) return hit
    }
    return null
  }
  const { type, props, children } = node
  if (typeof type === 'function') {
    return findHandler(type({ ...props, children: children.length > 0 ? children : props?.children }), name)
  }
  if (props && typeof props[name] === 'function') return props[name]
  const fromChildren = findHandler(children, name)
  if (fromChildren) return fromChildren
  return props && props.children ? findHandler(props.children, name) : null
}

let definition
globalThis.window = { __ModuleLoader__: { load: (value) => { definition = value } } }
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(
  "    return {\n      inject: ['slots'],",
  "    return {\n      __test: { HealthPanel, OverviewTab, HistoryTab, AdviceTab, PersonForm, DailyForm, ReportDialog, DraftDialog, AdviceCard, MemberList, PanelIcon, TrendChart, Modal, MemoryTab, HypothesesTab, MemoryEventCard, MemoryEditDialog, AlertsBanner, HypothesisCard, EvidenceItems, validateReportFiles, reportFileKind, formatFileSize, dragHasFiles, installReportDropHandlers, memoryFileUrl, memoryCategoryLabel, sourceKindLabel, isAudioFile, memoryFileMime, formatClock, formatStamp, resampleToMono16k, encodeWav16kMono, uploadMemoryBlob, Button, C, S, DEEP_CSS },\n      inject: ['slots'],",
)
new Function(source)()
const exported = definition.factory((name) => {
  if (name === 'react') return fakeReact
  throw new Error(`unexpected require(${name})`)
})
const components = exported.__test
if (components === undefined) throw new Error('test hook missing from the client module')

const registrations = []
exported.apply({
  slots: {
    inject: (_slot, callback) => { callback(); return () => {} },
    register: (options, component) => { registrations.push({ options, component }); return () => {} },
  },
})
const panel = registrations.find((entry) => entry.options.key === 'health-manager')?.component
if (typeof panel !== 'function') throw new Error('panel component not registered')

const person = {
  id: 'p_0123456789', name: '测试成员', sex: 'male', birthDate: '1985-06-01', age: 41, heightCm: 175, relation: '本人', notes: '',
  recordCount: 2, checkupCount: 1, lastCheckup: '2026-11-01', lastDaily: '2026-11-09', abnormalLatest: 3,
}
const records = [
  {
    id: 'r_0000000001', kind: 'checkup', date: '2026-11-01', abnormalCount: 3, systems: ['metabolism', 'cardiovascular'], adviceId: 'a_0000000001',
    summary: '血糖偏高', notes: '体检机构：某中心', source: { type: 'image', reportPath: 'reports/2026-11-01_report.jpg' },
    indicators: [
      { key: 'fasting_glucose', name: '空腹血糖', value: 6.4, unit: 'mmol/L', refLow: 3.9, refHigh: 6.1, status: 'high', systems: ['metabolism'] },
      { key: 'sbp', name: '收缩压', value: 145, unit: 'mmHg', refLow: 90, refHigh: 139, status: 'high' },
      { key: 'bmi', name: 'BMI', value: 26.1, unit: 'kg/m²', refLow: 18.5, refHigh: 23.9, status: 'high' },
    ],
  },
  {
    id: 'r_0000000002', kind: 'daily', date: '2026-11-09', abnormalCount: 1, systems: ['metabolism'],
    indicators: [{ key: 'weight_kg', name: '体重', value: 79.2, unit: 'kg', status: 'normal' }, { key: 'sbp', name: '收缩压', value: 138, unit: 'mmHg', status: 'high' }],
  },
]
const advice = {
  id: 'a_0000000001', recordId: 'r_0000000001', recordDate: '2026-11-01', createdAt: '2026-11-01T10:00:00', model: 'deepseek-account/deepseek-flash',
  summary: '代谢与心血管需要关注', overallRiskLevel: 'medium',
  systems: [{ system: '代谢失衡系统', status: '关注', finding: '空腹血糖 6.4 mmol/L', advice: '减少精制碳水' }],
  risks: [{ level: 'medium', system: '代谢失衡系统', title: '空腹血糖受损', detail: '建议复查' }],
  diet: [{ title: '少糖', detail: '减少含糖饮料' }],
  fitness: [{ title: '有氧', detail: '每周 150 分钟' }],
  monitoring: [{ title: 'OGTT', detail: '评估糖代谢' }],
  trend: ['首次记录，暂无趋势'],
}
const detail = { person, records, advice }
const draft = {
  draftId: 'd1', personId: person.id, kind: 'checkup', date: '2026-11-01', institution: '某中心', summary: '血糖偏高',
  warnings: ['有一项未匹配'],
  indicators: [{ key: 'fasting_glucose', name: '空腹血糖', value: 6.4, unit: 'mmol/L', refLow: 3.9, refHigh: 6.1, status: 'high' }],
  source: { type: 'image', fileName: 'report.jpg', reportPath: 'reports/report.jpg' },
  rawText: '报告原文',
}

// ------------------------------------------------- synthetic memory fixtures
const memoryCategories = [
  { key: 'symptom', label: '症状/不适' },
  { key: 'medication', label: '用药' },
  { key: 'clinician', label: '医生/就诊' },
  { key: 'test', label: '检查/指标' },
  { key: 'wearable', label: '手环/设备' },
  { key: 'lifestyle', label: '生活/习惯' },
  { key: 'mood', label: '情绪/睡眠' },
  { key: 'other', label: '其他' },
]
const blobId = (char, extension) => `${char.repeat(64)}${extension}`
const memoryEvents = [
  {
    id: 'm_000000000001', personId: person.id, date: '2026-12-24', category: 'symptom', title: '今天下午开始头痛，伴恶心',
    text: '今天下午开始头痛，伴恶心，测了血压 145/92 mmHg，吃了布洛芬 200mg 后稍微好一点。\n医生之前说过要注意休息，不要熬夜，如果头痛持续加重或出现视物模糊、肢体无力要尽快就医。\n另外最近睡眠只有 5 小时左右，工作压力比较大，今天也没有怎么喝水，下午还喝了一杯浓咖啡。\n晚饭后散步了 20 分钟，回来测血压 138/88 mmHg，头痛比下午轻一些，但仍有轻微恶心。\n准备明天上午去社区医院复查一下血压，并问问医生是否需要调整用药，先不要自己加量。',
    entities: [{ type: 'symptom', name: '头痛' }, { type: 'symptom', name: '恶心' }, { type: 'drug', name: '布洛芬' }],
    measurements: [{ metric: 'sbp', label: '收缩压', value: 145, unit: 'mmHg' }, { metric: 'dbp', label: '舒张压', value: 92, unit: 'mmHg' }],
    tags: ['头痛', '布洛芬'],
    sources: [
      { blobId: blobId('a', '.wav'), kind: 'voice', fileName: 'voice-2026-12-24.wav', mime: 'audio/wav', bytes: 32044, transcript: '今天下午开始头痛，伴恶心' },
      { blobId: blobId('b', '.pdf'), kind: 'pdf', fileName: '门诊病历.pdf', mime: 'application/pdf', bytes: 120000 },
    ],
    createdAt: '2026-12-24 18:20:00', updatedAt: '2026-12-24 18:20:00',
  },
  {
    id: 'm_000000000002', personId: person.id, date: '2026-12-23', category: 'medication', title: '开始服二甲双胍',
    text: '内分泌科医生开了二甲双胍 500mg，每日两次，饭后服用。',
    entities: [{ type: 'drug', name: '二甲双胍' }, { type: 'clinician', name: '医生' }],
    measurements: [{ metric: 'fasting_glucose', label: '血糖', value: 6.4, unit: 'mmol/L' }],
    tags: ['二甲双胍'],
    sources: [{ blobId: blobId('c', '.jpg'), kind: 'image', fileName: '药盒.jpg', mime: 'image/jpeg', bytes: 230000 }],
    createdAt: '2026-12-23 09:10:00', updatedAt: '2026-12-23 09:10:00',
  },
  {
    id: 'm_000000000003', personId: person.id, date: '2026-12-22', category: 'wearable', kind: 'wearable', title: '手环导入 · 2026-12-22',
    text: '外部健康数据导入（手环）：步数 6200 步、静息心率 72 次/分。',
    entities: [], measurements: [{ metric: 'steps', label: '步数', value: 6200, unit: '步' }], tags: ['步数', '静息心率'],
    sources: [{ kind: 'wearable', fileName: '手环导入', adapter: 'demo' }],
    createdAt: '2026-12-22 23:59:00', updatedAt: '2026-12-22 23:59:00',
  },
]
const chestEvent = {
  id: 'm_000000000004', personId: person.id, date: '2026-12-24', category: 'symptom', title: '上午胸口压榨样疼痛，出冷汗',
  text: '今天上午胸口压榨样疼痛，持续约 10 分钟，出冷汗，休息后略有缓解。',
  entities: [{ type: 'symptom', name: '胸痛' }, { type: 'symptom', name: '出汗' }], measurements: [], tags: ['胸痛'],
  sources: [{ blobId: blobId('d', '.txt'), kind: 'text', fileName: '胸痛记录.txt', mime: 'text/plain', bytes: 128 }],
  createdAt: '2026-12-24 08:00:00', updatedAt: '2026-12-24 08:00:00',
}
const memoryAlerts = [
  {
    id: 'al_000000000001', ruleId: 'chest_pain', severity: 'emergency', title: '记录中出现胸痛/胸闷，请立即就医',
    detail: '胸痛可能是心血管急症的表现之一，不要等待自动评估结果。',
    action: '立即拨打 120 或前往最近急诊；不要独自驾车；如手边有既往用药清单请带上。',
    evidence: [{ id: chestEvent.id, quote: '今天上午胸口压榨样疼痛，持续约 10 分钟，出冷汗', date: '2026-12-24', label: '胸痛记录', kind: 'memory' }],
    createdAt: '2026-12-24 08:05:00',
  },
  {
    id: 'al_000000000002', ruleId: 'severe_headache', severity: 'urgent', title: '头痛伴血压偏高，建议尽快就医',
    detail: '头痛伴血压 145/92 mmHg，需要复测并尽快请医生评估。',
    action: '今天内前往内科或全科门诊就诊；如头痛突然加重请立即急诊。',
    evidence: [{ id: 'm_000000000001', quote: '测了血压 145/92 mmHg', date: '2026-12-24', label: '头痛伴恶心', kind: 'memory' }],
    createdAt: '2026-12-24 18:25:00',
  },
]
const memoryBase = {
  personId: person.id,
  events: memoryEvents,
  stats: { total: 3, byCategory: { symptom: 1, medication: 1, wearable: 1 }, blobCount: 3, lastEventAt: '2026-12-24 18:20:00', lastEventDate: '2026-12-24' },
  categories: memoryCategories,
  hypotheses: [],
  alerts: [],
  analysis: { status: 'idle' },
  summary: '',
  questions: [],
  today: '2026-12-24',
}
const hypotheses = [
  {
    id: 'h_000000000001', label: '可能与血压波动或紧张性头痛有关', urgency: 'urgent', confidence: 'moderate',
    summary: '近期记录显示头痛伴恶心，同时血压偏高，需要尽快复测并咨询医生。',
    status: 'new',
    supporting: [
      { id: 'm_000000000001', quote: '测了血压 145/92 mmHg', date: '2026-12-24', label: '头痛伴恶心，血压偏高', kind: 'memory' },
      { id: 'r_0000000001', quote: '收缩压 145 mmHg', date: '2026-11-01', label: '2026-11-01 体检', kind: 'record' },
    ],
    contradicting: [{ id: 'm_000000000002', quote: '二甲双胍 500mg，每日两次，饭后服用', date: '2026-12-23', label: '近期开始服二甲双胍', kind: 'memory' }],
    missingInfo: ['头痛的具体性质和持续时间', '近期睡眠与压力情况', '是否规律监测血压'],
    nextSteps: [
      { type: 'monitor', text: '连续 3 天早晚各测一次血压并记录', timeframe: '未来 3 天' },
      { type: 'doctor', text: '带记录到内科或全科门诊评估', timeframe: '2–3 天内' },
    ],
    cannotMiss: ['如出现突发剧烈头痛、视物模糊、肢体无力或言语不清，需立即急诊排除脑血管急症'],
    whenToSeekCare: ['头痛突然加重或持续不缓解', '血压持续 ≥ 180/120 mmHg 或伴胸痛、呼吸困难'],
    generatedAt: '2026-12-24 18:21:00', updatedAt: '2026-12-24 18:21:00',
  },
  {
    id: 'h_000000000002', label: '可能与睡眠不足或焦虑有关', urgency: 'self-monitor', confidence: 'low',
    summary: '近期睡眠和情绪信息不足，暂不能判断。', status: 'supported',
    supporting: [{ id: 'm_000000000002', quote: '医生开了二甲双胍', date: '2026-12-23', label: '用药记录', kind: 'memory' }],
    contradicting: [], missingInfo: ['最近一周的睡眠时长'], nextSteps: [{ type: 'lifestyle', text: '规律作息，记录睡眠时长', timeframe: '持续 1 周' }],
    cannotMiss: [], whenToSeekCare: ['出现持续失眠或情绪明显低落时'], feedback: 'helpful',
  },
  {
    id: 'h_000000000003', label: '药物相关不适', urgency: 'see-doctor', confidence: 'moderate',
    summary: '刚开始服二甲双胍，需要留意胃肠道反应。', status: 'doctor-confirmed',
    supporting: [{ id: 'm_000000000002', quote: '二甲双胍 500mg，每日两次，饭后服用', date: '2026-12-23', label: '开始服二甲双胍', kind: 'memory' }],
    contradicting: [], missingInfo: [], nextSteps: [{ type: 'test', text: '复查空腹血糖与糖化血红蛋白', timeframe: '3 个月后' }],
    cannotMiss: [], whenToSeekCare: ['出现严重恶心、呕吐或明显乏力时'],
    feedback: { value: 'doctor-confirmed', at: '2026-12-24 10:00:00' },
  },
]
const richMemory = {
  ...memoryBase,
  events: [chestEvent, ...memoryEvents],
  stats: { total: 4, byCategory: { symptom: 2, medication: 1, wearable: 1 }, blobCount: 4, lastEventAt: '2026-12-24 18:20:00', lastEventDate: '2026-12-24' },
  alerts: memoryAlerts,
  hypotheses,
  analysis: { status: 'done', updatedAt: '2026-12-24 18:21:00', startedAt: '2026-12-24 18:20:05', model: 'deepseek-account/deepseek-flash' },
  summary: '近期记录以头痛、血压偏高和开始服二甲双胍为主。以下方向仅供与医生沟通时参考。',
  questions: ['头痛通常在什么时间更明显？', '最近一周的睡眠时长大约是多少？', '是否每天固定时间测量血压？'],
}
const pendingMemory = {
  ...richMemory,
  analysis: { status: 'pending', updatedAt: '2026-12-24 18:21:00' },
  summary: '',
  questions: [],
}
const runningMemory = {
  ...memoryBase,
  events: [],
  hypotheses: [],
  alerts: [],
  analysis: { status: 'running', startedAt: '2026-12-24 18:22:00' },
}
const errorAnalysisMemory = {
  ...richMemory,
  hypotheses: [],
  summary: '',
  questions: [],
  analysis: { status: 'error', updatedAt: '2026-12-24 18:21:00', error: '模型请求超时（30s）' },
}
const doneEmptyMemory = {
  ...memoryBase,
  analysis: { status: 'done', updatedAt: '2026-12-24 18:21:00', startedAt: '2026-12-24 18:20:05', model: 'deepseek-account/deepseek-flash' },
  summary: '',
  questions: [],
}
const noop = () => {}
const cases = [
  ['HealthPanel default', () => panel()],
  ['MemberList', () => components.MemberList({ people: [person], selectedId: person.id, onSelect: noop, onAdd: noop })],
  ['PanelIcon active', () => components.PanelIcon({ size: 18, active: true })],
  ['OverviewTab', () => { stateQueue = []; return components.OverviewTab({ detail, advice, onOpenTab: noop }) }],
  ['HistoryTab', () => { stateQueue = []; return components.HistoryTab({ detail, onRefresh: noop, onDeleteRecord: noop, onBusy: noop, onError: noop }) }],
  ['AdviceTab', () => { stateQueue = []; return components.AdviceTab({ advice, onRegenerate: noop, busy: false }) }],
  ['AdviceCard empty', () => components.AdviceCard({ advice: undefined })],
  ['TrendChart', () => components.TrendChart({ title: '体重', unit: ' kg', points: [{ date: '2026-10-01', value: 80 }, { date: '2026-11-01', value: 78 }] })],
  ['PersonForm create', () => { stateQueue = []; return components.PersonForm({ onClose: noop, onSubmit: noop }) }],
  ['PersonForm edit', () => { stateQueue = []; return components.PersonForm({ initial: person, onClose: noop, onSubmit: noop }) }],
  ['DailyForm', () => { stateQueue = []; return components.DailyForm({ today: '2026-11-09', onClose: noop, onSubmit: noop }) }],
  ['ReportDialog', () => { stateQueue = []; return components.ReportDialog({ personId: person.id, onClose: noop, onBusy: noop, onDraft: noop }) }],
  ['DraftDialog', () => { stateQueue = []; return components.DraftDialog({ draft, personId: person.id, today: '2026-11-09', onClose: noop, onSave: noop }) }],
  ['MemoryTab loading', () => { stateQueue = []; return components.MemoryTab({ personId: person.id, memory: null, memoryError: '', today: '2026-12-24', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['MemoryTab load error', () => { stateQueue = []; return components.MemoryTab({ personId: person.id, memory: null, memoryError: '请求失败（HTTP 500）', today: '2026-12-24', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['MemoryTab empty', () => { stateQueue = []; return components.MemoryTab({ personId: person.id, memory: { ...memoryBase, events: [], stats: { total: 0, byCategory: {}, blobCount: 0 } }, memoryError: '', today: '2026-12-24', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['MemoryTab with events', () => { stateQueue = []; return components.MemoryTab({ personId: person.id, memory: richMemory, memoryError: '', today: '2026-12-24', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['MemoryTab stale refresh error', () => { stateQueue = []; return components.MemoryTab({ personId: person.id, memory: richMemory, memoryError: '无法连接插件服务', today: '2026-12-24', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['MemoryEventCard collapsed', () => { stateQueue = []; return components.MemoryEventCard({ event: memoryEvents[0], personId: person.id, categories: memoryCategories, onEdit: noop, onDelete: noop, busy: false }) }],
  ['MemoryEventCard expanded', () => { stateQueue = [true]; return components.MemoryEventCard({ event: memoryEvents[0], personId: person.id, categories: memoryCategories, onEdit: noop, onDelete: noop, busy: true }) }],
  ['MemoryEventCard wearable source', () => { stateQueue = []; return components.MemoryEventCard({ event: memoryEvents[2], personId: person.id, categories: memoryCategories, onEdit: noop, onDelete: noop, busy: false }) }],
  ['MemoryEditDialog', () => { stateQueue = []; return components.MemoryEditDialog({ event: memoryEvents[0], categories: memoryCategories, onClose: noop, onSave: noop }) }],
  ['AlertsBanner empty', () => { stateQueue = []; return components.AlertsBanner({ alerts: [] }) }],
  ['AlertsBanner emergency + urgent', () => { stateQueue = []; return components.AlertsBanner({ alerts: memoryAlerts }) }],
  ['HypothesesTab loading', () => { stateQueue = []; return components.HypothesesTab({ personId: person.id, memory: null, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['HypothesesTab load error', () => { stateQueue = []; return components.HypothesesTab({ personId: person.id, memory: null, memoryError: '请求失败（HTTP 502）', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['HypothesesTab empty', () => { stateQueue = []; return components.HypothesesTab({ personId: person.id, memory: memoryBase, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['HypothesesTab rich', () => { stateQueue = []; return components.HypothesesTab({ personId: person.id, memory: richMemory, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['HypothesesTab global alerts', () => { stateQueue = []; return components.HypothesesTab({ personId: person.id, memory: richMemory, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop, globalAlerts: true }) }],
  ['HypothesesTab stale refresh error', () => { stateQueue = []; return components.HypothesesTab({ personId: person.id, memory: richMemory, memoryError: '请求超时', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['HypothesesTab pending', () => { stateQueue = []; return components.HypothesesTab({ personId: person.id, memory: pendingMemory, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['HypothesesTab running empty', () => { stateQueue = []; return components.HypothesesTab({ personId: person.id, memory: runningMemory, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['HypothesesTab analysis error', () => { stateQueue = []; return components.HypothesesTab({ personId: person.id, memory: errorAnalysisMemory, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['HypothesesTab done empty', () => { stateQueue = []; return components.HypothesesTab({ personId: person.id, memory: doneEmptyMemory, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }) }],
  ['HypothesisCard feedback pending', () => { stateQueue = []; return components.HypothesisCard({ hypothesis: hypotheses[0], busy: false, feedbackBusy: 'h_000000000001:helpful', onFeedback: noop }) }],
]

for (const [name, run] of cases) {
  const before = failures.length
  try {
    walk(run(), name)
  } catch (error) {
    failures.push(`${name}: ${error.message}`)
  }
  if (failures.length === before) console.log(`  ok  ${name}`)
  else console.log(`FAIL  ${name}`)
}

const check = (name, ok) => {
  if (ok) console.log(`  ok  ${name}`)
  else { failures.push(name); console.log(`FAIL  ${name}`) }
}

console.log('dialog accessibility and report files')
const modal = components.Modal({ title: '上传体检报告', onClose: noop, children: null })
const modalDialog = modal.children[0]
check('modal role=dialog', modalDialog.props.role === 'dialog')
check('modal aria-modal=true', modalDialog.props['aria-modal'] === 'true')
check('modal aria-label', modalDialog.props['aria-label'] === '上传体检报告')

const file = (name, type = '', size = 1024) => ({ name, type, size, lastModified: 1 })
check('classifies pdf by extension', components.reportFileKind(file('report.PDF')) === 'pdf')
check('classifies images by mime or extension', components.reportFileKind(file('a.jpg', 'image/jpeg')) === 'image' && components.reportFileKind(file('b.png')) === 'image')
check('classifies text reports', components.reportFileKind(file('report.md', 'text/markdown')) === 'text' && components.reportFileKind(file('data.csv')) === 'text')
check('rejects unknown files', components.reportFileKind(file('report.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')) === 'unknown')
check('one pdf accepted', components.validateReportFiles([file('report.pdf', 'application/pdf')]).error === '')
check('image batch accepted', components.validateReportFiles([file('a.jpg', 'image/jpeg'), file('b.jpg', 'image/jpeg')]).files.length === 2)
check('mixed pdf + image rejected', components.validateReportFiles([file('report.pdf', 'application/pdf'), file('a.jpg', 'image/jpeg')]).error.includes('PDF'))
check('mixed image + text rejected', components.validateReportFiles([file('a.jpg', 'image/jpeg'), file('report.txt', 'text/plain')]).error.includes('混在一起'))
check('more than six images rejected', components.validateReportFiles(Array.from({ length: 7 }, (_item, index) => file(`a${index}.jpg`, 'image/jpeg'))).error.includes('6'))
check('multiple text reports rejected', components.validateReportFiles([file('a.txt', 'text/plain'), file('b.txt', 'text/plain')]).error.includes('1 个'))
check('unsupported file named in error', components.validateReportFiles([file('report.docx')]).error.includes('report.docx'))
check('empty drop rejected', components.validateReportFiles([]).error.length > 0)
check('formats byte sizes', components.formatFileSize(512) === '512 B' && components.formatFileSize(2048) === '2.0 KB' && components.formatFileSize(2 * 1024 * 1024) === '2.0 MB')
check('detects file drags only', components.dragHasFiles({ dataTransfer: { types: ['Files'] } }) === true && components.dragHasFiles({ dataTransfer: { types: ['text/plain'] } }) === false)

console.log('report drop isolation')
{
  const listeners = { document: {}, window: {} }
  const target = (bag) => ({
    addEventListener: (type, fn, capture) => { bag[type] = fn; check(`capture listener registered for ${type}`, capture === true) },
    removeEventListener: (type, fn) => { if (bag[type] === fn) delete bag[type]; else failures.push(`listener not removed: ${type}`) },
  })
  const dragStates = []
  const dropped = []
  const cleanup = components.installReportDropHandlers(target(listeners.document), target(listeners.window), (state) => dragStates.push(state), (list) => dropped.push(list))
  const makeEvent = (types, files = []) => ({
    dataTransfer: { types, files, dropEffect: 'none' },
    prevented: false,
    stopped: false,
    preventDefault() { this.prevented = true },
    stopPropagation() { this.stopped = true },
  })
  const textDrag = makeEvent(['text/plain'])
  listeners.document.dragenter(textDrag)
  check('text drag left to native behaviour', textDrag.prevented === false && textDrag.stopped === false && dragStates.length === 0)
  const enter = makeEvent(['Files'])
  listeners.document.dragenter(enter)
  check('file dragenter claimed', enter.prevented && enter.stopped && dragStates.at(-1) === true)
  const over = makeEvent(['Files'])
  listeners.document.dragover(over)
  check('file dragover claims copy', over.prevented && over.stopped && over.dataTransfer.dropEffect === 'copy')
  const drop = makeEvent(['Files'], [file('report.pdf', 'application/pdf')])
  listeners.document.drop(drop)
  check('file drop claimed with its files', drop.prevented && drop.stopped && dropped.length === 1 && dropped[0][0].name === 'report.pdf')
  check('drag state cleared after drop', dragStates.at(-1) === false)
  cleanup()
  check('drop listeners removed on close', Object.keys(listeners.document).length === 0 && Object.keys(listeners.window).length === 0)
}

console.log('memory & hypothesis helpers')
check('formats clock', components.formatClock(0) === '0:00' && components.formatClock(65) === '1:05' && components.formatClock(100) === '1:40')
check('formats local timestamps', components.formatStamp('2026-12-24 18:21:00') === '2026-12-24 18:21:00' && components.formatStamp('2026-12-24T18:21:05') === '2026-12-24 18:21:05' && components.formatStamp('') === '' && components.formatStamp(undefined) === '')
check('memory category labels prefer state list with fallback', components.memoryCategoryLabel(memoryCategories, 'symptom') === '症状/不适' && components.memoryCategoryLabel([{ key: 'symptom', label: '自定义症状' }], 'symptom') === '自定义症状' && components.memoryCategoryLabel([], 'wearable') === '手环/设备')
check('source kind labels', components.sourceKindLabel('voice') === '语音' && components.sourceKindLabel('pdf') === 'PDF' && components.sourceKindLabel('image') === '图片' && components.sourceKindLabel('file') === '文件' && components.sourceKindLabel('wearable') === '手环')
check('memory file URL encodes member and blob id', components.memoryFileUrl('p 1', 'a b.wav') === '/health-manager/api/memory/file/p%201/a%20b.wav')
check('detects audio files by mime or extension', components.isAudioFile({ name: 'a.wav', type: '' }) === true && components.isAudioFile({ name: 'x', type: 'audio/mpeg' }) === true && components.isAudioFile({ name: 'rec.webm', type: '' }) === true && components.isAudioFile({ name: 'report.pdf', type: 'application/pdf' }) === false && components.isAudioFile({ name: 'photo.jpg', type: 'image/jpeg' }) === false)
check('infers mime for picked files', components.memoryFileMime({ name: 'note.md', type: '' }).startsWith('text/markdown') && components.memoryFileMime({ name: 'a.jpg', type: '' }) === 'image/jpeg' && components.memoryFileMime({ name: 'a.bin', type: 'application/x-custom' }) === 'application/x-custom' && components.memoryFileMime({ name: 'noext', type: '' }) === 'application/octet-stream')

console.log('memory audio processing')
{
  const resampled = components.resampleToMono16k([Float32Array.from([0, 1, 2, 3])], 32000, 16000)
  check('downsamples 32k to 16k linearly', resampled.length === 2 && Math.abs(resampled[0] - 0) < 1e-6 && Math.abs(resampled[1] - 2) < 1e-6)
  const stereo = components.resampleToMono16k([Float32Array.from([1, 1]), Float32Array.from([0, 0])], 16000, 16000)
  check('downmixes stereo to mono', stereo.length === 2 && Math.abs(stereo[0] - 0.5) < 1e-6 && Math.abs(stereo[1] - 0.5) < 1e-6)
  const wav = components.encodeWav16kMono(Float32Array.from([0, 0.5, -0.5]), 16000)
  const bytes = Buffer.from(await wav.arrayBuffer())
  check('wav is 16k mono 16-bit PCM with 44-byte header', wav.type === 'audio/wav' && bytes.length === 44 + 6 && bytes.readUInt16LE(20) === 1 && bytes.readUInt16LE(22) === 1 && bytes.readUInt32LE(24) === 16000 && bytes.readUInt32LE(28) === 32000 && bytes.readUInt16LE(32) === 2 && bytes.readUInt16LE(34) === 16 && bytes.readUInt16LE(36) === 0x6164 && bytes.readUInt16LE(38) === 0x6174)
  check('wav RIFF/WAVE/fmt/data markers and sizes', bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE' && bytes.toString('ascii', 12, 16) === 'fmt ' && bytes.toString('ascii', 36, 40) === 'data' && bytes.readUInt32LE(4) === 36 + 6 && bytes.readUInt32LE(40) === 6)
  check('wav PCM samples are clamped and scaled', bytes.readInt16LE(44) === 0 && Math.abs(bytes.readInt16LE(46) - 16384) <= 1 && bytes.readInt16LE(48) === -16384)
}

console.log('memory upload contract')
{
  const realFetch = globalThis.fetch
  try {
    const calls = []
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options })
      return {
        status: 200,
        json: async () => ({ ok: true, data: { source: { blobId: blobId('a', '.wav'), kind: 'voice', fileName: 'note.wav' }, text: '转写文本', warnings: ['已降级转写'] } }),
      }
    }
    const data = await components.uploadMemoryBlob('p_0123456789', new Blob(['abc'], { type: 'audio/wav' }), '我的 录音.wav', 'audio/wav', 'voice', '2026-12-24')
    const call = calls[0]
    check('upload posts to /health-manager/api/memory/upload', call.url === '/health-manager/api/memory/upload' && call.options.method === 'POST')
    check('upload sends person/kind/filename/date/language/type headers', call.options.headers['x-hm-person'] === 'p_0123456789' && call.options.headers['x-hm-kind'] === 'voice' && call.options.headers['x-hm-filename'] === encodeURIComponent('我的 录音.wav') && call.options.headers['x-hm-date'] === '2026-12-24' && call.options.headers['x-hm-language'] === 'zh' && call.options.headers['content-type'] === 'audio/wav')
    check('upload omits date header when empty', await (async () => {
      await components.uploadMemoryBlob('p', new Blob(['x']), 'a.bin', '', 'file', '')
      return calls.length === 2 && calls[1].options.headers['x-hm-date'] === undefined && calls[1].options.headers['x-hm-kind'] === 'file'
    })())
    check('upload returns parsed data payload', data.text === '转写文本' && data.source.blobId === blobId('a', '.wav') && data.warnings.length === 1)

    globalThis.fetch = async () => ({ status: 400, json: async () => ({ ok: false, error: { message: '音频太大了' } }) })
    let message = ''
    try { await components.uploadMemoryBlob('p', new Blob(['x']), 'a.wav', 'audio/wav', 'voice', '') } catch (error) { message = error.message }
    check('upload throws the host error message', message === '音频太大了')

    globalThis.fetch = async () => ({ status: 502, json: async () => { throw new Error('not json') } })
    message = ''
    try { await components.uploadMemoryBlob('p', new Blob(['x']), 'a.wav', 'audio/wav', 'voice', '') } catch (error) { message = error.message }
    check('upload reports non-JSON HTTP failure', message === '上传失败（HTTP 502）')

    globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
    message = ''
    try { await components.uploadMemoryBlob('p', new Blob(['x']), 'a.wav', 'audio/wav', 'voice', '') } catch (error) { message = error.message }
    check('upload explains connection failures', message.includes('无法连接插件服务') && message.includes('Failed to fetch'))
  } finally {
    globalThis.fetch = realFetch
  }
}

const collect = (render, queue = []) => {
  stateQueue = queue.slice()
  return textOf(render())
}

console.log('memory timeline rendering')
{
  check('fixture long note exceeds collapse threshold', memoryEvents[0].text.length > 180)
  const memoryText = collect(() => components.MemoryTab({ personId: person.id, memory: richMemory, memoryError: '', today: '2026-12-24', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('quick note card shows title, controls and buttons', memoryText.includes('记一笔') && memoryText.includes('添加文件') && memoryText.includes('语音记录') && memoryText.includes('保存到记忆库'))
  check('timeline shows count, export and refresh actions', memoryText.includes('共 4 条记忆') && memoryText.includes('导出 Markdown') && memoryText.includes('刷新'))
  check('timeline renders event title, category and measurements', memoryText.includes('今天下午开始头痛，伴恶心') && memoryText.includes('症状/不适') && memoryText.includes('收缩压 145 mmHg') && memoryText.includes('舒张压 92 mmHg'))
  check('timeline renders entity and tag chips', memoryText.includes('布洛芬') && memoryText.includes('#步数') && memoryText.includes('#静息心率'))
  check('timeline renders clickable source chips with filenames', memoryText.includes('语音 · voice-2026-12-24.wav') && memoryText.includes('PDF · 门诊病历.pdf') && memoryText.includes('图片 · 药盒.jpg') && memoryText.includes('胸痛记录.txt'))
  check('wearable event is marked as imported', memoryText.includes('手环导入') && memoryText.includes('步数 6200 步'))
  check('long note is collapsed with an expand button', memoryText.includes('展开全文') && !memoryText.includes('先不要自己加量'))
  const collapsedText = (() => { stateQueue = []; return textOf(components.MemoryEventCard({ event: memoryEvents[0], personId: person.id, categories: memoryCategories, onEdit: noop, onDelete: noop, busy: false })) })()
  check('collapsed event card hides the tail', collapsedText.includes('展开全文') && !collapsedText.includes('先不要自己加量'))
  const expandedText = (() => { stateQueue = [true]; return textOf(components.MemoryEventCard({ event: memoryEvents[0], personId: person.id, categories: memoryCategories, onEdit: noop, onDelete: noop, busy: false })) })()
  check('expanded event card reveals full text', expandedText.includes('收起全文') && expandedText.includes('先不要自己加量'))
  const emptyText = collect(() => components.MemoryTab({ personId: person.id, memory: { ...memoryBase, events: [], stats: { total: 0, byCategory: {}, blobCount: 0 } }, memoryError: '', today: '2026-12-24', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('empty memory timeline has friendly guidance', emptyText.includes('还没有长期记忆记录') && emptyText.includes('保存后会出现在这里'))
  const loadingText = collect(() => components.MemoryTab({ personId: person.id, memory: null, memoryError: '', today: '2026-12-24', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('memory loading state', loadingText.includes('正在加载长期记忆'))
  const errorText = collect(() => components.MemoryTab({ personId: person.id, memory: null, memoryError: '请求失败（HTTP 500）', today: '2026-12-24', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('memory load error offers retry', errorText.includes('长期记忆加载失败：请求失败（HTTP 500）') && errorText.includes('重新加载'))
  const staleErrorText = collect(() => components.MemoryTab({ personId: person.id, memory: richMemory, memoryError: '无法连接插件服务', today: '2026-12-24', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('stale memory error keeps timeline and warns', staleErrorText.includes('刷新失败：无法连接插件服务') && staleErrorText.includes('今天下午开始头痛，伴恶心'))
  const editText = collect(() => components.MemoryEditDialog({ event: memoryEvents[0], categories: memoryCategories, onClose: noop, onSave: noop }))
  check('edit dialog has fields, sources note and save action', editText.includes('编辑记忆') && editText.includes('内容') && editText.includes('类型') && editText.includes('保存修改') && editText.includes('2 个附件'))
  check('edit dialog prefills the note text', editText.includes('今天下午开始头痛，伴恶心'))
}

console.log('hypotheses rendering')
{
  const richText = collect(() => components.HypothesesTab({ personId: person.id, memory: richMemory, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('hypotheses shows non-diagnosis disclaimer and emergency guidance', richText.includes('这不是诊断。') && richText.includes('不能替代医生面诊') && richText.includes('120'))
  check('emergency alert is prominent with heading, rule, action and evidence', richText.includes('紧急提醒：请立即联系急救或前往急诊') && richText.includes('记录中出现胸痛/胸闷，请立即就医') && richText.includes('立即拨打 120') && richText.includes('胸痛可能是心血管急症') && richText.includes('胸痛记录'))
  check('urgent alert is shown too', richText.includes('尽快就医提醒') && richText.includes('头痛伴血压偏高，建议尽快就医') && richText.includes('今天内前往内科或全科门诊就诊'))
  check('analysis done state shows timestamps and model', richText.includes('评估已完成') && richText.includes('最近评估：2026-12-24 18:21:00') && richText.includes('模型：deepseek-account/deepseek-flash'))
  check('summary and follow-up questions render', richText.includes('本次评估摘要') && richText.includes('近期记录以头痛、血压偏高和开始服二甲双胍为主') && richText.includes('可以补充或与医生讨论的问题') && richText.includes('头痛通常在什么时间更明显？'))
  check('hypothesis cards show label, urgency and confidence', richText.includes('可能与血压波动或紧张性头痛有关') && richText.includes('尽快就医') && richText.includes('置信度：中') && richText.includes('建议就诊') && richText.includes('观察记录') && richText.includes('置信度：低'))
  check('hypothesis cards show status badges', richText.includes('新发现') && richText.includes('有证据支持') && richText.includes('医生已确认'))
  check('supporting evidence renders quote, date, label and kind', richText.includes('支持证据') && richText.includes('测了血压 145/92 mmHg') && richText.includes('健康记录') && richText.includes('长期记忆') && richText.includes('2026-11-01 体检'))
  check('contradicting evidence and missing info render', richText.includes('反证 / 不一致的线索') && richText.includes('近期开始服二甲双胍') && richText.includes('还缺少的信息') && richText.includes('头痛的具体性质和持续时间'))
  check('next steps render type, text and timeframe', richText.includes('建议下一步') && richText.includes('监测记录') && richText.includes('连续 3 天早晚各测一次血压并记录') && richText.includes('时间：未来 3 天') && richText.includes('就医/咨询') && richText.includes('建议检查') && richText.includes('生活方式'))
  check('cannot-miss and when-to-seek-care sections render', richText.includes('需要医生留意排除的情况（不能漏掉）') && richText.includes('需立即急诊排除脑血管急症') && richText.includes('何时需要就医') && richText.includes('头痛突然加重或持续不缓解'))
  check('feedback buttons render for every hypothesis', ['符合我的情况', '不太对', '医生已确认', '已排除'].every((label) => richText.includes(label)))
  check('existing feedback is reflected on the buttons', richText.includes('✓ 符合我的情况') && richText.includes('✓ 医生已确认') && richText.includes('已反馈：符合我的情况') && richText.includes('已反馈：医生已确认'))
  check('rich hypotheses do not show the empty state', !richText.includes('暂未评估出风险'))

  const globalAlertsText = collect(() => components.HypothesesTab({ personId: person.id, memory: richMemory, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop, globalAlerts: true }))
  check('globalAlerts avoids duplicating the panel-level alert banner', !globalAlertsText.includes('紧急提醒：请立即联系急救或前往急诊') && globalAlertsText.includes('记录中出现胸痛') === false && globalAlertsText.includes('可能与血压波动或紧张性头痛有关'))

  const emptyText = collect(() => components.HypothesesTab({ personId: person.id, memory: memoryBase, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('hypotheses empty state explains next steps', emptyText.includes('还没有可展示的评估结果') && emptyText.includes('重新评估') && emptyText.includes('不要等待评估结果'))

  const pendingText = collect(() => components.HypothesesTab({ personId: person.id, memory: pendingMemory, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('pending analysis copy shows queueing state and keeps prior cards', pendingText.includes('已收到新记录，正在排队评估可能的方向') && pendingText.includes('评估更新中，以下为已有结果（如有）') && pendingText.includes('可能与血压波动或紧张性头痛有关'))

  const runningText = collect(() => components.HypothesesTab({ personId: person.id, memory: runningMemory, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('running analysis copy shows progress and empty placeholder', runningText.includes('正在结合长期记忆评估可能的方向') && runningText.includes('正在评估，完成后会在这里列出可能的方向与依据') && runningText.includes('可能的方向（0）'))

  const errorText = collect(() => components.HypothesesTab({ personId: person.id, memory: errorAnalysisMemory, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('analysis error shows reason and retry guidance', errorText.includes('评估暂未完成') && errorText.includes('模型请求超时（30s）') && errorText.includes('本次评估没有完成，暂时没有新的可能方向') && errorText.includes('重新评估'))

  const doneEmptyText = collect(() => components.HypothesesTab({ personId: person.id, memory: doneEmptyMemory, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('completed analysis with no risks says so explicitly', doneEmptyText.includes('评估已完成') && doneEmptyText.includes('暂未评估出风险。') && !doneEmptyText.includes('评估暂未完成'))

  const loadingText = collect(() => components.HypothesesTab({ personId: person.id, memory: null, memoryError: '', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('hypotheses loading state', loadingText.includes('正在加载评估结果'))
  const loadErrorText = collect(() => components.HypothesesTab({ personId: person.id, memory: null, memoryError: '请求失败（HTTP 502）', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('hypotheses load error offers retry', loadErrorText.includes('无法加载可能的问题：请求失败（HTTP 502）') && loadErrorText.includes('重新加载'))
  const staleErrorText = collect(() => components.HypothesesTab({ personId: person.id, memory: richMemory, memoryError: '请求超时', onRefresh: noop, onState: () => true, showNotice: noop }))
  check('hypotheses stale error keeps results with warning', staleErrorText.includes('刷新失败：请求超时') && staleErrorText.includes('当前显示的是上次加载的结果') && staleErrorText.includes('可能与血压波动或紧张性头痛有关'))
}

console.log('health panel tabs, alerts and polling wiring')
{
  const baseView = { status: 'ready', people: [person], dataDir: 'D:/data', today: '2026-12-24', model: { provider: 'p', model: 'm' }, error: '' }
  const memoryPanelText = collect(() => components.HealthPanel(), [baseView, person.id, detail, 'memory', null, '', null, null, null, richMemory, ''])
  check('panel tabs include memory and hypotheses', memoryPanelText.includes('概览') && memoryPanelText.includes('长期记忆') && memoryPanelText.includes('可能的问题') && memoryPanelText.includes('历史记录') && memoryPanelText.includes('健康建议'))
  check('memory tab renders with panel data', memoryPanelText.includes('记一笔') && memoryPanelText.includes('记忆时间线') && memoryPanelText.includes('今天下午开始头痛，伴恶心'))
  check('alerts are visible above the memory tab', memoryPanelText.includes('紧急提醒：请立即联系急救或前往急诊') && memoryPanelText.includes('记录中出现胸痛/胸闷，请立即就医') && memoryPanelText.includes('尽快就医提醒'))

  const overviewText = collect(() => components.HealthPanel(), [baseView, person.id, detail, 'overview', null, '', null, null, null, richMemory, ''])
  check('alerts are visible on the overview tab', overviewText.includes('本次健康风险与建议') && overviewText.includes('紧急提醒：请立即联系急救或前往急诊') && overviewText.includes('记录中出现胸痛/胸闷，请立即就医'))

  const historyText = collect(() => components.HealthPanel(), [baseView, person.id, detail, 'history', null, '', null, null, null, richMemory, ''])
  check('alerts are visible on the history tab', historyText.includes('详情') && historyText.includes('健康建议') && historyText.includes('紧急提醒：请立即联系急救或前往急诊') && !historyText.includes('记一笔'))

  const hypothesesPanelText = collect(() => components.HealthPanel(), [baseView, person.id, detail, 'hypotheses', null, '', null, null, null, richMemory, ''])
  const alertHeadingCount = hypothesesPanelText.split('紧急提醒：请立即联系急救或前往急诊').length - 1
  check('hypotheses tab renders inside the panel', hypothesesPanelText.includes('可能的问题（风险假设）') && hypothesesPanelText.includes('这不是诊断。') && hypothesesPanelText.includes('可能与血压波动或紧张性头痛有关'))
  check('alerts render exactly once on the hypotheses tab', alertHeadingCount === 1 && hypothesesPanelText.includes('记录中出现胸痛/胸闷，请立即就医'))
}

console.log('quick note drag isolation')
{
  stateQueue = []
  const tree = components.MemoryTab({ personId: person.id, memory: { ...memoryBase, events: [] }, memoryError: '', today: '2026-12-24', onRefresh: noop, onState: () => true, showNotice: noop })
  stateQueue = []
  const onDragEnter = findHandler(tree, 'onDragEnter')
  const onDragOver = findHandler(tree, 'onDragOver')
  const onDragLeave = findHandler(tree, 'onDragLeave')
  const onDrop = findHandler(tree, 'onDrop')
  check('quick note card exposes file drag handlers', typeof onDragEnter === 'function' && typeof onDragOver === 'function' && typeof onDragLeave === 'function' && typeof onDrop === 'function')
  const makeDrag = (types, files = []) => ({
    dataTransfer: { types, files, dropEffect: 'none' },
    prevented: false,
    stopped: false,
    preventDefault() { this.prevented = true },
    stopPropagation() { this.stopped = true },
  })
  const enter = makeDrag(['Files'])
  onDragEnter(enter)
  check('file dragenter is claimed before the page handler', enter.prevented && enter.stopped)
  const over = makeDrag(['Files'])
  onDragOver(over)
  check('file dragover is claimed and requests copy', over.prevented && over.stopped && over.dataTransfer.dropEffect === 'copy')
  const leave = makeDrag(['Files'])
  onDragLeave(leave)
  check('file dragleave is claimed', leave.prevented && leave.stopped)
  const drop = makeDrag(['Files'], [])
  onDrop(drop)
  check('file drop is claimed without starting an upload for an empty list', drop.prevented && drop.stopped)
  const textOver = makeDrag(['text/plain'])
  onDragOver(textOver)
  const textDrop = makeDrag(['text/plain'])
  onDrop(textDrop)
  check('text drags keep native behaviour', !textOver.prevented && !textOver.stopped && !textDrop.prevented && !textDrop.stopped)
}

console.log('light and dark theme tokens')
{
  const clientSource = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const primaryButton = components.Button({ kind: 'primary' }, '上传体检报告')
  const defaultButton = components.Button({}, '取消')
  const disabledButton = components.Button({ kind: 'primary', disabled: true }, '保存中')
  const customButton = components.Button({ style: { background: 'color-mix(in srgb, var(--dsw-alias-state-warn-primary) 9%, transparent)' } }, '已选')
  check('primary button fill follows the host theme button token', primaryButton.props.style['--hm-btn-bg'] === 'var(--dsw-alias-button-primary-fill)' && primaryButton.props.style.background === undefined)
  check('primary button hover follows the host hover token', primaryButton.props.style['--hm-btn-hover-bg'] === 'var(--dsw-alias-button-primary-hover)' && components.DEEP_CSS.includes('@media (hover:hover)'))
  check('primary button text follows the host foreground token', primaryButton.props.style.color === 'var(--dsw-alias-label-primary-foreground)')
  check('default button text and hover follow host tokens', defaultButton.props.style.color === 'var(--dsw-alias-label-primary)' && defaultButton.props.style['--hm-btn-hover-bg'] === 'var(--dsw-alias-interactive-bg-hover)')
  check('custom button backgrounds are preserved on hover', customButton.props.style['--hm-btn-bg'] === customButton.props.style['--hm-btn-hover-bg'] && !customButton.props.style.background)
  check('disabled buttons expose native disabled state', disabledButton.props.disabled === true && disabledButton.props.style.opacity === 0.55)
  check('notices stay theme-aware instead of white-on-state-color', components.S.notice('err').color === 'var(--dsw-alias-label-primary)' && components.S.notice('ok').background === 'var(--dsw-alias-bg-layer-1)')
  check('modal mask and elevation use host tokens', components.S.overlay.background === 'var(--dsw-alias-bg-mask-1)' && components.S.dialog.boxShadow === 'var(--dsw-elevation-prominent)')
  check('buttons, inputs and member rows have focus-visible rings', ['.hm-btn:focus-visible', '.hm-member:focus-visible', '.hm-input:focus-visible'].every((rule) => components.DEEP_CSS.includes(rule)))
  check('input and member styles do not suppress focus outlines', components.S.input.outline === undefined && components.S.member(false).outline === undefined)
  check('member rows and text inputs opt into focus styling', /className: 'hm-member'/.test(clientSource) && /className: 'hm-input'/.test(clientSource))
  const hexColors = clientSource.match(/#[0-9a-fA-F]{3,8}\b/g) || []
  check('raw hex colors are limited to the canvas image background', hexColors.length === 1 && hexColors[0].toLowerCase() === '#ffffff' && clientSource.includes("context.fillStyle = '#ffffff'"))
  check('no raw rgb/rgba UI colors remain', !/rgba?\(/.test(clientSource))
}

if (failures.length > 0) {
  console.log('FAILURES:')
  for (const failure of failures) console.log(` - ${failure}`)
  process.exitCode = 1
} else {
  console.log('ALL CLIENT RENDERS OK')
}
