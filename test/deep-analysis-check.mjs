/**
 * Deep-analysis manager + API integration checks (fake Agent runtime, no LLM):
 *   - successful scripted run: independent side session, system prompt section,
 *     restrict({allow:[]}) + guard allowlist, full read tool set + submit,
 *     live active view, trace persistence, overlap/validation, disposal
 *   - reuse current done result, force re-run, focus/trigger, cross-member 404
 *   - invalid submit → corrected; permanent invalid → DEEP_VALIDATION_FAILED /
 *     step limit; no tool call → MODEL_NO_TOOL_CALL; no submit → DEEP_NO_RESULT
 *   - step limit, tool-call limit, timeout via injected timers, user cancel,
 *     global concurrency cap, plugin dispose, dangling running recovery
 *   - stale after memory edit / record add / record deletion
 *   - availability/config bounds, setup/create/followup failures
 *   - real HTTP createApiHandler envelope for the five deep actions, record/
 *     memory/person delete hooks, legacy handler without deepAnalysis
 *
 * Run: node test/deep-analysis-check.mjs
 */
import { createServer } from 'node:http'
import { readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { HealthDeepAnalysis, computeDeepSuggestion, resolveDeepConfig, DEEP_ANALYSIS_DEFAULTS, DEEP_PROMPT_SECTION, DEEP_MESSAGE_SOURCE } from '../host/deep-analysis.js'
import { buildDeepSnapshot } from '../host/deep-snapshot.js'
import { createApiHandler } from '../host/api.js'
import { SYSTEM_PROMPT } from '../host/deep-validate.js'
import {
  seedDeepFixture,
  createFakeAgents,
  createFakeClock,
  createInferenceStub,
  createAdvisorStub,
  buildValidSubmission,
  flush,
  waitFor,
} from './deep-fake-agents.mjs'

const failures = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ok  ${name}`)
  else {
    failures.push(name)
    console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`)
  }
}
const eq = (left, right) => JSON.stringify(left) === JSON.stringify(right)
const clone = (value) => JSON.parse(JSON.stringify(value))
const NOW = new Date('2026-12-26T12:00:00')
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/

/** Standard inference stub: one see-doctor hypothesis with missingInfo, so the
 *  suggestion recommends deep analysis (insufficient + unexplored notes/rawText). */
function makeInference(overrides = {}) {
  return createInferenceStub({
    hypotheses: [{
      id: 'h_quick1', label: '血脂相关方向', urgency: 'see-doctor', confidence: 'moderate',
      supporting: [{ id: overrides.recordOldId, quote: 'LDL-C 3.8 mmol/L' }], contradicting: [], missingInfo: ['家族史'],
    }],
    summary: '快速摘要：血脂偏高，建议进一步核对。',
    decisions: {
      'iron-deficiency-anemia': { key: 'iron-deficiency-anemia', value: 'ruled-out', titleSnapshot: '缺铁性贫血可能', conditionSnapshot: '缺铁性贫血', reason: '铁代谢检查正常' },
    },
    ...overrides,
  })
}

function makeManager(fixture, { behaviorFor, config = {}, clock, inference, advisor, agents, getAgents } = {}) {
  const inferenceStub = inference ?? createInferenceStub({ hypotheses: [], summary: '' })
  const advisorStub = advisor ?? createAdvisorStub()
  const agentsStub = agents ?? createFakeAgents(behaviorFor ?? (() => ({})))
  const manager = new HealthDeepAnalysis({
    store: fixture.store,
    memory: fixture.memory,
    inference: inferenceStub,
    advisor: advisorStub,
    // Pacing defaults to 0 in the scripted suite so fake agents run instantly;
    // dedicated cases below enable pacing/yield with fake timers or tiny waits.
    config: () => ({ deepAnalysis: { enabled: true, stepPacingMs: 0, ...config } }),
    getAgents: getAgents !== undefined ? getAgents : () => agentsStub,
    ...(clock !== undefined ? { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout } : {}),
  })
  return { manager, agents: agentsStub, inference: inferenceStub, advisor: advisorStub }
}

/** Snapshot + a valid submission payload for the current fixture evidence. */
async function preparePayload(fixture, inference, target = { kind: 'person' }, now = NOW) {
  const snapshot = await buildDeepSnapshot({ store: fixture.store, memory: fixture.memory, inference, personId: fixture.person.id, target, now })
  return { snapshot, payload: buildValidSubmission(snapshot) }
}

/** Wait until a run for the member settles, then return state(). */
async function waitSettled(manager, personId, label = 'run settle') {
  await waitFor(async () => {
    const state = await manager.state(personId)
    return state.active === null
  }, { label, timeoutMs: 5000 })
  return await manager.state(personId)
}

/** Poll the fake Agent record until a predicate holds. */
async function waitAgent(predicate, label = 'fake agent state') {
  return await waitFor(() => predicate(), { label, timeoutMs: 4000 })
}

/* ====================================================================== */
/* 1. Successful lifecycle, trace persistence, side-session setup          */
/* ====================================================================== */
async function testSuccessLifecycle() {
  console.log('manager: successful scripted run / live view / trace / side session')
  const fixture = await seedDeepFixture()
  try {
    const inference = makeInference({ recordOldId: fixture.recordOld.id })
    const { snapshot, payload } = await preparePayload(fixture, inference)
    let releaseGate1
    const gate1 = new Promise((resolve) => { releaseGate1 = resolve })
    let releaseGate2
    const gate2 = new Promise((resolve) => { releaseGate2 = resolve })
    const callPlan = [
      { name: 'deep_overview', args: {} },
      { name: 'deep_list_records', args: { limit: 10 } },
      { name: 'deep_get_record', args: { recordId: fixture.recordOld.id } },
      { name: 'deep_search_memory', args: { query: '胸闷' } },
      { name: 'deep_trends', args: { metrics: ['ldl_c', 'weight_kg'] } },
    ]
    const { manager, agents } = makeManager(fixture, {
      inference,
      behaviorFor: () => ({
        async step(stepNo) {
          if (stepNo === 1) { await gate1; return callPlan }
          if (stepNo === 2) { await gate2; return [{ name: 'submit_deep_analysis', args: payload }] }
          return []
        },
      }),
    })
    const healthBefore = await readFile(join(fixture.root, fixture.person.id, 'health.json'), 'utf8')
    try {
      const started = await manager.start(fixture.person.id)
      const id = started.analysis.id
      check('start returns quickly with running analysis and started=true', started.started === true && started.analysis.status === 'running' && /^d_[0-9a-z]{10}$/.test(id), JSON.stringify(started.analysis).slice(0, 200))
      check('running view carries contract fields', started.analysis.personId === fixture.person.id && eq(started.analysis.target, { kind: 'person' }) && started.analysis.focus === 'all' && eq(started.analysis.trigger, { kind: 'manual' }) && started.analysis.stale === false && started.analysis.result === null && started.analysis.error === null)
      check('running view carries route/session/evidence/budget/progress', eq(started.analysis.model, { provider: 'deepseek', model: 'deepseek-v4.1-flash' }) && started.analysis.sessionId === `deep_${id.slice(2)}` && started.analysis.promptVersion === 1 && started.analysis.evidence.hash === snapshot.hash && started.analysis.evidence.recordCount === 3 && started.analysis.evidence.eventCount === 3 && started.analysis.evidence.sources.length === 6 && eq(started.analysis.budget, { maxSteps: 30, maxToolCalls: 80, timeLimitMs: 1800000, maxOutputTokens: 24000 }) && started.analysis.progress.steps === 0 && started.analysis.progress.toolCalls === 0 && started.analysis.progress.maxSteps === 30 && started.analysis.progress.maxToolCalls === 80 && started.analysis.progress.timeLimitMs === 1800000 && started.analysis.progress.softWarnMs === 1500000, JSON.stringify(started.analysis.progress))
      check('trace starts with the snapshot entry', started.analysis.trace.length === 1 && started.analysis.trace[0].type === 'snapshot' && started.analysis.trace[0].summary === '记录 3 条 · 记忆 3 条' && DATE_TIME.test(started.analysis.trace[0].at))

      // Active view after step 1 pre-step (waiting on model/tool gate).
      await waitAgent(async () => (await manager.state(fixture.person.id)).active?.progress?.steps === 1, 'step 1 accepted')
      const activeState = await manager.state(fixture.person.id)
      check('state exposes active live view with step 1 trace', activeState.active !== null && activeState.active.id === id && activeState.active.status === 'running' && activeState.active.progress.steps === 1 && activeState.active.trace.length === 2 && activeState.active.trace[1].type === 'step' && activeState.active.trace[1].step === 1 && activeState.history.length === 1 && activeState.history[0].status === 'running')
      check('latest excludes the running analysis', activeState.latest === null)
      check('suggestion computed from fast hypotheses + unexplored material', activeState.suggestion.recommended === true && eq(activeState.suggestion.reasons.map((item) => item.code), ['insufficient']) && activeState.model !== null)
      const activeGet = await manager.get(fixture.person.id, id)
      check('get on active id returns live active view', activeGet.analysis.status === 'running' && activeGet.analysis.progress.steps === 1)
      const persistedDuringStep1 = await manager.deepStore.get(fixture.person.id, id, { activeIds: [id] })
      check('step 1 trace is persisted while the run is still active', persistedDuringStep1?.status === 'running' && persistedDuringStep1.trace.length === 2 && persistedDuringStep1.progress.steps === 1, JSON.stringify({ status: persistedDuringStep1?.status, trace: persistedDuringStep1?.trace?.length }))

      // Release step-1 tools, wait until step 2 begins (gate 2) so tools are traced.
      releaseGate1()
      await waitAgent(async () => {
        const state = await manager.state(fixture.person.id)
        const step2 = state.active?.trace?.find((entry) => entry.type === 'step' && entry.step === 2)
        return step2 !== undefined
      }, 'step 2 accepted')
      const midState = await manager.state(fixture.person.id)
      const step1 = midState.active.trace.find((entry) => entry.step === 1)
      check('step 1 trace records all five friendly-labelled read tools', step1.tools.length === 5 && eq(step1.tools.map((tool) => tool.label), ['读取基线概况', '列出历史记录', '查看体检记录 2026-11-01', '检索长期记忆：胸闷', '查看趋势：LDL-C / 体重']) && step1.tools.every((tool) => tool.status === 'ok' && typeof tool.durationMs === 'number' && typeof tool.resultSummary === 'string' && tool.durationMs >= 0), JSON.stringify(step1))
      check('step 1 duration/summary closed when step 2 begins', typeof step1.durationMs === 'number' && step1.summary === '调用 5 个工具')
      check('progress updates to 2 steps / 5 tool calls', midState.active.progress.steps === 2 && midState.active.progress.toolCalls === 5)
      const persistedBeforeSubmit = await manager.deepStore.get(fixture.person.id, id, { activeIds: [id] })
      check('completed step-1 tools are persisted before submit', persistedBeforeSubmit?.trace?.find((entry) => entry.step === 1)?.tools?.length === 5 && persistedBeforeSubmit.status === 'running')

      releaseGate2()
      const finalState = await waitSettled(manager, fixture.person.id)
      const latest = finalState.latest
      check('run finishes done and is the latest terminal result', latest?.id === id && latest.status === 'done' && finalState.active === null && finalState.history.length === 1 && finalState.history[0].id === id && finalState.history[0].status === 'done')
      check('done view: stale false, error null, risk/summary fields, validation + overlap', latest.stale === false && latest.staleReason === undefined && latest.error === null && latest.overallRiskLevel === 'medium' && latest.summary === payload.summary && latest.resultSummary === payload.summary && eq(latest.validation, { checked: true, citations: latest.result.citations.length, warnings: [] }) && eq(latest.overlap, { quickEvidenceIds: [fixture.recordOld.id], newEvidenceCount: 2, citedEvidenceCount: 3, quickCitedCount: 1 }), JSON.stringify({ overlap: latest.overlap, validation: latest.validation, error: latest.error }))
      check('done view: result matches validated draft (summary, advice, citations, adviceEvidence)', latest.result.summary === payload.summary && latest.result.overallRiskLevel === 'medium' && latest.result.hypotheses.length === 1 && /^dh_[0-9a-z]{8,32}$/.test(latest.result.hypotheses[0].id) && latest.result.hypotheses[0].model === 'deepseek/deepseek-v4.1-flash' && eq(latest.result.adviceEvidence, { 'risks.0': ['c1'], 'systems.0': ['c1'], 'trend.0': ['c3'] }) && latest.result.citations.length === 3, JSON.stringify(latest.result?.adviceEvidence))
      check('done view: progress + duration + finishedAt', latest.progress.steps === 2 && latest.progress.toolCalls === 5 && latest.progress.elapsedMs === latest.durationMs && typeof latest.durationMs === 'number' && DATE_TIME.test(latest.finishedAt) && DATE_TIME.test(latest.startedAt) && DATE_TIME.test(latest.createdAt))
      const finalStep1 = latest.trace.find((entry) => entry.type === 'step' && entry.step === 1)
      const finalStep2 = latest.trace.find((entry) => entry.type === 'step' && entry.step === 2)
      check('final trace: snapshot + step1 (5 read tools) + step2 (submit ok) only', latest.trace.length === 3 && finalStep1.tools.length === 5 && finalStep2.tools.length === 1 && finalStep2.tools[0].name === 'submit_deep_analysis' && finalStep2.tools[0].label === '提交分析结果' && finalStep2.tools[0].status === 'ok' && finalStep2.tools[0].resultSummary === '校验通过' && finalStep2.summary === '提交分析结果', JSON.stringify(latest.trace.map((entry) => [entry.type, entry.step, entry.tools?.length])))
      check('history summary shape: summary fields only, no heavy result/trace', eq(Object.keys(finalState.history[0]).sort(), ['createdAt', 'durationMs', 'error', 'finishedAt', 'focus', 'id', 'model', 'overallRiskLevel', 'personId', 'resultSummary', 'stale', 'startedAt', 'status', 'summary', 'target', 'trigger'].sort()) && finalState.history[0].stale === false && finalState.history[0].error === null, JSON.stringify(Object.keys(finalState.history[0])))

      // Side-session setup + tool isolation + system prompt registration.
      const record = agents.created[0]
      check('one independent side session was created', agents.created.length === 1 && record.sessionId === `deep_${id.slice(2)}` && eq(record.meta, { origin: 'side' }) && eq(record.agentOptions, { provider: 'deepseek', model: 'deepseek-v4.1-flash', maxTokens: 24000, reasoningEffort: 'low' }))
      check('inherited tools removed via restrict({allow:[]})', record.restrictions.length === 1 && eq(record.restrictions[0], { allow: [] }))
      check('exactly the six deep tools were registered', eq(record.registered.map((definition) => definition.name), ['deep_overview', 'deep_list_records', 'deep_get_record', 'deep_search_memory', 'deep_trends', 'submit_deep_analysis']))
      check('guard allowlist permits deep tools and denies everything else', record.guards.length === 1 && record.guards[0]({ name: 'deep_overview' }) === undefined && record.guards[0]({ name: 'submit_deep_analysis' }) === undefined && typeof record.guards[0]({ name: 'health_add_daily_record' }) === 'string' && record.guards[0]({ name: 'run_code' }).includes('run_code'))
      check('system prompt section registered exclusively with SYSTEM_PROMPT', record.sections.length === 1 && record.sections[0].name === DEEP_PROMPT_SECTION && record.sections[0].order === 0 && record.sections[0].interpolate === false && record.sections[0].complete === true && record.sections[0].text === SYSTEM_PROMPT && SYSTEM_PROMPT.includes('长寿管理') && SYSTEM_PROMPT.includes('不确诊'))
      const message = record.messages[0]
      check('followup receives a full UserMessage with source kind', record.messages.length === 1 && /^[0-9a-f-]{36}$/.test(message.id) && message.role === 'user' && eq(message.content?.[0]?.type, 'text') && eq(message.source, { kind: DEEP_MESSAGE_SOURCE }) && DEEP_MESSAGE_SOURCE === 'health-manager-deep')
      check('initial prompt carries scope, baseline and generous budget but no real name', message.content[0].text.includes('目标：基于成员当前全部健康记录与长期记忆') && message.content[0].text.includes('快速通道基线') && message.content[0].text.includes('最多 30 个模型步骤') && message.content[0].text.includes('不是必须用完的目标') && message.content[0].text.includes('后台低优先级任务') && message.content[0].text.includes('成员') && !message.content[0].text.includes('王小明') && !message.content[0].text.includes('submit_deep_analysis 的参数就是最终结构化结果'))
      check('submit stops the loop through pre-step rejection + hook cancel', eq(record.cancelCauses, [{ kind: 'hook', reason: 'deep-submitted' }]) && record.disposed === true && record.runnerError === null && manager.activeRuns.size === 0)
      check('model/hypotheses never touch health.json', await readFile(join(fixture.root, fixture.person.id, 'health.json'), 'utf8') === healthBefore)
      check('initial prompt carries the user decision list and forbids re-proposing dismissed directions', message.content[0].text.includes('iron-deficiency-anemia') && message.content[0].text.includes('ruled-out') && message.content[0].text.includes('缺铁性贫血'))
      check('validated deep hypotheses are imported into the shared clue pool once', inference.importCalls.length === 1 && inference.importCalls[0].personId === fixture.person.id && inference.importCalls[0].hypotheses.length === payload.hypotheses.length && inference.importCalls[0].options.source === 'deep' && inference.importCalls[0].options.analysisId === id && inference.importCalls[0].options.model === 'deepseek/deepseek-v4.1-flash', JSON.stringify(inference.importCalls.map((call) => call.options)))

      // Persisted record file: no real name, correct schema, no active map.
      const deepDir = join(fixture.root, fixture.person.id, 'deep-analysis')
      const files = (await readdir(deepDir)).sort()
      const recordText = await readFile(join(deepDir, `${id}.json`), 'utf8')
      const stored = JSON.parse(recordText)
      check('deep-analysis folder holds index.json + the record file', files.includes('index.json') && files.includes(`${id}.json`) && files.length === 2)
      check('persisted record has final state, trace, overlap and no real name/prompt', stored.status === 'done' && stored.result?.summary === payload.summary && stored.trace.length === 3 && eq(stored.overlap, latest.overlap) && !recordText.includes('王小明') && !recordText.includes('【安全红线】'))
      const index = JSON.parse(await readFile(join(deepDir, 'index.json'), 'utf8'))
      check('index.json holds one summary without stale/result/trace', index.analyses.length === 1 && index.analyses[0].id === id && index.analyses[0].result === undefined && index.analyses[0].trace === undefined && index.analyses[0].stale === undefined)

      // get / cancel / delete behavior on a terminal record.
      const fetched = await manager.get(fixture.person.id, id)
      check('get returns the full stored view equal to latest', eq(fetched.analysis, latest))
      check('get unknown id → 404', await manager.get(fixture.person.id, 'd_0000000000').then(() => false, (error) => error.statusCode === 404))
      check('get malformed id → 404', await manager.get(fixture.person.id, 'not-an-id').then(() => false, (error) => error.statusCode === 404))
      check('cancel on done record is idempotent and keeps done', (await manager.cancel(fixture.person.id, id)).analysis.status === 'done')
      const bob = await fixture.store.createPerson({ name: '测试乙', sex: 'female', birthDate: '1990-03-15' })
      check('cross-member get → 404', await manager.get(bob.id, id).then(() => false, (error) => error.statusCode === 404))
      check('cross-member cancel → 404', await manager.cancel(bob.id, id).then(() => false, (error) => error.statusCode === 404))
      check('cross-member delete → 404', await manager.delete(bob.id, id).then(() => false, (error) => error.statusCode === 404))
      check('delete done record → {deleted:true}, history empty', eq(await manager.delete(fixture.person.id, id), { deleted: true }) && (await manager.state(fixture.person.id)).history.length === 0)
      check('delete missing record → 404', await manager.delete(fixture.person.id, id).then(() => false, (error) => error.statusCode === 404))
    } finally {
      releaseGate1?.()
      releaseGate2?.()
      await manager.dispose()
    }
  } finally {
    await fixture.cleanup()
  }
}

/* ====================================================================== */
/* 2. Reuse / force / record target                                        */
/* ====================================================================== */
async function testReuseAndForce() {
  console.log('manager: reuse by evidence hash / force / target + focus + trigger')
  const fixture = await seedDeepFixture()
  try {
    const inference = makeInference({ recordOldId: fixture.recordOld.id })
    const { snapshot, payload } = await preparePayload(fixture, inference)
    const recordSnapshot = await buildDeepSnapshot({ store: fixture.store, memory: fixture.memory, inference, personId: fixture.person.id, target: { kind: 'record', recordId: fixture.recordNew.id }, now: NOW })
    const recordPayload = buildValidSubmission(recordSnapshot)
    let currentPayload = payload
    const { manager, agents } = makeManager(fixture, {
      inference,
      behaviorFor: () => ({
        step(stepNo) {
          if (stepNo === 1) return [{ name: 'submit_deep_analysis', args: currentPayload }]
          return []
        },
      }),
    })
    try {
      const first = await manager.start(fixture.person.id)
      check('first run starts and returns running', first.started === true && first.analysis.status === 'running')
      let state = await waitSettled(manager, fixture.person.id)
      const firstId = first.analysis.id
      check('first run finishes done', state.latest?.id === firstId && state.latest.status === 'done' && agents.created.length === 1)

      const reused = await manager.start(fixture.person.id)
      check('same evidence + target without force reuses done result', reused.started === false && reused.analysis.id === firstId && reused.analysis.status === 'done' && reused.analysis.stale === false && agents.created.length === 1)

      const reusedExplicit = await manager.start(fixture.person.id, { target: { kind: 'person' }, focus: 'hypotheses', reason: { kind: 'suggestion', reasons: [{ code: 'conflict', label: '存在相反证据' }] } })
      check('reuse ignores focus/reason differences (same target + snapshot)', reusedExplicit.started === false && reusedExplicit.analysis.id === firstId && agents.created.length === 1)

      currentPayload = payload
      const forced = await manager.start(fixture.person.id, { force: true, focus: 'advice', reason: { kind: 'suggestion', reasons: [{ code: 'conflict', label: '存在相反证据' }, { code: 'multiple_urgent', label: '2 条需尽快评估' }] } })
      check('force starts a new run with requested focus/trigger', forced.started === true && forced.analysis.id !== firstId && forced.analysis.focus === 'advice' && eq(forced.analysis.trigger, { kind: 'suggestion', reasons: [{ code: 'conflict', label: '存在相反证据' }, { code: 'multiple_urgent', label: '2 条需尽快评估' }] }))
      state = await waitSettled(manager, fixture.person.id)
      const secondId = forced.analysis.id
      check('forced run finishes done and becomes latest; old run kept in history', state.latest?.id === secondId && state.latest.status === 'done' && state.history.length === 2 && eq(state.history.map((item) => item.id), [secondId, firstId]) && agents.created.length === 2)
      check('forced run persisted focus/trigger', state.latest.focus === 'advice' && state.latest.trigger.kind === 'suggestion' && state.latest.trigger.reasons.length === 2)

      const autoReuse = await manager.start(fixture.person.id)
      check('auto-reuse picks the newest matching done result', autoReuse.started === false && autoReuse.analysis.id === secondId && agents.created.length === 2)

      currentPayload = recordPayload
      const recordStart = await manager.start(fixture.person.id, { target: { kind: 'record', recordId: fixture.recordNew.id }, focus: 'advice' })
      check('different target (record) is not reused from a person-target result', recordStart.started === true && recordStart.analysis.id !== secondId && eq(recordStart.analysis.target, { kind: 'record', recordId: fixture.recordNew.id }))
      state = await waitSettled(manager, fixture.person.id)
      const recordId = recordStart.analysis.id
      check('record-target run done, targetDate = target record date', state.latest?.id === recordId && state.latest.status === 'done' && state.latest.target.recordId === fixture.recordNew.id && state.latest.evidence.targetDate === '2026-12-20' && state.latest.focus === 'advice' && Date.parse(state.latest.finishedAt) >= Date.parse(state.latest.startedAt))
      check('record-target run saved only records ≤ target date and scrubbed prompt', state.latest.result !== null && state.latest.evidence.recordCount === 2 && agents.created.length === 3)
      const recordReuse = await manager.start(fixture.person.id, { target: { kind: 'record', recordId: fixture.recordNew.id }, focus: 'all' })
      check('record-target run is reused on the same target + hash', recordReuse.started === false && recordReuse.analysis.id === recordId && agents.created.length === 3)
      check('history includes all three runs newest first', eq(state.history.map((item) => item.id), [recordId, secondId, firstId]))

      const badTarget = await manager.start(fixture.person.id, { target: { kind: 'record', recordId: 'r_missing00001' } }).then(() => undefined, (error) => error)
      check('invalid record target → 400', badTarget?.statusCode === 400 && /目标记录不存在/.test(badTarget.message))
      const badFocus = await manager.start(fixture.person.id, { focus: 'everything' }).then(() => undefined, (error) => error)
      check('invalid focus → 400', badFocus?.statusCode === 400)
      const badKind = await manager.start(fixture.person.id, { target: { kind: 'group' } }).then(() => undefined, (error) => error)
      check('invalid target kind → 400', badKind?.statusCode === 400)
      const badReason = await manager.start(fixture.person.id, { reason: { kind: 'auto' } }).then(() => undefined, (error) => error)
      check('invalid reason kind → 400', badReason?.statusCode === 400)
      const missingPerson = await manager.start('p_0000000000').then(() => undefined, (error) => error)
      check('start for missing member → 404', missingPerson?.statusCode === 404)
    } finally {
      await manager.dispose()
    }
  } finally {
    await fixture.cleanup()
  }
}

/* ====================================================================== */
/* 3. Submission failure paths                                             */
/* ====================================================================== */
async function testSubmissionFailures() {
  console.log('manager: invalid submit / no submit / no tool call')
  const fixture = await seedDeepFixture()
  try {
    const inference = makeInference({ recordOldId: fixture.recordOld.id })
    const { snapshot, payload } = await preparePayload(fixture, inference)
    const invalidPayload = clone(payload)
    invalidPayload.hypotheses[0].supporting = [{ eventId: fixture.recordOld.id, quote: '编造的引文' }]

    // A) invalid then corrected.
    {
      const { manager, agents } = makeManager(fixture, {
        inference,
        behaviorFor: () => ({
          step(stepNo) {
            if (stepNo === 1) return [{ name: 'submit_deep_analysis', args: invalidPayload }]
            if (stepNo === 2) return [{ name: 'submit_deep_analysis', args: payload }]
            return []
          },
        }),
      })
      try {
        const started = await manager.start(fixture.person.id)
        const state = await waitSettled(manager, fixture.person.id)
        const step1 = state.latest.trace.find((entry) => entry.step === 1)
        const step2 = state.latest.trace.find((entry) => entry.step === 2)
        check('invalid submit then corrected submit → done', state.latest.status === 'done' && state.latest.id === started.analysis.id && state.latest.error === null && state.latest.result.summary === payload.summary)
        check('trace marks rejected submit error and corrected submit ok', step1.tools[0].status === 'error' && /^校验未通过/.test(step1.tools[0].resultSummary) && step1.summary === '提交未通过校验' && step2.tools[0].status === 'ok' && step2.tools[0].resultSummary === '校验通过')
        check('fake tool results: first invalid errors, second accepted', agents.created[0].results[0].result.ok === false && agents.created[0].results[0].result.errors.some((message) => message.includes('supporting[0].quote')) && agents.created[0].results[1].result.ok === true && agents.created[0].results[1].result.accepted === true)
        check('progress counts 2 steps and 0 read tool calls', state.latest.progress.steps === 2 && state.latest.progress.toolCalls === 0)
      } finally {
        await manager.dispose()
      }
    }

    // B) invalid submit then model gives plain text → DEEP_VALIDATION_FAILED.
    {
      const { manager } = makeManager(fixture, {
        inference,
        behaviorFor: () => ({
          step(stepNo) {
            if (stepNo === 1) return [{ name: 'submit_deep_analysis', args: invalidPayload }]
            return []
          },
        }),
      })
      try {
        // Clean previous records so latest is this run.
        for (const summary of (await manager.state(fixture.person.id)).history) await manager.delete(fixture.person.id, summary.id)
        await manager.start(fixture.person.id)
        const state = await waitSettled(manager, fixture.person.id)
        check('invalid submit then plain text → error DEEP_VALIDATION_FAILED', state.latest.status === 'error' && state.latest.error?.code === 'DEEP_VALIDATION_FAILED' && state.latest.result === null && /最近的问题/.test(state.latest.error.message) && state.latest.stale === false, JSON.stringify(state.latest?.error))
        check('validation failure keeps trace of the rejected submit', state.latest.trace.find((entry) => entry.step === 1)?.tools?.[0]?.status === 'error')
      } finally {
        await manager.dispose()
      }
    }

    // C) invalid submit on every step until the step budget stops the run.
    {
      const { manager, agents } = makeManager(fixture, {
        inference,
        config: { maxSteps: 2 },
        behaviorFor: () => ({
          step() { return [{ name: 'submit_deep_analysis', args: invalidPayload }] },
        }),
      })
      try {
        for (const summary of (await manager.state(fixture.person.id)).history) await manager.delete(fixture.person.id, summary.id)
        await manager.start(fixture.person.id)
        const state = await waitSettled(manager, fixture.person.id)
        check('repeated invalid submit hits step limit → DEEP_STEP_LIMIT, no result', state.latest.status === 'error' && state.latest.error?.code === 'DEEP_STEP_LIMIT' && state.latest.result === null && state.latest.trace.filter((entry) => entry.type === 'step').length === 2 && agents.created[0].results.length === 2 && eq(agents.created[0].cancelCauses, [{ kind: 'hook', reason: 'deep-step-limit' }]), JSON.stringify(state.latest?.error))
      } finally {
        await manager.dispose()
      }
    }

    // D) model answers without calling any tool.
    {
      const { manager, agents } = makeManager(fixture, { inference, behaviorFor: () => ({ step: () => [] }) })
      try {
        for (const summary of (await manager.state(fixture.person.id)).history) await manager.delete(fixture.person.id, summary.id)
        await manager.start(fixture.person.id)
        const state = await waitSettled(manager, fixture.person.id)
        check('no tool call → MODEL_NO_TOOL_CALL with model hint', state.latest.status === 'error' && state.latest.error?.code === 'MODEL_NO_TOOL_CALL' && state.latest.error.message.includes('不支持工具调用') && state.latest.result === null && state.latest.progress.toolCalls === 0 && state.latest.progress.steps === 1 && state.latest.trace.length === 2 && state.latest.trace[1].summary === '模型响应' && agents.created[0].disposed === true, JSON.stringify(state.latest?.error))
      } finally {
        await manager.dispose()
      }
    }

    // E) read tools used but never submitted.
    {
      const { manager, agents } = makeManager(fixture, {
        inference,
        behaviorFor: () => ({
          step(stepNo) {
            if (stepNo === 1) return [{ name: 'deep_overview', args: {} }]
            return []
          },
        }),
      })
      try {
        for (const summary of (await manager.state(fixture.person.id)).history) await manager.delete(fixture.person.id, summary.id)
        await manager.start(fixture.person.id)
        const state = await waitSettled(manager, fixture.person.id)
        check('reads without submit → DEEP_NO_RESULT', state.latest.status === 'error' && state.latest.error?.code === 'DEEP_NO_RESULT' && state.latest.result === null && state.latest.progress.toolCalls === 1 && agents.created[0].disposed === true, JSON.stringify(state.latest?.error))
      } finally {
        await manager.dispose()
      }
    }
  } finally {
    await fixture.cleanup()
  }
}

/* ====================================================================== */
/* 4. Budgets: step limit, tool-call limit, timeout, user cancel, dispose  */
/* ====================================================================== */
async function testBudgetFlows() {
  console.log('manager: step limit / tool-call limit / timeout / user cancel / dispose')

  // Step limit with maxSteps = 3.
  {
    const fixture = await seedDeepFixture()
    try {
      const inference = makeInference({ recordOldId: fixture.recordOld.id })
      const { manager, agents } = makeManager(fixture, {
        inference,
        config: { maxSteps: 3, maxToolCalls: 10 },
        behaviorFor: () => ({ step: () => [{ name: 'deep_overview', args: {} }] }),
      })
      try {
        await manager.start(fixture.person.id)
        const state = await waitSettled(manager, fixture.person.id)
        check('step limit: 4th step rejected, error DEEP_STEP_LIMIT, no result', state.latest.status === 'error' && state.latest.error?.code === 'DEEP_STEP_LIMIT' && state.latest.error.message.includes('3 步') && state.latest.result === null && state.latest.progress.steps === 3 && state.latest.trace.filter((entry) => entry.type === 'step').length === 3, JSON.stringify(state.latest?.error))
        check('step limit: only 3 read calls executed, hook cancel recorded, handle disposed', agents.created[0].results.length === 3 && eq(agents.created[0].cancelCauses, [{ kind: 'hook', reason: 'deep-step-limit' }]) && agents.created[0].disposed === true && manager.activeRuns.size === 0)
        check('step limit: budget reflects configured maxSteps', state.latest.budget.maxSteps === 3 && state.latest.progress.maxSteps === 3)
      } finally {
        await manager.dispose()
      }
    } finally {
      await fixture.cleanup()
    }
  }

  // Tool-call limit inside one step, then submit still works.
  {
    const fixture = await seedDeepFixture()
    try {
      const inference = makeInference({ recordOldId: fixture.recordOld.id })
      const { payload } = await preparePayload(fixture, inference)
      const { manager, agents } = makeManager(fixture, {
        inference,
        config: { maxToolCalls: 2, maxSteps: 4 },
        behaviorFor: () => ({
          step(stepNo) {
            if (stepNo === 1) return [{ name: 'deep_overview', args: {} }, { name: 'deep_list_records', args: {} }, { name: 'deep_search_memory', args: {} }, { name: 'deep_trends', args: { metrics: ['ldl_c'] } }]
            if (stepNo === 2) return [{ name: 'submit_deep_analysis', args: payload }]
            return []
          },
        }),
      })
      try {
        await manager.start(fixture.person.id)
        const state = await waitSettled(manager, fixture.person.id)
        const results = agents.created[0].results
        check('tool-call limit: 11th-style excess reads are blocked, run still completes via submit', state.latest.status === 'done' && state.latest.result !== null && results.length === 5)
        check('tool-call limit: first two reads ok, later reads return TOOL_CALL_LIMIT guiding submit', results[0].result.ok === true && results[1].result.ok === true && results[2].result.ok === false && results[2].result.code === 'TOOL_CALL_LIMIT' && results[2].result.error.includes('submit_deep_analysis') && results[3].result.code === 'TOOL_CALL_LIMIT' && results[4].result.ok === true && results[4].result.accepted === true, JSON.stringify(results.map((item) => [item.name, item.result?.ok, item.result?.code])))
        check('tool-call limit: progress toolCalls stays at the configured budget', state.latest.progress.toolCalls === 2 && state.latest.progress.steps === 2)
        check('tool-call limit: trace only records executed reads + submit', state.latest.trace.find((entry) => entry.step === 1).tools.length === 2 && state.latest.trace.find((entry) => entry.step === 2).tools[0].status === 'ok')
      } finally {
        await manager.dispose()
      }
    } finally {
      await fixture.cleanup()
    }
  }

  // Timeout via injected fake timers.
  {
    const fixture = await seedDeepFixture()
    try {
      const inference = makeInference({ recordOldId: fixture.recordOld.id })
      const clock = createFakeClock(NOW.getTime())
      const { manager, agents } = makeManager(fixture, {
        inference,
        clock,
        config: { timeLimitMs: 30000, softWarnMs: 20000 },
        behaviorFor: () => ({
          step(stepNo) {
            if (stepNo === 1) return [{ name: 'deep_overview', args: {} }]
            if (stepNo === 2) return 'hang'
            return []
          },
        }),
      })
      try {
        const started = await manager.start(fixture.person.id)
        await waitAgent(() => agents.created[0]?.results?.length === 1 && manager.activeRuns.get(fixture.person.id)?.state?.steps === 2, 'run hanging at step 2')
        const before = await manager.state(fixture.person.id)
        check('timeout: active view reports elapsed from injected clock and step 2', before.active?.progress.steps === 2 && before.active.progress.elapsedMs === 0 && before.active.progress.timeLimitMs === 30000 && before.active.progress.softWarnMs === 20000)
        await clock.advance(30000)
        const state = await waitSettled(manager, fixture.person.id)
        check('timeout: 30s timer cancels with hook deep-time-limit → error DEEP_TIMEOUT', state.latest.id === started.analysis.id && state.latest.status === 'error' && state.latest.error?.code === 'DEEP_TIMEOUT' && state.latest.error.message.includes('30 秒') && state.latest.result === null && state.latest.stale === false, JSON.stringify(state.latest?.error))
        check('timeout: elapsed/duration reflect the 30s virtual clock and trace is kept', state.latest.durationMs === 30000 && state.latest.progress.elapsedMs === 30000 && state.latest.trace.filter((entry) => entry.type === 'step').length === 2)
        check('timeout: cancel cause + handle disposed + timers cleared + active map empty', eq(agents.created[0].cancelCauses, [{ kind: 'hook', reason: 'deep-time-limit' }]) && agents.created[0].disposed === true && clock.pending() === 0 && manager.activeRuns.size === 0, JSON.stringify({ causes: agents.created[0].cancelCauses, pending: clock.pending() }))
        check('timeout: history entry carries error code', state.history[0].status === 'error' && state.history[0].error?.code === 'DEEP_TIMEOUT')
      } finally {
        await manager.dispose()
      }
    } finally {
      await fixture.cleanup()
    }
  }

  // User cancel.
  {
    const fixture = await seedDeepFixture()
    try {
      const inference = makeInference({ recordOldId: fixture.recordOld.id })
      const clock = createFakeClock(NOW.getTime())
      const { manager, agents } = makeManager(fixture, {
        inference,
        clock,
        behaviorFor: () => ({
          step(stepNo) {
            if (stepNo === 1) return [{ name: 'deep_overview', args: {} }]
            if (stepNo === 2) return 'hang'
            return []
          },
        }),
      })
      try {
        const started = await manager.start(fixture.person.id)
        const id = started.analysis.id
        await waitAgent(() => agents.created[0]?.results?.length === 1 && manager.activeRuns.get(fixture.person.id)?.state?.steps === 2, 'cancel target hanging')
        const cancelled = await manager.cancel(fixture.person.id, id)
        check('cancel: active run becomes cancelled with no result and no error', cancelled.analysis.id === id && cancelled.analysis.status === 'cancelled' && cancelled.analysis.result === null && cancelled.analysis.error === null && clock.pending() === 0, JSON.stringify(cancelled.analysis.error))
        check('cancel: agent receives {kind:"user"}, handle disposed, active map cleared', eq(agents.created[0].cancelCauses, [{ kind: 'user' }]) && agents.created[0].disposed === true && manager.activeRuns.size === 0)
        check('cancel: trace/duration preserved for the cancelled display', cancelled.analysis.trace.filter((entry) => entry.type === 'step').length === 2 && typeof cancelled.analysis.durationMs === 'number')
        const state = await manager.state(fixture.person.id)
        check('cancel: latest is the cancelled record; active null; history summary has error null', state.active === null && state.latest?.id === id && state.latest.status === 'cancelled' && state.history[0].status === 'cancelled' && state.history[0].error === null && state.history[0].stale === false)
        const again = await manager.cancel(fixture.person.id, id)
        check('cancel is idempotent', again.analysis.status === 'cancelled' && again.analysis.id === id && agents.created[0].cancelCauses.length === 1)
        const deletedCancelled = await manager.delete(fixture.person.id, id)
        check('cancelled record can be deleted', eq(deletedCancelled, { deleted: true }) && (await manager.state(fixture.person.id)).history.length === 0)
        const unknown = await manager.cancel(fixture.person.id, 'd_0000000000').then(() => undefined, (error) => error)
        check('cancel unknown analysis → 404', unknown?.statusCode === 404)
      } finally {
        await manager.dispose()
      }
    } finally {
      await fixture.cleanup()
    }
  }

  // Cancel before the run reaches pre-step / while agent creation is pending.
  {
    const fixture = await seedDeepFixture()
    try {
      const inference = makeInference({ recordOldId: fixture.recordOld.id })
      let releaseCreate
      const createGate = new Promise((resolve) => { releaseCreate = resolve })
      const realAgents = createFakeAgents(() => ({ step: () => [] }))
      const agents = {
        created: realAgents.created,
        async create(options) {
          await createGate
          return await realAgents.create(options)
        },
      }
      const { manager } = makeManager(fixture, { inference, agents })
      try {
        const started = await manager.start(fixture.person.id)
        const pendingRun = manager.activeRuns.get(fixture.person.id)
        const pendingCancel = manager.cancel(fixture.person.id, started.analysis.id)
        // Let cancel() reach the active-run branch and mark the run cancelled
        // while agents.create is still pending, then release creation.
        await waitFor(() => pendingRun?.userCancelled === true, { label: 'cancel flag set while create pending', timeoutMs: 2000 })
        releaseCreate()
        const result = await pendingCancel
        check('cancel while agents.create is pending settles cancelled without calling followup', result.analysis.status === 'cancelled' && result.analysis.result === null && realAgents.created[0]?.messages?.length === 0 && manager.activeRuns.size === 0, JSON.stringify({ status: result.analysis.status, messages: realAgents.created[0]?.messages?.length }))
      } finally {
        releaseCreate?.()
        await manager.dispose()
      }
    } finally {
      await fixture.cleanup()
    }
  }

  // Plugin dispose cancels all active runs and clears timers.
  {
    const fixture = await seedDeepFixture()
    try {
      const { record: bobRecord } = await fixture.store.addRecord(fixture.person.id, { kind: 'daily', date: '2026-12-20', indicators: [{ name: '体重', value: 78, unit: 'kg' }] })
      void bobRecord
      const bob = await fixture.store.createPerson({ name: '测试乙', sex: 'female', birthDate: '1990-03-15' })
      const inference = makeInference({ recordOldId: fixture.recordOld.id })
      const clock = createFakeClock(NOW.getTime())
      const { manager, agents } = makeManager(fixture, {
        inference,
        clock,
        behaviorFor: () => ({ step: () => 'hang' }),
      })
      const a = await manager.start(fixture.person.id)
      const b = await manager.start(bob.id)
      await waitAgent(() => manager.activeRuns.size === 2 && manager.activeRuns.get(fixture.person.id)?.state?.steps === 1 && manager.activeRuns.get(bob.id)?.state?.steps === 1, 'two runs active')
      check('two members run concurrently; two timers pending', a.started === true && b.started === true && clock.pending() === 2)
      await manager.dispose()
      const stateA = await manager.state(fixture.person.id)
      const stateB = await manager.state(bob.id)
      check('dispose: both active runs end in error DEEP_UNLOADED with no result', stateA.latest?.status === 'error' && stateA.latest.error?.code === 'DEEP_UNLOADED' && stateB.latest?.status === 'error' && stateB.latest.error?.code === 'DEEP_UNLOADED' && manager.activeRuns.size === 0, JSON.stringify({ a: stateA.latest?.error, b: stateB.latest?.error }))
      check('dispose: hook cancel reason deep-unload, handles disposed, timers cleared', agents.created.length === 2 && agents.created.every((record) => record.disposed === true && eq(record.cancelCauses, [{ kind: 'hook', reason: 'deep-unload' }])) && clock.pending() === 0)
      check('dispose: state is unavailable afterwards with a reason and suggestion still computed', stateA.available === false && /卸载|停止/.test(stateA.unavailableReason) && stateA.suggestion.recommended === true)
      const afterDispose = await manager.start(fixture.person.id).then(() => undefined, (error) => error)
      check('dispose: start is rejected with 503', afterDispose?.statusCode === 503)
    } finally {
      await fixture.cleanup()
    }
  }
}

/* ====================================================================== */
/* 5. Dangling persisted running records (process restart)                 */
/* ====================================================================== */
async function testDanglingRecovery() {
  console.log('manager: dangling persisted running records → DEEP_INTERRUPTED')
  const fixture = await seedDeepFixture()
  try {
    const inference = makeInference({ recordOldId: fixture.recordOld.id })
    const deep = new DeepAnalysisStoreForTest(fixture.root)
    const makeRunning = (id, createdAt) => ({
      id, personId: fixture.person.id, status: 'running', target: { kind: 'person' }, focus: 'all', trigger: { kind: 'manual' },
      createdAt, startedAt: createdAt, model: { provider: 'deepseek', model: 'x' }, sessionId: `deep_${id.slice(2)}`, promptVersion: 1,
      evidence: { hash: 'stale-hash', snapshotAt: createdAt, recordCount: 1, eventCount: 0, sources: [] },
      budget: { maxSteps: 6, maxToolCalls: 10, timeLimitMs: 120000, maxOutputTokens: 8000 },
      progress: { steps: 0, toolCalls: 0, elapsedMs: 0, maxSteps: 6, maxToolCalls: 10, timeLimitMs: 120000, softWarnMs: 90000 },
      trace: [{ type: 'snapshot', at: createdAt, durationMs: 1, summary: '记录 1 条 · 记忆 0 条' }], result: null, error: null,
    })
    await deep.create(fixture.person.id, makeRunning('d_dangling01', '2026-12-26T09:00:00'))
    await deep.create(fixture.person.id, makeRunning('d_dangling02', '2026-12-26T09:05:00'))
    const { manager, agents } = makeManager(fixture, { inference, behaviorFor: () => ({ step: () => [] }) })
    try {
      check('new manager has no active run for dangling records', manager.activeRuns.size === 0)
      const state = await manager.state(fixture.person.id)
      check('state turns both dangling running records into error/DEEP_INTERRUPTED', state.active === null && state.history.length === 2 && state.history.every((item) => item.status === 'error' && item.error?.code === 'DEEP_INTERRUPTED') && state.latest?.id === 'd_dangling02' && state.latest.status === 'error' && state.latest.stale === false, JSON.stringify(state.history))
      check('recovered view has no result, finishedAt and elapsedMs', state.latest.result === null && DATE_TIME.test(state.latest.finishedAt) && typeof state.latest.durationMs === 'number' && state.latest.progress.elapsedMs === state.latest.durationMs)
      const stored = await deep.get(fixture.person.id, 'd_dangling01')
      check('recovery is persisted to disk, not only in the view', stored.status === 'error' && stored.error?.code === 'DEEP_INTERRUPTED')
      await deep.create(fixture.person.id, makeRunning('d_dangling03', '2026-12-26T09:10:00'))
      const fetched = await manager.get(fixture.person.id, 'd_dangling03')
      check('get on a dangling record also recovers it to DEEP_INTERRUPTED', fetched.analysis.status === 'error' && fetched.analysis.error?.code === 'DEEP_INTERRUPTED')
      check('no agents were created just by reading state/get', agents.created.length === 0)
    } finally {
      await manager.dispose()
    }
  } finally {
    await fixture.cleanup()
  }
}

// Import lazily to keep the helper list tidy in this file.
import { DeepAnalysisStore } from '../host/deep-store.js'
function DeepAnalysisStoreForTest(root) { return new DeepAnalysisStore(root) }

/* ====================================================================== */
/* 6. Stale detection                                                      */
/* ====================================================================== */
async function testStaleFlows() {
  console.log('manager: stale after memory edit / record add / target record delete')
  const fixture = await seedDeepFixture()
  try {
    const inference = makeInference({ recordOldId: fixture.recordOld.id })
    const { payload } = await preparePayload(fixture, inference)
    let currentPayload = payload
    const { manager, agents } = makeManager(fixture, {
      inference,
      behaviorFor: () => ({
        step(stepNo) {
          if (stepNo === 1) return [{ name: 'submit_deep_analysis', args: currentPayload }]
          return []
        },
      }),
    })
    try {
      await manager.start(fixture.person.id)
      let state = await waitSettled(manager, fixture.person.id)
      const firstId = state.latest.id
      check('fresh done result is not stale', state.latest.status === 'done' && state.latest.stale === false && state.latest.staleReason === undefined)

      await fixture.memory.updateEvent(fixture.person.id, fixture.eventOne.id, { text: '成员 昨晚夜间胸闷加重，持续约 20 分钟。' })
      state = await manager.state(fixture.person.id)
      check('editing a memory event marks latest/history stale with evidence_changed', state.latest.id === firstId && state.latest.stale === true && state.latest.staleReason === 'evidence_changed' && state.history[0].stale === true && state.history[0].staleReason === 'evidence_changed')
      check('get reflects live staleness without rewriting the saved result', (await manager.get(fixture.person.id, firstId)).analysis.stale === true && (await manager.deepStore.get(fixture.person.id, firstId, { activeIds: [] })).result !== null)

      // Start without force: hash changed → new run, old stays stale in history.
      currentPayload = buildValidSubmission(await buildDeepSnapshot({ store: fixture.store, memory: fixture.memory, inference, personId: fixture.person.id, target: { kind: 'person' }, now: new Date() }))
      const secondStart = await manager.start(fixture.person.id)
      check('changed evidence prevents reuse and starts a new run', secondStart.started === true && secondStart.analysis.id !== firstId)
      state = await waitSettled(manager, fixture.person.id)
      const secondId = state.latest.id
      check('new run done and fresh; old result still stale in history', state.latest.status === 'done' && state.latest.stale === false && state.history.length === 2 && state.history[0].id === secondId && state.history[0].stale === false && state.history[1].id === firstId && state.history[1].stale === true && state.history[1].staleReason === 'evidence_changed', JSON.stringify(state.history))

      // Adding a record makes the latest result stale; deleting it restores freshness.
      const { record: extra } = await fixture.store.addRecord(fixture.person.id, { kind: 'daily', date: '2026-12-23', indicators: [{ name: '体重', value: 78.1, unit: 'kg' }] })
      state = await manager.state(fixture.person.id)
      check('adding a record marks the done result stale', state.latest.id === secondId && state.latest.stale === true && state.latest.staleReason === 'evidence_changed')
      const candidate = await manager.start(fixture.person.id).catch((error) => error)
      // That call above would start a new run; avoid leaving it dangling, cancel it and clean up.
      if (candidate?.analysis?.id !== undefined) {
        if (candidate.started === true) {
          await manager.cancel(fixture.person.id, candidate.analysis.id)
          await manager.delete(fixture.person.id, candidate.analysis.id)
        }
      }
      check('adding a record makes a plain start launch a new run instead of reusing', candidate?.started === true, JSON.stringify({ started: candidate?.started, error: candidate?.message }))
      await fixture.store.deleteRecord(fixture.person.id, extra.id)
      state = await manager.state(fixture.person.id)
      check('deleting the added record restores the evidence hash and clears stale', state.latest.id === secondId && state.latest.stale === false && state.latest.staleReason === undefined, JSON.stringify({ id: state.latest?.id, stale: state.latest?.stale, staleReason: state.latest?.staleReason }))

      // Record-target deletion → record_deleted.
      const recordSnapshot = await buildDeepSnapshot({ store: fixture.store, memory: fixture.memory, inference, personId: fixture.person.id, target: { kind: 'record', recordId: fixture.recordDaily.id }, now: new Date() })
      currentPayload = buildValidSubmission(recordSnapshot)
      const recordStart = await manager.start(fixture.person.id, { target: { kind: 'record', recordId: fixture.recordDaily.id } })
      state = await waitSettled(manager, fixture.person.id)
      const recordAnalysisId = recordStart.analysis.id
      check('record-target result is fresh until its target record is deleted', state.latest.id === recordAnalysisId && state.latest.status === 'done' && state.latest.stale === false && state.latest.evidence.targetDate === '2026-12-21')
      await fixture.store.deleteRecord(fixture.person.id, fixture.recordDaily.id)
      state = await manager.state(fixture.person.id)
      check('deleting the target record marks stale with record_deleted', state.latest.id === recordAnalysisId && state.latest.stale === true && state.latest.staleReason === 'record_deleted', JSON.stringify({ stale: state.latest?.stale, reason: state.latest?.staleReason }))
      check('history entry also reports record_deleted', state.history[0].id === recordAnalysisId && state.history[0].stale === true && state.history[0].staleReason === 'record_deleted')
      check('get on record-target analysis reports record_deleted', (await manager.get(fixture.person.id, recordAnalysisId)).analysis.stale === true && (await manager.get(fixture.person.id, recordAnalysisId)).analysis.staleReason === 'record_deleted')
    } finally {
      await manager.dispose()
    }
  } finally {
    await fixture.cleanup()
  }
}

/* ====================================================================== */
/* 7. Config, availability, concurrency, setup failures                    */
/* ====================================================================== */
async function testConfigAndAvailability() {
  console.log('manager: config bounds / availability / concurrency / setup failures')
  const defaults = resolveDeepConfig({})
  check('default config matches plan values', eq(defaults, { enabled: true, provider: '', model: '', maxSteps: 30, maxToolCalls: 80, timeLimitMs: 1800000, softWarnMs: 1500000, toolTimeoutMs: 15000, maxToolOutputChars: 8000, maxToolOutputCharsTotal: 160000, maxOutputTokens: 24000, reasoningEffort: 'low', stepPacingMs: 1200, cooperateWithForeground: true, foregroundYieldMaxMs: 30000, foregroundQuietMs: 1500, maxRetained: 10, maxConcurrentRuns: 2 }), JSON.stringify(defaults))
  const bad = resolveDeepConfig({ deepAnalysis: { enabled: false, maxSteps: 1, maxToolCalls: 999, timeLimitMs: 1000, softWarnMs: 99999999, toolTimeoutMs: 1, maxToolOutputChars: 1, maxToolOutputCharsTotal: 1, maxOutputTokens: 1, reasoningEffort: 'bad value!', stepPacingMs: -5, foregroundYieldMaxMs: -1, foregroundQuietMs: -1, maxRetained: 0, maxConcurrentRuns: 99, provider: '  p  ', model: '  m  ' } })
  check('invalid config values fall back to defaults; strings trimmed', bad.enabled === false && bad.provider === 'p' && bad.model === 'm' && bad.maxSteps === 30 && bad.maxToolCalls === 80 && bad.timeLimitMs === 1800000 && bad.softWarnMs === 1500000 && bad.toolTimeoutMs === 15000 && bad.maxToolOutputChars === 8000 && bad.maxToolOutputCharsTotal === 160000 && bad.maxOutputTokens === 24000 && bad.reasoningEffort === 'low' && bad.stepPacingMs === 1200 && bad.cooperateWithForeground === true && bad.foregroundYieldMaxMs === 30000 && bad.foregroundQuietMs === 1500 && bad.maxRetained === 10 && bad.maxConcurrentRuns === 2, JSON.stringify(bad))
  const custom = resolveDeepConfig({ deepAnalysis: { maxSteps: 8, maxToolCalls: 12, timeLimitMs: 60000, softWarnMs: 45000, toolTimeoutMs: 5000, maxToolOutputChars: 3000, maxToolOutputCharsTotal: 8000, maxOutputTokens: 4000, reasoningEffort: ' high ', stepPacingMs: 2500, cooperateWithForeground: false, foregroundYieldMaxMs: 10000, foregroundQuietMs: 800, maxRetained: 5, maxConcurrentRuns: 3 } })
  check('valid custom config values are honored', custom.maxSteps === 8 && custom.maxToolCalls === 12 && custom.timeLimitMs === 60000 && custom.softWarnMs === 45000 && custom.toolTimeoutMs === 5000 && custom.maxToolOutputChars === 3000 && custom.maxToolOutputCharsTotal === 8000 && custom.maxOutputTokens === 4000 && custom.reasoningEffort === 'high' && custom.stepPacingMs === 2500 && custom.cooperateWithForeground === false && custom.foregroundYieldMaxMs === 10000 && custom.foregroundQuietMs === 800 && custom.maxRetained === 5 && custom.maxConcurrentRuns === 3, JSON.stringify(custom))
  const maxed = resolveDeepConfig({ deepAnalysis: { maxSteps: 60, maxToolCalls: 200, timeLimitMs: 3600000, softWarnMs: 3000000, maxToolOutputChars: 12000, maxToolOutputCharsTotal: 500000, stepPacingMs: 10000, foregroundYieldMaxMs: 300000, foregroundQuietMs: 30000 } })
  check('generous limit boundaries are accepted', maxed.maxSteps === 60 && maxed.maxToolCalls === 200 && maxed.timeLimitMs === 3600000 && maxed.softWarnMs === 3000000 && maxed.maxToolOutputChars === 12000 && maxed.maxToolOutputCharsTotal === 500000 && maxed.stepPacingMs === 10000 && maxed.foregroundYieldMaxMs === 300000 && maxed.foregroundQuietMs === 30000, JSON.stringify(maxed))
  const over = resolveDeepConfig({ deepAnalysis: { maxSteps: 61, maxToolCalls: 201, timeLimitMs: 3600001, maxToolOutputCharsTotal: 500001, stepPacingMs: 10001, foregroundYieldMaxMs: 300001, foregroundQuietMs: 30001 } })
  check('over-limit values fall back to defaults', over.maxSteps === 30 && over.maxToolCalls === 80 && over.timeLimitMs === 1800000 && over.maxToolOutputCharsTotal === 160000 && over.stepPacingMs === 1200 && over.foregroundYieldMaxMs === 30000 && over.foregroundQuietMs === 1500, JSON.stringify(over))
  const adapterDefault = resolveDeepConfig({ deepAnalysis: { reasoningEffort: '' } })
  check('empty reasoningEffort follows the adapter default; large output budgets are accepted', adapterDefault.reasoningEffort === '' && resolveDeepConfig({ deepAnalysis: { maxOutputTokens: 64000 } }).maxOutputTokens === 64000 && resolveDeepConfig({ deepAnalysis: { maxOutputTokens: 64001 } }).maxOutputTokens === 24000, JSON.stringify(adapterDefault))
  const clamped = resolveDeepConfig({ deepAnalysis: { timeLimitMs: 30000, softWarnMs: 90000, maxToolOutputChars: 10000, maxToolOutputCharsTotal: 4000 } })
  check('soft warn clamps to time limit; total output budget never below single-call budget', clamped.softWarnMs === 30000 && clamped.maxToolOutputCharsTotal === 10000, JSON.stringify({ softWarnMs: clamped.softWarnMs, total: clamped.maxToolOutputCharsTotal }))

  const fixture = await seedDeepFixture()
  try {
    const inference = makeInference({ recordOldId: fixture.recordOld.id })

    // Disabled feature: state must not throw; suggestion still computed; start rejected.
    {
      const { manager, agents } = makeManager(fixture, { inference, config: { enabled: false } })
      try {
        const state = await manager.state(fixture.person.id)
        check('disabled: state returns available=false with reason, no active/latest/history', state.available === false && /关闭/.test(state.unavailableReason) && state.active === null && state.latest === null && eq(state.history, []))
        check('disabled: suggestion is still computed', state.suggestion.recommended === true && eq(state.suggestion.reasons.map((item) => item.code), ['insufficient']))
        check('disabled: model route is still exposed for the confirm UI', eq(state.model, { provider: 'deepseek', model: 'deepseek-v4.1-flash' }))
        const error = await manager.start(fixture.person.id).then(() => undefined, (caught) => caught)
        check('disabled: start throws 503 with friendly reason and creates no agent', error?.statusCode === 503 && error.message.includes('深度分析暂不可用') && agents.created.length === 0)
      } finally {
        await manager.dispose()
      }
    }

    // Missing agents service.
    {
      const { manager } = makeManager(fixture, { inference, getAgents: () => undefined })
      try {
        const state = await manager.state(fixture.person.id)
        check('no agents service: state available=false with Agent reason, suggestion still computed', state.available === false && /Agent 服务/.test(state.unavailableReason) && state.suggestion.recommended === true && state.model !== null)
        const error = await manager.start(fixture.person.id).then(() => undefined, (caught) => caught)
        check('no agents service: start throws 503', error?.statusCode === 503 && error.message.includes('Agent 服务'))
      } finally {
        await manager.dispose()
      }
    }

    // No resolvable model.
    {
      const failingAdvisor = { async resolveModel() { throw new Error('没有可用的默认模型，请在模型设置中选择一个模型') } }
      const { manager, agents } = makeManager(fixture, { inference, advisor: failingAdvisor })
      try {
        const state = await manager.state(fixture.person.id)
        check('model unavailable: state available=false, reason carries model message, model=null, suggestion kept', state.available === false && /没有可用的默认模型/.test(state.unavailableReason) && state.model === null && state.suggestion.recommended === true, JSON.stringify({ reason: state.unavailableReason, model: state.model }))
        const error = await manager.start(fixture.person.id).then(() => undefined, (caught) => caught)
        check('model unavailable: start throws 503 and no agent is created', error?.statusCode === 503 && agents.created.length === 0)
      } finally {
        await manager.dispose()
      }
    }

    // Configured provider/model bypasses advisor.resolveModel() for the route.
    {
      const unusedAdvisor = { calls: 0, async resolveModel() { this.calls += 1; throw new Error('should not be called') } }
      const { manager, agents } = makeManager(fixture, {
        inference,
        advisor: unusedAdvisor,
        config: { provider: 'custom-provider', model: 'custom-model', maxOutputTokens: 4000, reasoningEffort: 'high', timeLimitMs: 60000 },
        behaviorFor: () => ({ step: () => 'hang' }),
      })
      try {
        const state = await manager.state(fixture.person.id)
        check('configured provider/model exposes state.model without calling advisor', eq(state.model, { provider: 'custom-provider', model: 'custom-model' }) && unusedAdvisor.calls === 0 && state.available === true)
        const started = await manager.start(fixture.person.id)
        await waitAgent(() => agents.created[0]?.messages?.length === 1, 'custom route agent started')
        check('configured provider/model passed to agents.create + maxOutputTokens and reasoningEffort applied', eq(agents.created[0].options.agentOptions, { provider: 'custom-provider', model: 'custom-model', maxTokens: 4000, reasoningEffort: 'high' }) && started.analysis.budget.timeLimitMs === 60000 && started.analysis.progress.softWarnMs === 60000)
        await manager.cancel(fixture.person.id, started.analysis.id)
      } finally {
        await manager.dispose()
      }
    }

    // Global concurrency cap (2), released on cancel.
    {
      const carol = await fixture.store.createPerson({ name: '测试丙', sex: 'male', birthDate: '1978-01-01' })
      const dave = await fixture.store.createPerson({ name: '测试丁', sex: 'female', birthDate: '1992-02-02' })
      const { manager, agents } = makeManager(fixture, {
        inference,
        config: { maxConcurrentRuns: 2 },
        behaviorFor: () => ({ step: () => 'hang' }),
      })
      try {
        const first = await manager.start(fixture.person.id)
        const second = await manager.start(carol.id)
        const blocked = await manager.start(dave.id).then(() => undefined, (error) => error)
        check('global concurrency: third member is rejected with 429 while two runs are active', first.started === true && second.started === true && blocked?.statusCode === 429 && blocked.message.includes('上限') && manager.activeRuns.size === 2 && agents.created.length === 2, JSON.stringify({ status: blocked?.statusCode, message: blocked?.message }))
        await manager.cancel(fixture.person.id, first.analysis.id)
        const third = await manager.start(dave.id)
        check('global concurrency: slot freed by cancel allows a new run', third.started === true && manager.activeRuns.size === 2)
        await manager.cancel(carol.id, second.analysis.id)
        await manager.cancel(dave.id, third.analysis.id)
        check('global concurrency: all cancelled, active map empty', manager.activeRuns.size === 0)
      } finally {
        await manager.dispose()
      }
    }

    // agents.create / setup / followup failures are captured into error status, never unhandled.
    const scenarios = [
      { name: 'agents.create rejects with model error → DEEP_MODEL_UNAVAILABLE', agents: { created: [], async create() { throw new Error('agent "deep_x" has no provider/model') } }, expectCode: 'DEEP_MODEL_UNAVAILABLE', messagePart: '模型服务' },
      { name: 'agents.create rejects generically → DEEP_AGENT_ERROR', agents: { created: [], async create() { throw new Error('unexpected engine failure') } }, expectCode: 'DEEP_AGENT_ERROR', messagePart: 'unexpected engine failure' },
      { name: 'followup throws → DEEP_AGENT_ERROR captured', behaviorFor: () => ({ step: () => [], followupError: new Error('followup transport broken') }), expectCode: 'DEEP_AGENT_ERROR', messagePart: 'followup transport broken' },
      { name: 'missing systemPrompt.section in setup → DEEP_AGENT_ERROR captured', agents: { created: [], async create({ setup }) { const agent = { followup() {}, whenIdle() { return Promise.resolve() }, cancel() {} }; await setup({ tools: { register() { return () => {} }, restrict() { return () => {} }, guard() { return () => {} } }, on() {}, effect() {} }, agent); return { agent, dispose: async () => {} } } }, expectCode: 'DEEP_AGENT_ERROR', messagePart: 'systemPrompt.section' },
      { name: 'missing tools.restrict in setup → DEEP_AGENT_ERROR captured', agents: { created: [], async create({ setup }) { const agent = { followup() {}, whenIdle() { return Promise.resolve() }, cancel() {} }; await setup({ tools: { register() { return () => {} } }, systemPrompt: { section() { return () => {} } }, on() {}, effect() {} }, agent); return { agent, dispose: async () => {} } } }, expectCode: 'DEEP_AGENT_ERROR', messagePart: 'tools.restrict' },
    ]
    for (const scenario of scenarios) {
      const { manager, agents } = makeManager(fixture, {
        inference,
        ...(scenario.agents !== undefined ? { agents: scenario.agents } : {}),
        ...(scenario.behaviorFor !== undefined ? { behaviorFor: scenario.behaviorFor } : {}),
      })
      try {
        for (const summary of (await manager.state(fixture.person.id)).history) await manager.delete(fixture.person.id, summary.id)
        const started = await manager.start(fixture.person.id)
        const state = await waitSettled(manager, fixture.person.id)
        check(scenario.name, started.started === true && state.latest?.status === 'error' && state.latest.error?.code === scenario.expectCode && state.latest.error.message.includes(scenario.messagePart) && state.latest.result === null && manager.activeRuns.size === 0 && (agents.created.length === 0 || agents.created.every((record) => record.disposed === true)), JSON.stringify(state.latest?.error))
      } finally {
        await manager.dispose()
      }
    }
  } finally {
    await fixture.cleanup()
  }
}

/* ====================================================================== */
/* Background etiquette: pacing + yielding to busy foreground agents       */
/* ====================================================================== */
async function testBackgroundPacingAndYield() {
  console.log('manager: background pacing / yielding to busy foreground agents')
  const fixture = await seedDeepFixture()
  try {
    const inference = makeInference({ recordOldId: fixture.recordOld.id })
    const { payload } = await preparePayload(fixture, inference)
    const submitCall = [{ name: 'submit_deep_analysis', args: payload }]
    const START = new Date('2026-12-26T12:00:00').getTime()
    const drive = async (clock, manager, personId, maxMs = 8000) => {
      for (let elapsed = 0; elapsed < maxMs; elapsed += 50) {
        await flush(6)
        if (manager.activeRuns.size === 0) break
        await clock.advance(50)
      }
      await flush(6)
      return await waitSettled(manager, personId)
    }
    const makeScript = (stepTimes, t0) => () => ({
      step(stepNo) {
        stepTimes.push(clockNowRef.current() - t0)
        if (stepNo === 1) return [{ name: 'deep_overview', args: {} }]
        if (stepNo === 2) return submitCall
        return []
      },
    })
    const clockNowRef = { current: () => 0 }

    // 1) Pacing only (no agent registry): first step immediate, next waits stepPacingMs.
    {
      const clock = createFakeClock(START)
      clockNowRef.current = clock.nowMs
      const t0 = clock.nowMs()
      const stepTimes = []
      const agents = createFakeAgents(makeScript(stepTimes, t0))
      const { manager } = makeManager(fixture, { inference, agents, clock, config: { stepPacingMs: 1200 } })
      try {
        const started = await manager.start(fixture.person.id, { force: true })
        check('pacing: run starts; first step is immediate', started.started === true && started.analysis.status === 'running')
        const state = await drive(clock, manager, fixture.person.id)
        check('pacing: next model step waits for stepPacingMs', state.latest?.status === 'done' && stepTimes.length === 2 && stepTimes[0] === 0 && stepTimes[1] >= 1200 && stepTimes[1] < 2000, JSON.stringify(stepTimes))
        check('pacing: final duration includes the pause', state.latest?.durationMs >= 1200, JSON.stringify({ durationMs: state.latest?.durationMs }))
      } finally {
        await manager.dispose()
      }
    }

    // 2) Foreground agent busy: second step waits; resumes after foreground idle + quiet window.
    {
      const clock = createFakeClock(START)
      clockNowRef.current = clock.nowMs
      const t0 = clock.nowMs()
      const stepTimes = []
      const foregrounds = [{ id: 'foreground-chat-run', status: 'running' }]
      const agents = createFakeAgents(makeScript(stepTimes, t0))
      agents.list = () => foregrounds.map((entry) => ({ ...entry }))
      const { manager } = makeManager(fixture, {
        inference, agents, clock,
        config: { stepPacingMs: 0, cooperateWithForeground: true, foregroundYieldMaxMs: 5000, foregroundQuietMs: 300 },
      })
      try {
        await manager.start(fixture.person.id, { force: true })
        for (let i = 0; i < 10; i += 1) {
          await clock.advance(100)
          await flush(6)
        }
        const stillWaiting = manager.activeRuns.size > 0 && stepTimes.length === 1
        foregrounds[0].status = 'idle'
        const state = await drive(clock, manager, fixture.person.id)
        check('yield: step 2 waits while a foreground agent is running', stillWaiting && stepTimes.length === 2, JSON.stringify({ stillWaiting, stepTimes }))
        check('yield: resumes after foreground idle + quiet window and completes', state.latest?.status === 'done' && stepTimes[1] >= 1200 && stepTimes[1] <= 2400, JSON.stringify(stepTimes))
      } finally {
        await manager.dispose()
      }
    }

    // 3) Foreground never goes idle: bounded wait per step, then run continues.
    {
      const clock = createFakeClock(START)
      clockNowRef.current = clock.nowMs
      const t0 = clock.nowMs()
      const stepTimes = []
      const agents = createFakeAgents(makeScript(stepTimes, t0))
      agents.list = () => [{ id: 'foreground-chat-busy-forever', status: 'running' }]
      const { manager } = makeManager(fixture, {
        inference, agents, clock,
        config: { stepPacingMs: 0, cooperateWithForeground: true, foregroundYieldMaxMs: 600, foregroundQuietMs: 200 },
      })
      try {
        await manager.start(fixture.person.id, { force: true })
        const state = await drive(clock, manager, fixture.person.id)
        check('yield: wait is capped per step by foregroundYieldMaxMs, then run completes', state.latest?.status === 'done' && stepTimes.length === 2 && stepTimes[1] >= 600 && stepTimes[1] < 1200, JSON.stringify(stepTimes))
      } finally {
        await manager.dispose()
      }
    }

    // 4) Own deep agent + another deep session are not foreground activity.
    {
      const clock = createFakeClock(START)
      clockNowRef.current = clock.nowMs
      const t0 = clock.nowMs()
      const stepTimes = []
      const agents = createFakeAgents(makeScript(stepTimes, t0))
      agents.list = () => {
        const own = agents.created[0]
        return own ? [{ id: own.sessionId, status: 'running' }, { id: 'deep_otherrun0001', status: 'running' }] : []
      }
      const { manager } = makeManager(fixture, {
        inference, agents, clock,
        config: { stepPacingMs: 0, cooperateWithForeground: true, foregroundYieldMaxMs: 5000, foregroundQuietMs: 300 },
      })
      try {
        await manager.start(fixture.person.id, { force: true })
        const state = await waitSettled(manager, fixture.person.id)
        check('yield: own deep agent and other deep_ sessions are not foreground', state.latest?.status === 'done' && stepTimes.length === 2 && stepTimes[1] === 0, JSON.stringify(stepTimes))
      } finally {
        await manager.dispose()
      }
    }

    // 5) User cancel while yielding: prompt cancellation, no result, no full yield wait.
    {
      const clock = createFakeClock(START)
      clockNowRef.current = clock.nowMs
      const t0 = clock.nowMs()
      const stepTimes = []
      const agents = createFakeAgents(makeScript(stepTimes, t0))
      agents.list = () => [{ id: 'foreground-chat-running', status: 'running' }]
      const { manager } = makeManager(fixture, {
        inference, agents, clock,
        config: { stepPacingMs: 0, cooperateWithForeground: true, foregroundYieldMaxMs: 10000, foregroundQuietMs: 300 },
      })
      try {
        const started = await manager.start(fixture.person.id, { force: true })
        for (let i = 0; i < 5; i += 1) {
          await clock.advance(100)
          await flush(6)
        }
        let cancelResult
        let cancelError
        manager.cancel(fixture.person.id, started.analysis.id).then((value) => { cancelResult = value }, (error) => { cancelError = error })
        for (let i = 0; i < 30 && cancelResult === undefined && cancelError === undefined; i += 1) {
          await clock.advance(100)
          await new Promise((resolve) => setTimeout(resolve, 15))
          await flush(6)
        }
        if (cancelError !== undefined) throw cancelError
        if (cancelResult === undefined) throw new Error('cancel during foreground yield did not settle')
        const cancelled = cancelResult
        const state = await manager.state(fixture.person.id)
        const stored = await manager.get(fixture.person.id, started.analysis.id)
        const summary = state.history.find((item) => item.id === started.analysis.id)
        check('cancel during foreground yield settles promptly as cancelled with no result', cancelled.analysis?.status === 'cancelled' && stored.analysis?.status === 'cancelled' && stored.analysis?.result === null && stored.analysis?.error === null && summary?.status === 'cancelled' && stepTimes.length === 1 && (clock.nowMs() - t0) <= 3000, JSON.stringify({ status: cancelled.analysis?.status, stored: stored.analysis && { id: stored.analysis.id, status: stored.analysis.status, result: stored.analysis.result, error: stored.analysis.error }, summary: summary && { id: summary.id, status: summary.status }, stepTimes, virtualMs: clock.nowMs() - t0 }))
      } finally {
        await manager.dispose()
      }
    }
  } finally {
    await fixture.cleanup()
  }
}

/* ====================================================================== */
/* 8. HTTP API integration                                                 */
/* ====================================================================== */
async function postJson(url, payload, headers = {}) {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(payload) })
  const raw = await response.text()
  let json
  try { json = JSON.parse(raw) } catch { json = undefined }
  return { status: response.status, json, raw }
}

async function testApi() {
  console.log('API: deepAnalysis.* envelope / legacy handler / delete hooks / person delete')
  const fixture = await seedDeepFixture()
  let legacyServer
  let server
  try {
    const inference = makeInference({ recordOldId: fixture.recordOld.id })
    const bob = await fixture.store.createPerson({ name: '接口乙', sex: 'female', birthDate: '1990-03-15' })
    const baseSnapshot = await buildDeepSnapshot({ store: fixture.store, memory: fixture.memory, inference, personId: fixture.person.id, target: { kind: 'person' }, now: new Date() })
    let currentPayload = buildValidSubmission(baseSnapshot)
    let runMode = 'submit'
    const behaviorFor = (options) => ({
      step(stepNo) {
        if (runMode === 'hang') {
          if (stepNo === 1) return [{ name: 'deep_overview', args: {} }]
          return 'hang'
        }
        if (stepNo === 1) return [{ name: 'deep_overview', args: {} }, { name: 'deep_list_records', args: {} }]
        if (stepNo === 2) return [{ name: 'submit_deep_analysis', args: currentPayload }]
        return []
      },
    })
    const { manager, agents } = makeManager(fixture, { inference, behaviorFor, config: { maxSteps: 6 } })

    // ---------- Legacy handler without deepAnalysis ----------
    {
      const legacyHandler = createApiHandler({ store: fixture.store, advisor: createAdvisorStub(), config: () => ({}), memory: fixture.memory, inference })
      legacyServer = createServer((request, response) => { void legacyHandler(request, response) })
      await new Promise((resolve, reject) => { legacyServer.once('error', reject); legacyServer.listen(0, '127.0.0.1', resolve) })
      const legacyBase = `http://127.0.0.1:${legacyServer.address().port}/health-manager/api`
      const state = await postJson(legacyBase, { action: 'state' })
      check('legacy createApiHandler without deepAnalysis keeps existing actions working', state.status === 200 && state.json?.ok === true && state.json?.data?.service === undefined && Array.isArray(state.json?.data?.people))
      const memoryState = await postJson(legacyBase, { action: 'memory.state', personId: fixture.person.id })
      check('legacy memory.state still works', memoryState.status === 200 && memoryState.json?.ok === true)
      const deepState = await postJson(legacyBase, { action: 'deepAnalysis.state', personId: fixture.person.id })
      check('legacy handler deep actions return clean 503', deepState.status === 503 && deepState.json?.ok === false && deepState.json?.error?.message === '深度分析功能未启用')
      for (const action of ['deepAnalysis.start', 'deepAnalysis.get', 'deepAnalysis.cancel', 'deepAnalysis.delete']) {
        const result = await postJson(legacyBase, { action, personId: fixture.person.id, analysisId: 'd_0000000000' })
        check(`legacy handler ${action} → 503`, result.status === 503 && result.json?.ok === false)
      }
      await new Promise((resolve) => legacyServer.close(resolve))
      legacyServer = undefined
    }

    // ---------- Main handler with deepAnalysis ----------
    const handler = createApiHandler({
      store: fixture.store,
      advisor: createAdvisorStub(),
      config: () => ({ deepAnalysis: { enabled: true } }),
      memory: fixture.memory,
      inference,
      deepAnalysis: manager,
    })
    server = createServer((request, response) => { void handler(request, response) })
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const origin = `http://127.0.0.1:${server.address().port}`
    const base = `${origin}/health-manager/api`
    const post = (action, payload, headers) => postJson(base, { action, ...payload }, headers)

    const cross = await post('deepAnalysis.state', { personId: fixture.person.id }, { origin: 'http://evil.example' })
    check('deep actions keep same-origin guard (403)', cross.status === 403 && cross.json?.ok === false && cross.json?.error?.message === '跨站请求被拒绝')

    const missingPerson = await post('deepAnalysis.state', {})
    check('deepAnalysis.state missing personId → 400 缺少成员参数', missingPerson.status === 400 && missingPerson.json?.error?.message === '缺少成员参数')
    const ghost = await post('deepAnalysis.state', { personId: 'p_0000000000' })
    check('deepAnalysis.state nonexistent member → 404 成员不存在', ghost.status === 404 && ghost.json?.error?.message === '成员不存在')

    const initial = await post('deepAnalysis.state', { personId: fixture.person.id })
    const initialData = initial.json?.data
    check('deepAnalysis.state envelope: available/model/suggestion/active/latest/history', initial.status === 200 && initial.json?.ok === true && initialData?.available === true && eq(initialData?.model, { provider: 'deepseek', model: 'deepseek-v4.1-flash' }) && initialData?.suggestion?.recommended === true && initialData?.active === null && initialData?.latest === null && eq(initialData?.history, []), JSON.stringify(initial.json))

    // Validation through HTTP.
    const badTarget = await post('deepAnalysis.start', { personId: fixture.person.id, target: { kind: 'record', recordId: 'r_missing00001' } })
    check('deepAnalysis.start invalid target → 400 envelope', badTarget.status === 400 && badTarget.json?.ok === false && badTarget.json?.error?.message?.includes('目标记录不存在'))
    const badFocus = await post('deepAnalysis.start', { personId: fixture.person.id, focus: 'wat' })
    check('deepAnalysis.start invalid focus → 400 envelope', badFocus.status === 400 && badFocus.json?.ok === false)
    const badGet = await post('deepAnalysis.get', { personId: fixture.person.id })
    check('deepAnalysis.get missing analysisId → 400', badGet.status === 400 && badGet.json?.ok === false)
    const unknownGet = await post('deepAnalysis.get', { personId: fixture.person.id, analysisId: 'd_0000000000' })
    check('deepAnalysis.get unknown id → 404', unknownGet.status === 404 && unknownGet.json?.error?.message === '分析结果不存在')
    check('rejected starts created no agents', agents.created.length === 0)

    // Active run lifecycle through HTTP: start → second start reuse → active state → get → delete 409 → cancel.
    runMode = 'hang'
    const startHang = await post('deepAnalysis.start', { personId: fixture.person.id })
    const hangId = startHang.json?.data?.analysis?.id
    check('deepAnalysis.start → 200 {analysis running, started:true}', startHang.status === 200 && startHang.json?.ok === true && startHang.json?.data?.started === true && startHang.json?.data?.analysis?.status === 'running' && /^d_[0-9a-z]{10}$/.test(hangId ?? ''))
    const secondHang = await post('deepAnalysis.start', { personId: fixture.person.id })
    check('second start while active returns existing analysis with started:false', secondHang.status === 200 && secondHang.json?.data?.started === false && secondHang.json?.data?.analysis?.id === hangId && agents.created.length === 1)
    await waitAgent(() => manager.activeRuns.get(fixture.person.id)?.state?.steps === 2, 'api hang run reached step 2')
    const activeState = await post('deepAnalysis.state', { personId: fixture.person.id })
    check('state while active: active view live, latest null, history has running summary', activeState.json?.data?.active?.id === hangId && activeState.json?.data?.active?.progress?.steps === 2 && activeState.json?.data?.active?.trace?.length === 3 && activeState.json?.data?.latest === null && activeState.json?.data?.history?.[0]?.status === 'running')
    const activeGet = await post('deepAnalysis.get', { personId: fixture.person.id, analysisId: hangId })
    check('get active analysis → 200 running view', activeGet.status === 200 && activeGet.json?.data?.analysis?.status === 'running' && activeGet.json?.data?.analysis?.id === hangId)
    const deleteActive = await post('deepAnalysis.delete', { personId: fixture.person.id, analysisId: hangId })
    check('delete active analysis → 409', deleteActive.status === 409 && deleteActive.json?.ok === false && deleteActive.json?.error?.message?.includes('正在进行中'))
    const cancelHang = await post('deepAnalysis.cancel', { personId: fixture.person.id, analysisId: hangId })
    check('cancel active analysis → 200 cancelled view, no result', cancelHang.status === 200 && cancelHang.json?.data?.analysis?.status === 'cancelled' && cancelHang.json?.data?.analysis?.result === null)
    check('cancel via API disposed the agent and cleared active map', agents.created[0]?.disposed === true && eq(agents.created[0]?.cancelCauses, [{ kind: 'user' }]) && manager.activeRuns.size === 0)
    const afterCancelState = await post('deepAnalysis.state', { personId: fixture.person.id })
    check('state after cancel: active null, latest cancelled, history[0] cancelled', afterCancelState.json?.data?.active === null && afterCancelState.json?.data?.latest?.status === 'cancelled' && afterCancelState.json?.data?.history?.[0]?.status === 'cancelled')

    // Successful run through HTTP.
    runMode = 'submit'
    currentPayload = buildValidSubmission(await buildDeepSnapshot({ store: fixture.store, memory: fixture.memory, inference, personId: fixture.person.id, target: { kind: 'person' }, now: new Date() }))
    const startDone = await post('deepAnalysis.start', { personId: fixture.person.id, focus: 'all', reason: { kind: 'manual' } })
    const doneId = startDone.json?.data?.analysis?.id
    check('start done run → 200 started true', startDone.status === 200 && startDone.json?.data?.started === true && doneId !== hangId)
    await waitSettled(manager, fixture.person.id)
    const doneState = (await post('deepAnalysis.state', { personId: fixture.person.id })).json?.data
    const doneLatest = doneState?.latest
    check('state latest done with result/validation/overlap; history newest first', doneState?.active === null && doneLatest?.id === doneId && doneLatest?.status === 'done' && doneLatest?.result?.summary === currentPayload.summary && doneLatest?.validation?.checked === true && doneLatest?.overlap?.citedEvidenceCount === 3 && eq(doneState?.history?.map((item) => item.id), [doneId, hangId]), JSON.stringify({ ids: doneState?.history?.map((item) => item.id) }))
    const doneGet = await post('deepAnalysis.get', { personId: fixture.person.id, analysisId: doneId })
    check('get done analysis → 200 full view', doneGet.status === 200 && doneGet.json?.data?.analysis?.id === doneId && doneGet.json?.data?.analysis?.result?.summary === currentPayload.summary)
    const crossMember = await post('deepAnalysis.get', { personId: bob.id, analysisId: doneId })
    check('get analysis of another member → 404', crossMember.status === 404 && crossMember.json?.error?.message === '分析结果不存在')
    const reuseHttp = await post('deepAnalysis.start', { personId: fixture.person.id })
    check('start with current done result → 200 started:false same id', reuseHttp.status === 200 && reuseHttp.json?.data?.started === false && reuseHttp.json?.data?.analysis?.id === doneId && agents.created.length === 2)

    // record.delete purges analyses citing the deleted record.
    const deleteRecord = await post('record.delete', { personId: fixture.person.id, recordId: fixture.recordNew.id })
    const afterRecordDelete = (await post('deepAnalysis.state', { personId: fixture.person.id })).json?.data
    check('record.delete succeeds and purges the deep analysis citing that record', deleteRecord.status === 200 && deleteRecord.json?.ok === true && afterRecordDelete?.history?.every((item) => item.id !== doneId) && eq(afterRecordDelete?.history?.map((item) => item.id), [hangId]), JSON.stringify(afterRecordDelete?.history?.map((item) => item.id)))
    check('record was removed from the health store', !(await fixture.store.listRecords(fixture.person.id)).some((record) => record.id === fixture.recordNew.id))

    // memory.delete purges analyses citing the deleted memory event.
    runMode = 'submit'
    currentPayload = buildValidSubmission(await buildDeepSnapshot({ store: fixture.store, memory: fixture.memory, inference, personId: fixture.person.id, target: { kind: 'person' }, now: new Date() }))
    const startMemoryCited = await post('deepAnalysis.start', { personId: fixture.person.id })
    const memoryCitedId = startMemoryCited.json?.data?.analysis?.id
    await waitSettled(manager, fixture.person.id)
    const deleteMemory = await post('memory.delete', { personId: fixture.person.id, eventId: fixture.eventOne.id })
    const afterMemoryDelete = (await post('deepAnalysis.state', { personId: fixture.person.id })).json?.data
    check('memory.delete succeeds and purges the deep analysis citing that memory', deleteMemory.status === 200 && deleteMemory.json?.ok === true && memoryCitedId !== undefined && afterMemoryDelete?.history?.every((item) => item.id !== memoryCitedId) && eq(afterMemoryDelete?.history?.map((item) => item.id), [hangId]), JSON.stringify({ memoryCitedId, history: afterMemoryDelete?.history?.map((item) => item.id) }))

    // deepAnalysis.delete through HTTP on a terminal record; second delete → 404.
    const deleteAnalysis = await post('deepAnalysis.delete', { personId: fixture.person.id, analysisId: hangId })
    check('deepAnalysis.delete terminal record → 200 {deleted:true}', deleteAnalysis.status === 200 && eq(deleteAnalysis.json?.data, { deleted: true }) && (await post('deepAnalysis.state', { personId: fixture.person.id })).json?.data?.history?.length === 0)
    const deleteAgain = await post('deepAnalysis.delete', { personId: fixture.person.id, analysisId: hangId })
    check('deepAnalysis.delete missing record → 404', deleteAgain.status === 404 && deleteAgain.json?.ok === false)

    // person.delete stops an active deep run before removing the folder.
    runMode = 'hang'
    const startBob = await post('deepAnalysis.start', { personId: bob.id })
    const bobAnalysisId = startBob.json?.data?.analysis?.id
    await waitAgent(() => manager.activeRuns.get(bob.id)?.state?.steps === 2, 'bob run hanging')
    const bobAgent = agents.created.find((record) => record.sessionId === `deep_${bobAnalysisId.slice(2)}`)
    const deletePerson = await post('person.delete', { id: bob.id })
    await flush(4)
    check('person.delete stops the active deep run before removing the member folder', deletePerson.status === 200 && deletePerson.json?.ok === true && manager.activeRuns.size === 0 && bobAgent?.disposed === true && eq(bobAgent?.cancelCauses, [{ kind: 'hook', reason: 'deep-person-deleted' }]))
    check('deleted member folder is gone (deep-analysis included)', await readdir(join(fixture.root, bob.id)).then(() => false, () => true))
  } finally {
    if (legacyServer !== undefined) await new Promise((resolve) => legacyServer.close(resolve))
    if (server !== undefined) await new Promise((resolve) => server.close(resolve))
    try { await manager?.dispose() } catch {}
    await fixture.cleanup()
  }
}

async function main() {
  await testSuccessLifecycle()
  await testReuseAndForce()
  await testSubmissionFailures()
  await testBudgetFlows()
  await testDanglingRecovery()
  await testStaleFlows()
  await testConfigAndAvailability()
  await testBackgroundPacingAndYield()
  await testApi()
  if (failures.length > 0) {
    console.log(`\n${failures.length} FAILED:`)
    for (const name of failures) console.log(`  - ${name}`)
    process.exitCode = 1
  } else {
    console.log('\nALL PASS')
  }
}

await main()
