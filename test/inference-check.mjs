/**
 * Self-test for the deterministic red-flag rules and the background risk
 * hypothesis engine. No network/model is used: the advisor is a deterministic
 * stub that returns fixed JSON.
 */
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HealthStore, localDate, localTimestamp } from '../host/store.js'
import { HealthMemory } from '../host/memory.js'
import { HealthInference } from '../host/inference.js'
import { evaluateRules } from '../host/inference-rules.js'
import { HealthAdvisor } from '../host/llm.js'

const failures = []
const check = (name, ok) => {
  if (ok) console.log(`  ok  ${name}`)
  else { failures.push(name); console.log(`FAIL  ${name}`) }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const NOW = new Date('2026-12-24T12:00:00')
const TODAY = '2026-12-24'

const person = { id: 'p_infercheck', name: '推断测试', sex: 'female', birthDate: '1988-03-02', heightCm: 162 }

function event(id, date, text, extra = {}) {
  return { id, date, text, title: text.slice(0, 24), category: 'symptom', entities: [], measurements: [], tags: [], status: 'active', createdAt: `${date}T10:00:00`, updatedAt: `${date}T10:00:00`, ...extra }
}

function ruleIds(alerts) {
  return alerts.map((alert) => alert.ruleId)
}

function testRules() {
  console.log('red-flag rules')
  const evaluate = (events, records = [], options = {}) => evaluateRules(person, events, records, { now: NOW, ...options }).alerts

  check('normal note produces no alerts', evaluate([event('m_1', TODAY, '今天有些轻微头痛，昨晚睡了 7 小时，精神还可以。')]).length === 0)

  const chest = evaluate([event('m_2', TODAY, '今天下午突发胸痛，出冷汗，喘不上气。')])
  check('chest pain + sweating/dyspnea is emergency', chest.some((alert) => alert.ruleId === 'chest-pain' && alert.severity === 'emergency'))
  check('chest pain evidence points to the memory id', chest.some((alert) => alert.ruleId === 'chest-pain' && alert.evidence.some((item) => item.id === 'm_2' && item.kind === 'memory')))

  const tight = evaluate([event('m_3', TODAY, '今天有点胸闷，没有胸痛。')])
  check('chest tightness alone is urgent (not emergency)', tight.some((alert) => alert.ruleId === 'chest-tightness' && alert.severity === 'urgent'))
  check('explicit no-chest-pain is not flagged as chest pain', !tight.some((alert) => alert.ruleId === 'chest-pain'))

  check('negated chest pain is not flagged', !evaluate([event('m_4', TODAY, '今天复查，无胸痛，也没有胸闷。')]).some((alert) => alert.ruleId === 'chest-pain' || alert.ruleId === 'chest-tightness'))
  check('past resolved chest pain is not flagged', !evaluate([event('m_5', TODAY, '去年胸痛，今天已好。')]).some((alert) => alert.ruleId === 'chest-pain'))
  check('past chest pain that recurred today is flagged', evaluate([event('m_6', TODAY, '去年胸痛，今天又胸痛了。')]).some((alert) => alert.ruleId === 'chest-pain'))
  check('unrelieved chest pain still flags', ['今天胸痛不缓解。', '胸痛未缓解。', '胸痛持续不缓解。', '胸痛，含服硝酸甘油后不缓解。'].every((text) => evaluate([event('m_6a', TODAY, text)]).some((alert) => alert.ruleId === 'chest-pain')))
  check('recent chest pain that eased still flags', ['胸痛已缓解。', '今天胸痛，已经缓解了。', '胸痛，已经缓解，但还有点气短。'].every((text) => evaluate([event('m_6b', TODAY, text)]).some((alert) => alert.ruleId === 'chest-pain')))
  check('unrelieved breathing difficulty still flags', ['呼吸困难未缓解。', '喘不上气，不缓解。'].every((text) => evaluate([event('m_6c', TODAY, text)]).some((alert) => alert.ruleId === 'breathing-difficulty' && alert.severity === 'emergency')))
  check('"不舒服时胸痛" is not mistaken for negation', evaluate([event('m_7', TODAY, '不舒服时胸痛，休息后好一些。')]).some((alert) => alert.ruleId === 'chest-pain'))
  check('"无明显诱因出现胸痛" is not mistaken for negation', evaluate([event('m_8', TODAY, '无明显诱因出现胸痛，持续约 10 分钟。')]).some((alert) => alert.ruleId === 'chest-pain'))
  check('"无诱因胸痛" is not mistaken for negation', ['无诱因胸痛。', '无诱因出现胸痛。'].every((text) => evaluate([event('m_8a', TODAY, text)]).some((alert) => alert.ruleId === 'chest-pain')))
  check('conditional advice sentence is not flagged', evaluate([event('m_9', TODAY, '如果出现胸痛、呼吸困难请立即就医。')]).length === 0)
  check('"不伴胸痛的呼吸困难" still flags breathing', (() => { const alerts = evaluate([event('m_10', TODAY, '不伴胸痛的呼吸困难，晚上加重。')]); return alerts.some((alert) => alert.ruleId === 'breathing-difficulty' && alert.severity === 'emergency') && !alerts.some((alert) => alert.ruleId === 'chest-pain') })())
  const negativeLists = [
    '无发热、咳嗽、胸痛、呼吸困难。',
    '无胸痛、胸闷、心悸。',
    '否认胸痛、胸闷、呼吸困难。',
    '无咳嗽、咳痰、咯血。',
    '无呕血、黑便。',
    '无意识丧失、抽搐。',
    '无肢体无力、言语不清、口角歪斜。',
    '无一侧肢体无力。',
    '没有任何一侧肢体无力。',
    '无发热、胸痛。',
    '无呼吸困难、胸痛。',
    '无胸痛、呼吸困难。',
    '无高热、抽搐。',
    '无胸痛、咯血。',
    '无胸口压榨感。',
    '没有胸口压榨感。',
    '无胸骨后压榨感。',
    '无心口痛、胸口压榨感。',
    '否认心口痛、胸口压榨感。',
    '无胸闷胸痛。',
    '没有胸闷和胸痛。',
    '没有出现胸痛。',
    '没出现胸痛。',
    '没有发现胸痛。',
    '未发现胸痛。',
    '未发现明显胸痛。',
    '未发生胸痛。',
    '没有出现过胸痛。',
    '没有伴有胸痛。',
    '没有伴随胸痛。',
    '无伴胸痛。',
    '未伴胸痛。',
    '没有出现呼吸困难。',
    '没有出现咯血。',
    '没有出现意识丧失。',
    '没有出现抽搐。',
    '没有出现心口痛。',
    '没有出现胸口压榨感。',
    '没有出现呼吸困难和胸痛。',
    '无发热、咳嗽，没有出现胸痛。',
  ]
  check('negative parallel symptom lists are not flagged', (() => { const bad = negativeLists.filter((text) => evaluate([event('m_10a', TODAY, text)]).length > 0); if (bad.length > 0) console.log('    still flagged:', bad, JSON.stringify(bad.map((text) => ruleIds(evaluate([event('m_10b', TODAY, text)]))))); return bad.length === 0 })())
  check('extracted negative entities/tags do not create alerts', evaluate([event('m_10a2', TODAY, '昨晚测了血压 105/68，心率 92，没有胸痛、胸闷。', {
    entities: [{ type: 'symptom', name: '胸闷' }, { type: 'symptom', name: '胸痛' }],
    tags: ['胸闷', '胸痛', '收缩压'],
    measurements: [{ metric: 'sbp', label: '收缩压', value: 105, unit: 'mmHg' }, { metric: 'dbp', label: '舒张压', value: 68, unit: 'mmHg' }],
  })]).length === 0)
  check('negation followed by a positive contrast only flags the positive symptom', (() => {
    const alerts = evaluate([event('m_10c', TODAY, '无胸痛、胸闷，但今天胸痛伴出汗。')])
    return alerts.length === 1 && alerts[0].ruleId === 'chest-pain' && alerts[0].severity === 'emergency'
  })())
  check('negation of chest symptoms does not hide a BP crisis or add chest alerts', (() => {
    const alerts = evaluate([event('m_10d', TODAY, '无胸痛、胸闷，血压 190/120。')])
    return alerts.length === 1 && alerts[0].ruleId === 'blood-pressure-crisis'
  })())
  check('pattern-based past resolved symptoms are muted', ['去年呼吸困难过。', '去年心口痛过，今年没事了。', '去年呼吸困难，现在好了。', '以前一侧肢体无力过，后来恢复了。', '去年流了很多血，现在好了。'].every((text) => evaluate([event('m_10e', TODAY, text)]).length === 0))
  check('bare 不/未 negates following symptom terms', ['不胸闷。', '不胸痛。', '未呕血。', '从未胸痛过。', '未出现呼吸困难。', '不咳嗽，不发热。'].every((text) => evaluate([event('m_10f', TODAY, text)]).length === 0))
  check('bare 不/未 negation does not hide real symptoms', ['胸闷。', '胸痛。', '呕血。'].every((text) => evaluate([event('m_10g', TODAY, text)]).length > 0))

  const stroke = evaluate([event('m_11', TODAY, '突然说话不清，一侧无力，嘴角歪斜。')])
  check('stroke signs are emergency', stroke.some((alert) => alert.ruleId === 'stroke-signs' && alert.severity === 'emergency'))
  check('stroke variants are covered', ['一侧肢体无力。', '右边手脚没力气。', '言语含糊。', '说话大舌头。', '突然面瘫。'].every((text) => evaluate([event('m_11a', TODAY, text)]).some((alert) => alert.ruleId === 'stroke-signs' && alert.severity === 'emergency')))
  check('breathing variants are covered', ['喘不上来气。', '上不来气。', '呼吸很费力。'].every((text) => evaluate([event('m_11b', TODAY, text)]).some((alert) => alert.ruleId === 'breathing-difficulty' && alert.severity === 'emergency')))
  check('chest pain variants are covered', ['心口痛。', '胸口压榨感。', '胸部疼痛。'].every((text) => evaluate([event('m_11c', TODAY, text)]).some((alert) => alert.ruleId === 'chest-pain' && alert.severity === 'emergency')))
  check('consciousness variant is covered', evaluate([event('m_11d', TODAY, '同事发现他意识丧失。')]).some((alert) => alert.ruleId === 'consciousness' && alert.severity === 'emergency'))
  check('self-harm thought is emergency', evaluate([event('m_12', TODAY, '最近很累，不想活了。')]).some((alert) => alert.ruleId === 'self-harm' && alert.severity === 'emergency'))
  check('severe allergic reaction is emergency', evaluate([event('m_13', TODAY, '吃了新药后全身皮疹，嘴唇肿，喉咙发紧。')]).some((alert) => alert.severity === 'emergency' && ['anaphylaxis', 'breathing-difficulty'].includes(alert.ruleId)))
  check('medication reaction is flagged', evaluate([event('m_14', TODAY, '服药后出现皮疹和瘙痒。')]).some((alert) => alert.ruleId === 'medication-allergy' && alert.severity === 'urgent'))
  check('black stool with dizziness is emergency', evaluate([event('m_15', TODAY, '这两天黑便，站起来头晕心慌。')]).some((alert) => alert.ruleId === 'heavy-bleeding' && alert.severity === 'emergency'))
  check('heavy bleeding variants are covered', ['流了很多血。', '鼻子流血不止。'].every((text) => evaluate([event('m_15a', TODAY, text)]).some((alert) => alert.ruleId === 'heavy-bleeding' && alert.severity === 'emergency')))

  const bp = evaluate([event('m_16', TODAY, '测血压 190/120，感觉头有点胀。')])
  check('blood pressure 190/120 is urgent', bp.some((alert) => alert.ruleId === 'blood-pressure-crisis' && alert.severity === 'urgent'))
  const bpChest = evaluate([event('m_17', TODAY, '血压 190/110，同时胸痛出汗。')])
  check('BP crisis + chest pain keeps both alerts and an emergency', bpChest.some((alert) => alert.ruleId === 'blood-pressure-crisis' && alert.severity === 'urgent') && bpChest.some((alert) => alert.ruleId === 'chest-pain' && alert.severity === 'emergency'))
  check('BP 175/110 is not a crisis alert', !evaluate([event('m_18', TODAY, '血压 175/110。')]).some((alert) => alert.ruleId === 'blood-pressure-crisis'))
  check('SpO2 89% is emergency', evaluate([event('m_19', TODAY, '血氧 89%。')]).some((alert) => alert.ruleId === 'low-oxygen' && alert.severity === 'emergency'))
  check('SpO2 92% is urgent', evaluate([event('m_20', TODAY, '血氧饱和度 92%。')]).some((alert) => alert.ruleId === 'low-oxygen' && alert.severity === 'urgent'))
  check('SpO2 95% produces no oxygen alert', !evaluate([event('m_21', TODAY, '血氧 95%。')]).some((alert) => alert.ruleId === 'low-oxygen'))
  check('heart rate 131 is urgent', evaluate([event('m_22', TODAY, '心率 131 次/分。')]).some((alert) => alert.ruleId === 'heart-rate-abnormal' && alert.severity === 'urgent'))
  check('heart rate 44 is urgent', evaluate([event('m_23', TODAY, '脉搏 44。')]).some((alert) => alert.ruleId === 'heart-rate-abnormal'))
  check('heart rate 130/45 boundary is not flagged', !evaluate([event('m_24', TODAY, '心率 130，后来 45。')]).some((alert) => alert.ruleId === 'heart-rate-abnormal'))
  check('temperature 39.4 is not high-fever alert', !evaluate([event('m_25', TODAY, '体温 39.4℃。')]).some((alert) => alert.ruleId === 'high-fever'))
  check('temperature 39.5 is urgent', evaluate([event('m_26', TODAY, '体温 39.5℃。')]).some((alert) => alert.ruleId === 'high-fever' && alert.severity === 'urgent'))
  check('high fever with neck stiffness is emergency', evaluate([event('m_27', TODAY, '高热，伴颈项强直和剧烈头痛。')]).some((alert) => alert.ruleId === 'high-fever' && alert.severity === 'emergency'))
  check('fever 39.2 with neck stiffness is emergency', evaluate([event('m_27a', TODAY, '体温 39.2℃ 伴脖子硬。')]).some((alert) => alert.ruleId === 'high-fever' && alert.severity === 'emergency'))
  check('negated or resolved fever wording does not trigger high-fever', ['无发热，只有皮疹', '没有发烧，起了皮疹', '否认发热，有皮疹', '未发热，但起了皮疹', '不发烧，但出了皮疹', '发热已退，只有皮疹', '高热已退，只有皮疹', '高温已退，只有皮疹'].every((text) => !evaluate([event('m_27b', TODAY, text)]).some((alert) => alert.ruleId === 'high-fever')))
  check('normal temperature with a danger sign is not high-fever', !evaluate([event('m_27c', TODAY, '体温 36.5℃ 伴皮疹。')]).some((alert) => alert.ruleId === 'high-fever'))
  check('active fever wording with a danger sign is emergency', ['发热伴皮疹。', '发烧，起了皮疹。', '体温 38.2℃ 伴皮疹。'].every((text) => evaluate([event('m_27d', TODAY, text)]).some((alert) => alert.ruleId === 'high-fever' && alert.severity === 'emergency')))

  const old = evaluate([event('m_28', '2026-11-01', '当时胸痛出冷汗，后来去医院了。')])
  check('old events do not keep firing alerts', old.length === 0)
  const recordAlerts = evaluate([], [{ id: 'r_1', date: TODAY, kind: 'checkup', summary: '未见明显异常', notes: '', indicators: [{ key: 'sbp', name: '收缩压', value: 120, unit: 'mmHg', status: 'normal' }], rawText: '报告提示：如出现胸痛、呼吸困难请立即就医。' }])
  check('record rawText advice is not treated as symptoms', recordAlerts.length === 0)
  const recordBp = evaluate([], [{ id: 'r_2', date: TODAY, kind: 'daily', summary: '血压偏高', notes: '', indicators: [{ key: 'sbp', name: '收缩压', value: 185, unit: 'mmHg', status: 'high' }] }])
  check('record indicator crisis cites record evidence', recordBp.some((alert) => alert.ruleId === 'blood-pressure-crisis' && alert.evidence.some((item) => item.id === 'r_2' && item.kind === 'record')))
  check('alerts have full shape and evidence', bp.every((alert) => typeof alert.id === 'string' && typeof alert.title === 'string' && typeof alert.action === 'string' && Array.isArray(alert.evidence) && alert.evidence.every((item) => item.id && item.quote && item.date && item.label && item.kind)))
  check('alerts sort emergency before urgent', (() => { const list = evaluate([event('m_29', TODAY, '血压 190/120，同时胸痛出汗。')]); return list.length >= 2 && list[0].severity === 'emergency' })())
}

function makeAdvisor() {
  const state = { calls: [], fail: false, response: null }
  return {
    state,
    async resolveModel() { return { provider: 'stub', model: 'stub', imageSupported: false } },
    async complete({ system, user, maxTokens, signal, sessionId }) {
      state.calls.push({ system, user, maxTokens, hasSignal: Boolean(signal), sessionId })
      if (state.fail) throw new Error('模型超时')
      if (typeof state.response === 'function') return state.response({ system, user })
      return state.response ?? JSON.stringify({ summary: '', hypotheses: [], questions: [] })
    },
  }
}

async function waitUntil(fn, timeoutMs = 3000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await fn()) return true
    await sleep(20)
  }
  return false
}

async function testEngine() {
  console.log('background inference engine')
  const root = await mkdtemp(join(tmpdir(), 'dsh-health-inference-'))
  try {
    const store = new HealthStore(root)
    await store.init()
    const alice = await store.createPerson({ name: '推断甲', sex: 'female', birthDate: '1988-03-02', heightCm: 162 })
    const bob = await store.createPerson({ name: '推断乙', sex: 'male', birthDate: '1985-06-01', heightCm: 175 })
    const memory = new HealthMemory({ store })
    const fatigue = await memory.addEvent(alice.id, { date: TODAY, text: '最近容易疲劳，面色苍白，月经量多。' })
    const chest = await memory.addEvent(alice.id, { date: TODAY, text: '今天下午胸痛，出冷汗，喘不上气。' })
    const { record } = await store.addRecord(alice.id, { kind: 'daily', date: TODAY, indicators: [{ name: '收缩压', value: 128, unit: 'mmHg' }], notes: '最近睡眠一般，每晚约 6 小时。', summary: '日常记录' })
    const bobEvent = await memory.addEvent(bob.id, { date: TODAY, text: '乙成员记录：牙痛两天。' })

    const advisor = makeAdvisor()
    advisor.state.response = JSON.stringify({
      summary: '目前记录提示需要关注贫血方向与胸部症状，建议尽快由医生评估。',
      hypotheses: [
        {
          label: '缺铁性贫血可能',
          urgency: 'see-doctor',
          confidence: 'moderate',
          summary: '容易疲劳、面色苍白且月经量多，提示需要排查缺铁性贫血。',
          supporting: [{ eventId: fatigue.id, quote: '容易疲劳' }, { eventId: 'm_fabricated_000', quote: '编造的证据' }],
          contradicting: [{ eventId: record.id, quote: '睡眠一般' }],
          missingInfo: ['血常规、铁蛋白', '月经量增多的持续时间'],
          nextSteps: [{ type: 'test', text: '查血常规、铁蛋白', timeframe: '1-2 周内' }, { type: 'doctor', text: '如头晕加重请就诊' }],
          cannotMiss: ['活动性出血导致的贫血'],
          whenToSeekCare: ['晕厥、活动后气促或黑便时立即就医'],
        },
        {
          label: '需排除的胸部急症',
          urgency: 'urgent',
          confidence: 'moderate',
          summary: '有胸痛和冷汗记录，需要医生尽快评估。',
          supporting: [{ eventId: chest.id, quote: '胸痛，出冷汗' }, { eventId: record.id, quote: '睡眠一般' }],
          contradicting: [],
          missingInfo: ['胸痛持续时间', '是否放射到手臂或下颌'],
          nextSteps: [{ type: 'doctor', text: '尽快就医评估胸痛', timeframe: '今天/尽快' }],
          cannotMiss: ['急性冠脉综合征、肺栓塞等'],
          whenToSeekCare: ['胸痛持续不缓解、呼吸困难、晕厥时立即拨打 120'],
        },
        {
          label: '只有伪造证据的假设',
          urgency: 'self-monitor',
          confidence: 'low',
          summary: '这条应被丢弃，因为只引用了不存在的证据。',
          supporting: [{ eventId: 'm_does_not_exist', quote: '不存在' }],
          contradicting: [],
          missingInfo: [],
          nextSteps: [],
          cannotMiss: [],
          whenToSeekCare: [],
        },
        {
          label: '确诊糖尿病',
          urgency: 'see-doctor',
          confidence: 'high',
          summary: '不允许使用确诊措辞。',
          supporting: [{ eventId: fatigue.id, quote: '容易疲劳' }],
        },
      ],
      questions: ['最近月经量是否比平时明显增多？', '胸痛是否已经缓解？'],
    })
    const config = () => ({ memory: { hypothesisDebounceMs: 30, maxAutoHypotheses: 5 } })
    const inference = new HealthInference({ store, memory, advisor, config })
    const session = { inference, memory, store, alice, bob, fatigue, chest, record, bobEvent }

    const initial = await inference.getState(alice.id)
    check('initial state is idle with no hypotheses', initial.analysis.status === 'idle' && initial.hypotheses.length === 0)
    check('initial state already exposes deterministic alerts', initial.alerts.some((alert) => alert.ruleId === 'chest-pain' && alert.severity === 'emergency'))
    check('other member has no alerts from Alice', (await inference.getState(bob.id)).alerts.every((alert) => alert.ruleId !== 'chest-pain'))

    const pendingState = await inference.schedule(alice.id)
    check('schedule exposes pending immediately', pendingState.analysis.status === 'pending')
    const done = await waitUntil(async () => (await inference.getState(alice.id)).analysis.status === 'done')
    check('background schedule finishes as done', done)
    const first = await inference.getState(alice.id)
    check('stub model was called once', advisor.state.calls.length === 1)
    check('background model call carries a session id', advisor.state.calls[0].sessionId === `health-manager:${alice.id}:hypotheses`)
    check('background model call reserves room for reasoning plus full JSON', advisor.state.calls[0].maxTokens === 12000, String(advisor.state.calls[0].maxTokens))
    check('prompt names member, evidence ids and alert', advisor.state.calls[0].user.includes(fatigue.id) && advisor.state.calls[0].user.includes(record.id) && advisor.state.calls[0].user.includes('胸痛'))
    check('prompt is de-identified (no real member name)', !advisor.state.calls[0].user.includes(alice.name) && advisor.state.calls[0].user.includes('匿名成员'))
    check('prompt includes safety system instructions', advisor.state.calls[0].system.includes('不是医生') && advisor.state.calls[0].system.includes('不得编造'))
    check('only two valid hypotheses remain', first.hypotheses.length === 2)
    check('fabricated-only hypothesis dropped', !first.hypotheses.some((item) => item.label.includes('伪造')))
    check('diagnosis wording label rejected', !first.hypotheses.some((item) => item.label.includes('确诊')))
    check('valid hypothesis has evidence objects with dates', first.hypotheses[0].supporting.every((item) => typeof item.id === 'string' && item.id.length > 0 && item.date === TODAY && ['memory', 'record'].includes(item.kind) && item.label))
    check('invalid evidence id is dropped from supporting', first.hypotheses.every((item) => !item.supporting.some((ev) => ev.id === 'm_fabricated_000')))
    check('valid record evidence is resolved', first.hypotheses.some((item) => item.supporting.some((ev) => ev.id === record.id && ev.kind === 'record')))
    check('verified quote is kept', first.hypotheses.some((item) => item.supporting.some((ev) => ev.quote === '容易疲劳')))
    check('hypotheses sorted urgent/see-doctor before others', (() => { const ranks = { emergency: 0, urgent: 1, 'see-doctor': 2, 'self-monitor': 3, insufficient: 4 }; return first.hypotheses.every((item, index, list) => index === 0 || (ranks[list[index - 1].urgency] ?? 9) <= (ranks[item.urgency] ?? 9)) })())
    check('summary and questions persisted', first.summary.includes('贫血') && first.questions.length === 2)
    check('model name recorded from advisor', first.analysis.model === 'stub/stub')

    const label = first.hypotheses.find((item) => item.label === '缺铁性贫血可能')
    const helpful = await inference.feedback(alice.id, label.id, 'helpful')
    const updatedLabel = helpful.hypotheses.find((item) => item.id === label.id)
    check('feedback updates status and value', updatedLabel.status === 'supported' && updatedLabel.feedback === 'helpful')
    check('feedback persists in hypotheses.json', JSON.parse(await readFile(join(memory.memoryDir(alice.id), 'hypotheses.json'), 'utf8')).hypotheses.some((item) => item.id === label.id && item.status === 'supported'))
    let invalidFeedback = false
    try { await inference.feedback(alice.id, label.id, 'unknown-value') } catch { invalidFeedback = true }
    check('unknown feedback rejected', invalidFeedback)
    let missingFeedback = false
    try { await inference.feedback(alice.id, 'h_missing', 'helpful') } catch { missingFeedback = true }
    check('feedback for unknown hypothesis rejected', missingFeedback)

    await inference.schedule(alice.id)
    await sleep(120)
    check('unchanged evidence does not call the model again', advisor.state.calls.length === 1)

    await memory.addEvent(alice.id, { date: TODAY, text: '医生说上次血常规提示血红蛋白偏低，建议复查铁蛋白。' })
    const pendingAfterNew = await inference.schedule(alice.id)
    check('new event schedules a new analysis', pendingAfterNew.analysis.status === 'pending' || pendingAfterNew.analysis.status === 'running')
    const doneAgain = await waitUntil(async () => (await inference.getState(alice.id)).analysis.status === 'done', 4000)
    const afterSecond = await inference.getState(alice.id)
    check('second background run finishes', doneAgain && advisor.state.calls.length === 2)
    check('feedback status survives re-analysis', afterSecond.hypotheses.find((item) => item.id === label.id)?.status === 'supported')
    check('second prompt includes the new doctor note', advisor.state.calls[1].user.includes('血红蛋白偏低'))

    const refreshed = await inference.refresh(alice.id, { force: true })
    check('refresh forces and resolves a run', refreshed.analysis.status === 'done' && advisor.state.calls.length === 3)

    advisor.state.fail = true
    const failed = await inference.refresh(alice.id, { force: true })
    check('model failure becomes analysis error', failed.analysis.status === 'error' && /风险评估暂时失败/.test(failed.analysis.error || ''))
    check('model failure keeps previous hypotheses', failed.hypotheses.length === 2 && failed.hypotheses.some((item) => item.id === label.id))
    check('model failure still returns deterministic alerts', failed.alerts.some((alert) => alert.ruleId === 'chest-pain'))
    advisor.state.fail = false

    advisor.state.response = 'not a json object'
    const invalidModel = await inference.refresh(alice.id, { force: true })
    check('invalid model JSON becomes analysis error', invalidModel.analysis.status === 'error')
    check('invalid model JSON keeps previous hypotheses', invalidModel.hypotheses.length === 2)
    advisor.state.response = JSON.stringify({ summary: '已恢复', hypotheses: [], questions: [] })
    const recovered = await inference.refresh(alice.id, { force: true })
    check('recovered run with empty hypotheses clears them', recovered.analysis.status === 'done' && recovered.hypotheses.length === 0)

    await memory.addEvent(alice.id, { date: TODAY, text: '今天又胸痛，出冷汗。' })
    const staleTimer = await inference.schedule(alice.id)
    check('scheduled pending is visible before dispose', staleTimer.analysis.status === 'pending' || staleTimer.analysis.status === 'running')
    const callsBeforeDispose = advisor.state.calls.length
    inference.dispose()
    await sleep(80)
    check('dispose cancels a pending timer', advisor.state.calls.length === callsBeforeDispose)

    // A fresh instance must turn a stale persisted pending state into an error.
    await writeFile(join(memory.memoryDir(alice.id), 'hypotheses.json'), JSON.stringify({
      version: 1, personId: alice.id, updatedAt: localTimestamp(), evidenceHash: '', analysis: { status: 'pending', updatedAt: localTimestamp(), startedAt: null, error: null, model: null }, summary: '', questions: [], hypotheses: [],
    }), 'utf8')
    const fresh = new HealthInference({ store, memory, advisor, config })
    const stale = await fresh.getState(alice.id)
    check('stale pending state from a previous process becomes an error', stale.analysis.status === 'error' && /中断/.test(stale.analysis.error || ''))
    fresh.dispose()

    // Inference can be disabled without disabling deterministic alerts.
    const disabledAdvisor = makeAdvisor()
    const disabled = new HealthInference({ store, memory, advisor: disabledAdvisor, config: () => ({ memory: { inference: false } }) })
    const disabledState = await disabled.schedule(alice.id)
    check('disabled inference does not call the model', disabledAdvisor.state.calls.length === 0 && disabledState.analysis.status === 'idle')
    check('disabled inference still exposes alerts', disabledState.alerts.some((alert) => alert.ruleId === 'chest-pain'))
    disabled.dispose()

    // Cross-member isolation: Bob's prompt must never contain Alice's events.
    advisor.state.calls.length = 0
    advisor.state.response = JSON.stringify({
      summary: '仅基于乙的记录',
      hypotheses: [{ label: '牙痛原因待查', urgency: 'see-doctor', confidence: 'low', summary: '记录提到牙痛。', supporting: [{ eventId: bobEvent.id, quote: '牙痛' }], contradicting: [], missingInfo: [], nextSteps: [], cannotMiss: [], whenToSeekCare: [] }],
      questions: [],
    })
    const bobInference = new HealthInference({ store, memory, advisor, config })
    await bobInference.refresh(bob.id, { force: true })
    check('Bob prompt contains only Bob evidence', advisor.state.calls[0].user.includes(bobEvent.id) && !advisor.state.calls[0].user.includes(fatigue.id) && !advisor.state.calls[0].user.includes(chest.id))
    const bobState = await bobInference.getState(bob.id)
    check('Bob hypotheses only cite Bob evidence', bobState.hypotheses.every((item) => item.supporting.every((ev) => ev.id === bobEvent.id)))
    check('Alice hypotheses are unaffected by Bob', (await bobInference.getState(alice.id)).hypotheses.every((item) => item.supporting.every((ev) => ev.id !== bobEvent.id)))
    bobInference.dispose()

    // Evidence pool must be scoped: Alice's model cannot cite Bob's event.
    advisor.state.calls.length = 0
    advisor.state.response = JSON.stringify({
      summary: '伪造跨成员',
      hypotheses: [{ label: '跨成员引用应被丢弃', urgency: 'self-monitor', confidence: 'low', summary: 'x', supporting: [{ eventId: bobEvent.id, quote: '牙痛' }] }],
      questions: [],
    })
    const aliceAgain = new HealthInference({ store, memory, advisor, config })
    const crossState = await aliceAgain.refresh(alice.id, { force: true })
    check('cross-member evidence id is discarded', crossState.hypotheses.length === 0)
    aliceAgain.dispose()

    // Direct event deletion should be reflected in alerts on the next read.
    for (const item of await memory.activeEvents(alice.id)) await memory.deleteEvent(alice.id, item.id)
    const cleared = await fresh.getState(alice.id)
    check('deleting all events clears alerts', cleared.alerts.length === 0)

    // Prompt evidence must use the most recent records, not the oldest stored ones.
    const carol = await store.createPerson({ name: '推断丙', sex: 'unknown' })
    for (let index = 1; index <= 15; index += 1) {
      const day = String(index).padStart(2, '0')
      await store.addRecord(carol.id, { kind: 'daily', date: `2026-11-${day}`, summary: `排序测试 ${index}`, notes: `排序测试记录 ${index}` })
    }
    const carolRecords = await store.listRecords(carol.id)
    check('listRecords keeps oldest-first order', carolRecords.length === 15 && carolRecords.every((item, index) => index === 0 || String(carolRecords[index - 1].date) <= String(item.date)))
    const orderPrompt = inference.buildEvidencePrompt(carol, [], carolRecords, [], {})
    const promptRecordIds = [...orderPrompt.allowed.keys()]
    const newestTwelve = carolRecords.slice(-12).map((item) => item.id).reverse()
    check('prompt includes the newest 12 records and excludes older ones', promptRecordIds.length === 12 && newestTwelve.every((id) => promptRecordIds.includes(id)) && !promptRecordIds.includes(carolRecords[0].id))
    check('prompt lists records from newest to oldest', promptRecordIds.join(',') === newestTwelve.join(','))

    // Gateway routes (e.g. opencode-go) require a session-routing header.
    // HealthAdvisor must forward an explicit sessionId, or synthesize a
    // non-empty fallback for UI/tool calls that have no caller session.
    const streamCalls = []
    const llmStub = {
      async resolveModelInfo() { return { id: 'stub', name: 'stub', inputModalities: ['text', 'image'] } },
      stream(options) {
        streamCalls.push(options)
        return (async function* () {
          yield { type: 'text-delta', index: 0, text: '{"ok":true}' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    }
    const realAdvisor = new HealthAdvisor({
      getLlm: () => llmStub,
      getDefaultModel: () => ({ currentSelection: () => ({ provider: 'opencode-go', model: 'deepseek-v4.1-flash' }) }),
      timeoutMs: () => 5000,
      modelOverride: () => ({ provider: '', model: '' }),
    })
    const explicit = await realAdvisor.complete({ system: 's', user: 'u', sessionId: 'health-manager:p_test:hypotheses' })
    check('HealthAdvisor passes explicit sessionId to llm.stream', explicit === '{"ok":true}' && streamCalls[0]?.sessionId === 'health-manager:p_test:hypotheses')
    await realAdvisor.complete({ system: 's', user: 'u' })
    check('HealthAdvisor synthesizes a sessionId when caller omits one', typeof streamCalls[1]?.sessionId === 'string' && streamCalls[1].sessionId.startsWith('health-manager:'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

try {
  testRules()
  await testEngine()
} catch (error) {
  failures.push('unexpected error')
  console.error(error)
}
console.log(failures.length === 0 ? 'ALL PASS' : `FAILURES: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
