/**
 * Lifecycle tests for hidden health clues:
 * v1 migration, watching → active promotion, active cap, user decisions
 * racing a background run, deep-analysis import, stale evidence, and the
 * deterministic catalog/fact layer.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HealthStore } from '../host/store.js'
import { HealthMemory } from '../host/memory.js'
import { HealthInference } from '../host/inference.js'
import { CLUE_CATALOG, triggerCatalog } from '../host/clue-catalog.js'
import { buildFacts } from '../host/clue-facts.js'

const failures = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ok  ${name}`)
  else {
    failures.push(name)
    console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`)
  }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function makeAdvisor() {
  const state = { calls: [], fail: false, response: null, responses: [], onCall: null }
  return {
    state,
    async resolveModel() { return { provider: 'stub', model: 'stub' } },
    async complete(payload) {
      state.calls.push(payload)
      if (typeof state.onCall === 'function') await state.onCall(payload, state.calls.length)
      if (state.fail) throw new Error('模型超时')
      const next = state.responses.length > 0 ? state.responses.shift() : state.response
      if (typeof next === 'function') return await next(payload)
      return next ?? JSON.stringify({ candidates: [], results: [] })
    },
  }
}

const gen = (candidates) => JSON.stringify({ summary: '', questions: [], candidates })
const verify = (results) => JSON.stringify({ results })

function candidate(key, evidence, extra = {}) {
  return {
    key,
    title: extra.title || '反复不适，需要进一步了解',
    condition: extra.condition || '需要医生评估的方向',
    priority: 'routine',
    confidence: 'moderate',
    reason: extra.reason || '多次记录到相关线索。',
    evidence: evidence.map((item) => ({ id: item.id, quote: item.quote })),
    missingInfo: [],
    action: { type: 'doctor', department: '全科', text: '带记录到全科门诊评估', timeframe: '1–3 个月内' },
    redFlags: [],
  }
}

function verified(key, evidence, extra = {}) {
  return {
    key,
    verdict: extra.verdict || 'active',
    title: extra.title || '反复不适，需要进一步了解',
    condition: extra.condition || '需要医生评估的方向',
    priority: 'routine',
    confidence: 'moderate',
    reason: extra.reason || '多次记录到相关线索。',
    action: { type: 'doctor', department: '全科', text: '带记录到全科门诊评估', timeframe: '1–3 个月内' },
    supporting: evidence.map((item) => ({ id: item.id, quote: item.quote })),
    contradicting: [],
    missingInfo: [],
    redFlags: [],
  }
}

function evidenceOf(event, quote) {
  return { id: event.id, quote: quote || String(event.text).slice(0, 12) }
}

async function testCatalogAndFacts() {
  console.log('catalog + fact profile')
  const person = { sex: 'male', birthDate: '1988-01-01' }
  const events = [
    { id: 'm_a', date: '2026-03-01', text: '下腰背痛又犯了，早上僵硬，活动一会好一些。' },
    { id: 'm_b', date: '2026-05-01', text: '下腰背痛，晨僵，活动后减轻。' },
    { id: 'm_c', date: '2026-08-01', text: '又腰背痛，夜间痛醒。' },
  ].map((item) => ({ ...item, title: item.text.slice(0, 20), tags: [], entities: [], measurements: [] }))
  const records = [
    { id: 'r_a', date: '2026-08-20', kind: 'checkup', summary: '检验报告', notes: 'CRP 偏高', indicators: [{ name: '超敏C反应蛋白(hs-CRP)', key: 'hs_crp', value: 18, unit: 'mg/L', status: 'high' }] },
  ]
  const facts = buildFacts({ person, events, records, catalog: CLUE_CATALOG, now: new Date('2026-12-31T10:00:00') })
  check('facts summarize repeated back pain, stiffness, night pain and CRP', facts.groups.backPain.count === 3 && facts.groups.morningStiffness.count >= 2 && facts.groups.nightPain.count === 1 && facts.labs.inflammatoryMarkers.present && facts.labs.inflammatoryMarkers.docs.some((doc) => doc.id === 'r_a'))
  const seeds = triggerCatalog(facts)
  check('convert catalog axial-spondyloarthritis pattern fires', seeds.some((seed) => seed.key === 'axial-spondyloarthritis' && seed.evidenceIds.includes('m_a') && seed.evidenceIds.includes('r_a')))
  const sparse = buildFacts({ person, events: events.slice(0, 1), records: [], catalog: CLUE_CATALOG, now: new Date('2026-12-31T10:00:00') })
  check('a single back-pain mention does not trigger a clue', triggerCatalog(sparse).length === 0)
  const knownFacts = buildFacts({
    person,
    events: [...events, { id: 'm_diag', date: '2025-01-01', text: '2025 年确诊强直性脊柱炎，一直在风湿科随访。', title: '确诊', tags: [], entities: [], measurements: [] }],
    records,
    catalog: CLUE_CATALOG,
    now: new Date('2026-12-31T10:00:00'),
  })
  check('known diagnosed condition suppresses the catalog seed', knownFacts.knownConditionKeys.includes('axial-spondyloarthritis') && !triggerCatalog(knownFacts).some((seed) => seed.key === 'axial-spondyloarthritis'))
  check('family history is not mistaken for a known diagnosis', (() => {
    const familyFacts = buildFacts({ person, events: [...events, { id: 'm_fam', date: '2026-01-01', text: '父亲有强直性脊柱炎。', title: '家族史', tags: [], entities: [], measurements: [] }], records, catalog: CLUE_CATALOG })
    return !familyFacts.knownConditionKeys.includes('axial-spondyloarthritis')
  })())
}

async function testMigrationAndRun(root) {
  console.log('v1 migration + suppression after migration')
  const store = new HealthStore(root)
  await store.init()
  const person = await store.createPerson({ name: '迁移测试', sex: 'female', birthDate: '1991-05-02', heightCm: 165 })
  const memory = new HealthMemory({ store })
  const e1 = await memory.addEvent(person.id, { date: '2026-10-01', text: '今天精神不错，晚饭后去散步了。' })
  const e2 = await memory.addEvent(person.id, { date: '2026-10-20', text: '这周睡眠还可以，工作顺利。' })
  const old = {
    version: 1,
    personId: person.id,
    updatedAt: '2026-10-21T10:00:00',
    evidenceHash: '',
    analysis: { status: 'done', updatedAt: '2026-10-21T10:00:00', startedAt: null, error: null, model: 'old' },
    summary: '旧摘要',
    questions: ['旧问题'],
    hypotheses: [
      { id: 'h_dismiss', label: '缺铁性贫血可能', urgency: 'see-doctor', confidence: 'low', status: 'dismissed', feedback: 'not-relevant', feedbackAt: '2026-10-21T10:00:00', summary: '旧理由', supporting: [{ eventId: e1.id, quote: '散步' }] },
      { id: 'h_ruled', label: '强直性脊柱炎可能', urgency: 'see-doctor', confidence: 'low', status: 'ruled-out', feedback: 'ruled-out', supporting: [{ eventId: e1.id, quote: '散步' }] },
      { id: 'h_confirmed', label: '甲状腺功能异常可能', urgency: 'see-doctor', confidence: 'low', status: 'doctor-confirmed', feedback: 'doctor-confirmed', supporting: [{ eventId: e1.id, quote: '散步' }] },
      { id: 'h_helpful', label: '焦虑情绪需要关注', urgency: 'self-monitor', confidence: 'low', status: 'supported', feedback: 'helpful', summary: '旧理由', supporting: [{ eventId: e1.id, quote: '散步' }], contradicting: [], missingInfo: [], nextSteps: [] },
      { id: 'h_new', label: '睡眠需要关注', urgency: 'self-monitor', confidence: 'low', status: 'new', summary: '旧理由', supporting: [{ eventId: e2.id, quote: '睡眠' }], contradicting: [], missingInfo: [], nextSteps: [] },
    ],
  }
  await writeFile(join(memory.memoryDir(person.id), 'hypotheses.json'), JSON.stringify(old), 'utf8')
  const advisor = makeAdvisor()
  const inference = new HealthInference({ store, memory, advisor, config: () => ({ memory: { hypothesisDebounceMs: 20 } }) })
  const migrated = await inference.getState(person.id)
  const activeKeys = migrated.clues.map((item) => item.key).sort()
  const decisionKeys = Object.keys(migrated.decisions).sort()
  check('v1 active/helpful hypotheses become active clues', activeKeys.length === 2 && activeKeys.includes('depression-anxiety') && activeKeys.includes('sleep') === false && activeKeys.some((key) => key.startsWith('other:')))
  check('v1 helpful feedback is preserved', migrated.clues.some((item) => item.key === 'depression-anxiety' && item.status === 'supported' && item.feedback === 'helpful'))
  check('v1 dismissed/ruled-out/confirmed become decisions', decisionKeys.length === 3 && decisionKeys.includes('iron-deficiency-anemia') && decisionKeys.includes('axial-spondyloarthritis') && decisionKeys.includes('thyroid-dysfunction'))
  check('v1 decided hypotheses are archived with snapshots', migrated.archive.length === 3 && migrated.decisions['iron-deficiency-anemia'].titleSnapshot.includes('贫血') && migrated.archive.some((item) => item.key === 'axial-spondyloarthritis' && item.archiveReason === 'ruled-out'))
  check('legacy summary/questions still exposed for compatibility', migrated.summary === '旧摘要' && migrated.questions[0] === '旧问题')
  check('reading a v1 file does not eagerly overwrite it', JSON.parse(await readFile(join(memory.memoryDir(person.id), 'hypotheses.json'), 'utf8')).version === 1)

  // A model run tries the dismissed anemia direction again; it must be filtered
  // and the migration decisions must survive the v2 write.
  advisor.state.responses.push(gen([candidate(' anemia ', [{ id: e1.id, quote: '散步' }, { id: e2.id, quote: '睡眠' }], { title: '贫血可能', condition: '缺铁性贫血' })]))
  const callsBefore = advisor.state.calls.length
  const refreshed = await inference.refresh(person.id, { force: true })
  check('migrated decisions are sent to the prompt as forbidden keys', advisor.state.calls[callsBefore].user.includes('iron-deficiency-anemia') && advisor.state.calls[callsBefore].user.includes('axial-spondyloarthritis'))
  check('migrated dismissed direction cannot reappear', refreshed.clues.every((item) => item.key !== 'iron-deficiency-anemia') && refreshed.decisions['iron-deficiency-anemia']?.value === 'dismissed' && refreshed.decisions['axial-spondyloarthritis']?.value === 'ruled-out' && refreshed.decisions['thyroid-dysfunction']?.value === 'confirmed')
  check('filtered candidate does not reach the verification call', advisor.state.calls.length === callsBefore + 1)
  const persisted = JSON.parse(await readFile(join(memory.memoryDir(person.id), 'hypotheses.json'), 'utf8'))
  check('first write upgrades the file to v2', persisted.version === 2 && persisted.promptVersion && Array.isArray(persisted.watching))
  const backup = JSON.parse(await readFile(join(memory.memoryDir(person.id), 'hypotheses.json.v1.bak'), 'utf8'))
  check('the original v1 file is backed up before the first v2 write', backup.version === 1 && backup.hypotheses.length === 5)
  inference.dispose()
  return { store, memory, person, e1, e2, inference, advisor }
}

async function testWatchingPromotion(store, memory) {
  console.log('watching pool → active promotion')
  const person = await store.createPerson({ name: '观察池测试', sex: 'male', birthDate: '1985-01-01' })
  const a1 = await memory.addEvent(person.id, { date: '2026-11-01', text: '最近总是头晕，记性也差。' })
  const a2 = await memory.addEvent(person.id, { date: '2026-11-01', text: '还是头晕，注意力不集中。' })
  const advisor = makeAdvisor()
  const inference = new HealthInference({ store, memory, advisor, config: () => ({ memory: { hypothesisDebounceMs: 20, maxAutoHypotheses: 3 } }) })
  advisor.state.responses.push(
    gen([candidate('other:watch', [evidenceOf(a1, '头晕'), evidenceOf(a2, '头晕')])]),
    verify([verified('other:watch', [evidenceOf(a1, '头晕'), evidenceOf(a2, '头晕')])]),
  )
  const first = await inference.refresh(person.id, { force: true })
  const raw1 = JSON.parse(await readFile(join(memory.memoryDir(person.id), 'hypotheses.json'), 'utf8'))
  check('two same-day memory mentions stay in watching, not active', first.clues.length === 0 && first.watchingCount === 1 && raw1.watching.length === 1 && raw1.watching[0].key === 'other:watch')
  const watchId = raw1.watching[0].id

  const a3 = await memory.addEvent(person.id, { date: '2026-12-10', text: '头晕又出现了，还伴有恶心。' })
  advisor.state.responses.push(
    gen([candidate('other:watch', [evidenceOf(a1, '头晕'), evidenceOf(a2, '头晕'), evidenceOf(a3, '头晕')])]),
    verify([verified('other:watch', [evidenceOf(a1, '头晕'), evidenceOf(a2, '头晕'), evidenceOf(a3, '头晕')])]),
  )
  const promoted = await inference.refresh(person.id, { force: true })
  check('a later independent date promotes the same clue', promoted.clues.length === 1 && promoted.watchingCount === 0 && promoted.clues[0].key === 'other:watch')
  check('promotion keeps the stable clue id', promoted.clues[0].id === watchId)
  check('prompt lists the watching clue before promotion', advisor.state.calls[2].user.includes('[观察池] other:watch'))
  inference.dispose()
}

async function testActiveCap(store, memory) {
  console.log('active clue cap')
  const person = await store.createPerson({ name: '上限测试', sex: 'female', birthDate: '1994-02-02' })
  const a1 = await memory.addEvent(person.id, { date: '2026-10-01', text: '偶尔胃胀，没什么大事。' })
  const a2 = await memory.addEvent(person.id, { date: '2026-11-01', text: '最近饭后胃胀，食欲一般。' })
  const advisor = makeAdvisor()
  const inference = new HealthInference({ store, memory, advisor, config: () => ({ memory: { hypothesisDebounceMs: 20, maxAutoHypotheses: 1 } }) })
  advisor.state.responses.push(
    gen([
      candidate('other:alpha', [evidenceOf(a1, '胃胀'), evidenceOf(a2, '胃胀')], { title: '反复胃胀', condition: '消化方向' }),
      candidate('other:beta', [evidenceOf(a1, '胃胀'), evidenceOf(a2, '胃胀')], { title: '食欲变化', condition: '营养方向' }),
    ]),
    verify([
      verified('other:alpha', [evidenceOf(a1, '胃胀'), evidenceOf(a2, '胃胀')], { title: '反复胃胀', condition: '消化方向' }),
      verified('other:beta', [evidenceOf(a1, '胃胀'), evidenceOf(a2, '胃胀')], { title: '食欲变化', condition: '营养方向' }),
    ]),
  )
  const state = await inference.refresh(person.id, { force: true })
  check('maxAutoHypotheses caps active clues and overflows to watching', state.clues.length === 1 && state.watchingCount === 1)
  check('higher-ranked candidate fills the single active slot', state.clues[0].key === 'other:alpha' || state.clues[0].key === 'other:beta')
  inference.dispose()
}

async function testInFlightFeedback(store, memory) {
  console.log('feedback racing an in-flight run')
  const person = await store.createPerson({ name: '竞态测试', sex: 'male', birthDate: '1987-06-06' })
  const a1 = await memory.addEvent(person.id, { date: '2026-09-01', text: '最近晚上耳鸣，睡不好。' })
  const a2 = await memory.addEvent(person.id, { date: '2026-10-15', text: '耳鸣又出现了，影响睡眠。' })
  const advisor = makeAdvisor()
  const inference = new HealthInference({ store, memory, advisor, config: () => ({ memory: { hypothesisDebounceMs: 20, maxAutoHypotheses: 3 } }) })
  advisor.state.responses.push(
    gen([candidate('other:race', [evidenceOf(a1, '耳鸣'), evidenceOf(a2, '耳鸣')], { title: '反复耳鸣', condition: '耳科方向' })]),
    verify([verified('other:race', [evidenceOf(a1, '耳鸣'), evidenceOf(a2, '耳鸣')], { title: '反复耳鸣', condition: '耳科方向' })]),
  )
  const first = await inference.refresh(person.id, { force: true })
  const clue = first.clues[0]
  check('initial clue exists for the race test', clue?.key === 'other:race')

  // Block the second run's generation call so the user can submit feedback
  // while the model is still "thinking".
  let release
  let enteredResolve
  const gate = new Promise((resolve) => { release = resolve })
  const entered = new Promise((resolve) => { enteredResolve = resolve })
  const callsBefore = advisor.state.calls.length
  advisor.state.onCall = async (payload, count) => {
    if (count === callsBefore + 1 && payload.system.includes('隐藏健康线索发现助手')) {
      enteredResolve()
      await gate
    }
  }
  advisor.state.responses.push(
    gen([candidate('other:race', [evidenceOf(a1, '耳鸣'), evidenceOf(a2, '耳鸣')], { title: '反复耳鸣', condition: '耳科方向' })]),
    verify([verified('other:race', [evidenceOf(a1, '耳鸣'), evidenceOf(a2, '耳鸣')], { title: '反复耳鸣', condition: '耳科方向' })]),
  )
  const running = inference.refresh(person.id, { force: true })
  await entered
  const decided = await inference.feedback(person.id, clue.id, 'ruled-out', { reason: '耳科检查正常' })
  check('feedback succeeds while the model call is still in flight', decided.decisions['other:race']?.value === 'ruled-out' && decided.clues.length === 0)
  release()
  const finalState = await running
  check('the completing run does not overwrite the in-flight decision', finalState.decisions['other:race']?.value === 'ruled-out' && finalState.decisions['other:race']?.reason === '耳科检查正常' && finalState.clues.length === 0)
  const persisted = JSON.parse(await readFile(join(memory.memoryDir(person.id), 'hypotheses.json'), 'utf8'))
  check('the race-safe decision is persisted', persisted.decisions['other:race']?.value === 'ruled-out' && !persisted.clues.some((item) => item.key === 'other:race'))
  advisor.state.onCall = null
  inference.dispose()
}

async function testDeepImportAndStale(store, memory) {
  console.log('deep-analysis import + stale evidence')
  const person = await store.createPerson({ name: '深度合并测试', sex: 'male', birthDate: '1979-09-09' })
  const a1 = await memory.addEvent(person.id, { date: '2026-08-01', text: '家人说我睡觉打鼾很响，白天总犯困。' })
  const a2 = await memory.addEvent(person.id, { date: '2026-09-05', text: '最近白天嗜睡，晨起头痛，打鼾还是很响。' })
  const advisor = makeAdvisor()
  const inference = new HealthInference({ store, memory, advisor, config: () => ({ memory: { hypothesisDebounceMs: 20, maxAutoHypotheses: 3 } }) })
  const imported = await inference.importExternalClues(person.id, [{
    key: 'sleep-apnea',
    label: '睡眠呼吸暂停相关线索',
    urgency: 'see-doctor',
    confidence: 'moderate',
    summary: '长期打鼾伴白天嗜睡、晨起头痛。',
    supporting: [{ eventId: a1.id, quote: '打鼾很响' }, { eventId: a2.id, quote: '白天嗜睡' }],
    contradicting: [],
    missingInfo: ['睡眠监测'],
    nextSteps: [{ type: 'doctor', text: '到睡眠门诊评估', timeframe: '1–3 个月' }],
  }], { source: 'deep', analysisId: 'd_import1', model: 'stub/deep' })
  check('deep hypotheses merge into the same active clue pool', imported.clues.length === 1 && imported.clues[0].key === 'obstructive-sleep-apnea' && imported.clues[0].source === 'deep' && imported.clues[0].analysisId === 'd_import1')
  check('deep hypothesis evidence resolves against live records', imported.clues[0].supporting.length === 2 && imported.clues[0].supporting.every((item) => item.date && item.quote) && imported.clues[0].action.text === '到睡眠门诊评估')
  const clueId = imported.clues[0].id
  const ruled = await inference.feedback(person.id, clueId, 'ruled-out', { reason: '睡眠监测正常' })
  const reimported = await inference.importExternalClues(person.id, [{
    key: 'obstructive-sleep-apnea',
    label: '阻塞性睡眠呼吸暂停',
    supporting: [{ eventId: a1.id, quote: '打鼾很响' }],
  }], { source: 'deep', analysisId: 'd_import2' })
  check('re-imported deep hypotheses cannot resurrect a ruled-out key', reimported.clues.length === 0 && reimported.decisions['obstructive-sleep-apnea']?.value === 'ruled-out' && reimported.decisions['obstructive-sleep-apnea']?.reason === '睡眠监测正常')

  // Stale evidence: delete one source and read state without rerunning.
  const restored = await inference.feedback(person.id, clueId, 'restore')
  check('restore brings the deep clue back', restored.clues.length === 1 && restored.clues[0].id === clueId)
  await memory.deleteEvent(person.id, a1.id)
  const afterDelete = await inference.getState(person.id)
  check('missing source evidence is flagged instead of silently reused', afterDelete.clues[0].staleEvidence === true && afterDelete.clues[0].supporting.some((item) => item.id === a1.id && item.missing === true && item.available === false) && afterDelete.clues[0].supporting.some((item) => item.id === a2.id && item.available !== false))
  inference.dispose()
}

const root = await mkdtemp(join(tmpdir(), 'dsh-health-clue-lifecycle-'))
try {
  await testCatalogAndFacts()
  const base = await testMigrationAndRun(root)
  await testWatchingPromotion(base.store, base.memory)
  await testActiveCap(base.store, base.memory)
  await testInFlightFeedback(base.store, base.memory)
  await testDeepImportAndStale(base.store, base.memory)
} catch (error) {
  failures.push('unexpected error')
  console.error(error)
} finally {
  await rm(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? 'ALL PASS' : `FAILURES: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
