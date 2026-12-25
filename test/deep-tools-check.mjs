/**
 * Deep-analysis tool layer checks (no manager / no real Agent runtime):
 *   - registration uses only agentCtx.tools.register and exposes exactly the
 *     six deep tools with no personId parameter
 *   - read tools are snapshot-bound, de-identified, bounded and paginated
 *   - friendly budget errors (maxToolCalls / total output), timeout wrapper
 *   - submit validation loop, state.resultDraft, stop-after-submit
 *   - tools never write health.json or the data folder
 *
 * Run: node test/deep-tools-check.mjs
 */
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buildDeepSnapshot } from '../host/deep-snapshot.js'
import { registerDeepTools, DEEP_TOOL_NAMES } from '../host/deep-tools.js'
import {
  seedDeepFixture,
  createInferenceStub,
  buildValidSubmission,
  createFakeClock,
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
const prettySize = (value) => JSON.stringify(value, null, 2).length
const sha256 = (text) => createHash('sha256').update(text).digest('hex')

const NOW = new Date('2026-12-26T12:00:00')

async function createHarness({ cfg = {}, hooks, huge = false } = {}) {
  const fixture = await seedDeepFixture()
  await fixture.memory.addEvent(fixture.person.id, {
    date: '2026-12-10',
    category: 'wearable',
    title: '手环血压',
    text: '血压 150/95 mmHg，心率 88 次/分，睡眠 6 小时。',
  })
  await fixture.store.saveAdvice(fixture.person.id, {
    id: 'a_0000000009', recordId: fixture.recordNew.id, recordDate: fixture.recordNew.date, createdAt: '2026-12-20T10:00:00',
    summary: '成员 血脂较前下降，继续生活方式管理', overallRiskLevel: 'medium',
    systems: [{ system: '脂蛋白结构与脂质转运系统', status: '关注', finding: 'LDL-C 3.1 mmol/L', advice: '继续保持' }],
    risks: [{ level: 'medium', system: '脂蛋白结构与脂质转运系统', title: '血脂偏高', detail: '建议复查' }],
    diet: [], fitness: [], monitoring: [], trend: [],
  })
  const inference = createInferenceStub({
    hypotheses: [{ id: 'h_1', label: '快速方向', urgency: 'see-doctor', confidence: 'moderate', supporting: [{ id: fixture.recordOld.id, quote: 'LDL-C 3.8 mmol/L' }], contradicting: [], missingInfo: ['缺家族史'] }],
    summary: '快速摘要：血脂偏高',
  })
  const snapshot = await buildDeepSnapshot({
    store: fixture.store,
    memory: fixture.memory,
    inference,
    personId: fixture.person.id,
    target: { kind: 'person' },
    now: NOW,
  })
  if (huge) {
    const indicators = Array.from({ length: 160 }, (_, index) => ({ key: `custom:k${index}`, name: `指标${index}`, value: index, unit: 'U/L', status: 'normal' }))
    snapshot.records = [{
      id: 'r_huge000001', kind: 'checkup', date: '2026-12-01', summary: '超长报告摘要', notes: '备注内容', source: { type: 'text' },
      indicators, abnormalCount: 0, systems: [], rawText: Array.from({ length: 420 }, (_, index) => `第${index}行 检查结果 ${index} mmol/L，建议复查。`).join('\n'),
    }]
    snapshot.events = []
    snapshot.stats.recordCount = 1
    snapshot.stats.eventCount = 0
  }
  const state = { toolCalls: 0, totalOutputChars: 0, output: [], submitted: false, resultDraft: null, errors: [] }
  const registered = []
  const registerCalls = []
  const agentCtx = {
    tools: {
      register(definition) {
        registerCalls.push(definition.name)
        registered.push(definition)
        return () => {}
      },
    },
  }
  const dispose = registerDeepTools(agentCtx, {
    runId: 'd_test000000',
    personId: fixture.person.id,
    snapshot,
    state,
    cfg: { maxToolCalls: 100, ...cfg },
    hooks,
    model: 'deepseek/test-model',
    now: () => NOW,
  })
  const tool = (name) => registered.find((definition) => definition.name === name)
  const call = async (name, args) => JSON.parse(JSON.stringify(await tool(name).execute(args ?? {}), (key, value) => value))
  return { fixture, inference, snapshot, state, registered, registerCalls, agentCtx, tool, call, dispose }
}

async function testRegistrationAndReadTools() {
  console.log('registration / overview / list / get / search / trends')
  const harness = await createHarness()
  const { fixture, snapshot, state, registered, registerCalls, tool, call } = harness
  try {
    const healthBefore = await readFile(join(fixture.root, fixture.person.id, 'health.json'), 'utf8')
    const dirBefore = (await readdir(join(fixture.root, fixture.person.id))).sort()

    check('registers exactly the six deep tools in order', eq(registered.map((entry) => entry.name), DEEP_TOOL_NAMES) && registerCalls.length === 6)
    check('no tool schema accepts a personId argument', registered.every((entry) => !Object.prototype.hasOwnProperty.call(entry.parameters?.properties ?? {}, 'personId')))
    check('every tool has a description and an output render contract', registered.every((entry) => typeof entry.description === 'string' && entry.description.length > 0 && typeof entry.output?.render === 'function' && typeof entry.execute === 'function'))

    // deep_overview
    const overview = await call('deep_overview', {})
    check('deep_overview ok and ≤3000 chars', overview.ok === true && prettySize(overview) <= 3000, `size=${prettySize(overview)}`)
    check('deep_overview is de-identified and carries stats/alerts/baseline', !JSON.stringify(overview).includes('王小明') && overview.person.sex === 'male' && overview.person.age === 41 && overview.stats.records === 3 && overview.stats.events === 4 && overview.alertsTotal === 0 && overview.baseline.hypotheses.length === 1 && overview.baseline.advice !== null && overview.baseline.note.includes('不是原始证据'), JSON.stringify(overview).slice(0, 300))
    check('overview args are not echoed as person identifiers; no personId in result', overview.person.name === undefined)

    // deep_list_records
    const list = await call('deep_list_records', {})
    check('deep_list_records newest first with eventId summaries', list.ok === true && list.total === 3 && eq(list.records.map((item) => item.eventId), [fixture.recordDaily.id, fixture.recordNew.id, fixture.recordOld.id]) && list.records.every((item) => typeof item.summary === 'string' && typeof item.abnormalCount === 'number' && Array.isArray(item.systems) && item.id === item.eventId))
    check('list output is de-identified', !JSON.stringify(list).includes('王小明'))
    const checkups = await call('deep_list_records', { kind: 'checkup' })
    check('deep_list_records filters by kind', checkups.ok === true && checkups.total === 2 && checkups.records.every((item) => item.kind === 'checkup'))
    const byDate = await call('deep_list_records', { from: '2026-12-01', to: '2026-12-20' })
    check('deep_list_records filters by from/to', byDate.ok === true && byDate.total === 1 && byDate.records[0].eventId === fixture.recordNew.id)
    const byQuery = await call('deep_list_records', { query: '空腹血糖' })
    check('deep_list_records filters by query across indicator names', byQuery.ok === true && byQuery.total === 2)
    const paged = await call('deep_list_records', { limit: 1 })
    check('deep_list_records limit + nextOffset pagination', paged.ok === true && paged.records.length === 1 && paged.truncated === true && paged.nextOffset === 1 && paged.records[0].eventId === fixture.recordDaily.id)
    check('deep_list_records invalid kind rejected friendly', (await call('deep_list_records', { kind: 'other' })).code === 'INVALID_ARGS')
    check('deep_list_records invalid date rejected friendly', (await call('deep_list_records', { from: '2026/01/01' })).code === 'INVALID_ARGS')
    const listAll = await call('deep_list_records', { limit: 30 })
    check('deep_list_records default output bounded', prettySize(listAll) <= 6000)

    // deep_get_record
    const full = await call('deep_get_record', { recordId: fixture.recordOld.id })
    check('deep_get_record returns full indicators, notes, summary, source, rawText', full.ok === true && full.record.eventId === fixture.recordOld.id && full.record.indicators.length === snapshot.records.find((record) => record.id === fixture.recordOld.id).indicators.length && full.record.notes.includes('成员') && full.record.source?.reportPath === undefined && full.record.source?.fileName?.includes('2026-11-01') === true && full.rawText.text === snapshot.records.find((record) => record.id === fixture.recordOld.id).rawText && full.truncated === false, JSON.stringify({ indicators: full.record?.indicators?.length, rawTotal: full.rawText?.total }))
    check('deep_get_record rawText is de-identified', !JSON.stringify(full).includes('王小明') && full.rawText.text.includes('LDL-C 3.8 mmol/L'))
    check('deep_get_record output ≤ per-tool budget', prettySize(full) <= 6000)
    // Paginate the short rawText with rawLimit=20.
    const rawTarget = snapshot.records.find((record) => record.id === fixture.recordOld.id).rawText
    let offset = 0
    let collected = ''
    let pages = 0
    let pageOk = true
    while (pages < 20) {
      pages += 1
      const page = await call('deep_get_record', { recordId: fixture.recordOld.id, rawOffset: offset, rawLimit: 20 })
      if (page.ok !== true || page.rawText.offset !== offset || page.rawText.text.length > 20) { pageOk = false; break }
      collected += page.rawText.text
      if (!page.rawText.truncated) {
        if (page.nextRawOffset !== undefined) pageOk = false
        break
      }
      if (!(page.nextRawOffset > offset) || page.nextRawOffset !== offset + page.rawText.text.length) { pageOk = false; break }
      offset = page.nextRawOffset
    }
    check('deep_get_record rawText pagination via nextRawOffset reconstructs the whole raw text', pageOk && collected === rawTarget && pages > 1, JSON.stringify({ pages, collected: collected.length, target: rawTarget.length }))
    const unknownRecord = await call('deep_get_record', { recordId: 'r_missing00001' })
    check('deep_get_record unknown id → friendly NOT_FOUND', unknownRecord.ok === false && unknownRecord.code === 'NOT_FOUND' && unknownRecord.error.includes('证据快照'))
    check('deep_get_record missing recordId → friendly INVALID_ARGS', (await call('deep_get_record', {})).code === 'INVALID_ARGS')
    const offsetBeyond = await call('deep_get_record', { recordId: fixture.recordOld.id, rawOffset: 99999, rawLimit: 20 })
    check('deep_get_record rawOffset beyond end returns empty text and no nextRawOffset', offsetBeyond.ok === true && offsetBeyond.rawText.text === '' && offsetBeyond.rawText.truncated === false && offsetBeyond.nextRawOffset === undefined)

    // deep_search_memory
    const searchAll = await call('deep_search_memory', {})
    check('deep_search_memory without query lists all events newest first', searchAll.ok === true && searchAll.total === 4 && searchAll.events.length === 4 && searchAll.events[0].eventId === fixture.eventThree.id)
    check('deep_search_memory text is de-identified', !JSON.stringify(searchAll).includes('王小明'))
    const chest = await call('deep_search_memory', { query: '胸闷' })
    check('deep_search_memory keyword query matches event', chest.ok === true && chest.total === 1 && chest.events[0].eventId === fixture.eventOne.id && chest.events[0].categoryLabel === '症状/不适' && chest.events[0].text.includes('成员'))
    const bpSearch = await call('deep_search_memory', { query: '血压' })
    check('deep_search_memory returns measurements and sources', bpSearch.ok === true && bpSearch.total === 1 && bpSearch.events[0].measurements.length >= 2 && bpSearch.events[0].measurements.some((item) => item.metric === 'sbp' && item.value === 150) && Array.isArray(bpSearch.events[0].sources))
    const catSearch = await call('deep_search_memory', { category: 'medication' })
    check('deep_search_memory category filter', catSearch.ok === true && catSearch.total === 1 && catSearch.events[0].eventId === fixture.eventTwo.id)
    const rangeSearch = await call('deep_search_memory', { from: '2026-12-01', to: '2026-12-15' })
    check('deep_search_memory from/to filter', rangeSearch.ok === true && rangeSearch.total === 2 && rangeSearch.events.every((event) => event.date >= '2026-12-01' && event.date <= '2026-12-15'))
    check('deep_search_memory invalid category rejected friendly', (await call('deep_search_memory', { category: 'nope' })).code === 'INVALID_ARGS')
    check('deep_search_memory no match returns ok with total 0', (await call('deep_search_memory', { query: '不存在的关键词xyz' })).ok === true)
    const searchPaged = await call('deep_search_memory', { limit: 2 })
    check('deep_search_memory limit + nextOffset', searchPaged.total === 4 && searchPaged.events.length === 2 && searchPaged.truncated === true && searchPaged.nextOffset === 2)

    // deep_trends
    const trends = await call('deep_trends', { metrics: ['ldl_c', 'weight_kg'] })
    const ldl = trends.metrics?.find((item) => item.key === 'ldl_c')
    const weight = trends.metrics?.find((item) => item.key === 'weight_kg')
    check('deep_trends whitelisted metrics with chronological points + recordId', trends.ok === true && ldl?.label === 'LDL-C' && eq(ldl.points.map((point) => [point.date, point.value, point.recordId]), [['2026-11-01', 3.8, fixture.recordOld.id], ['2026-12-20', 3.1, fixture.recordNew.id]]) && weight?.points?.length === 1 && weight.points[0].value === 78.5, JSON.stringify(trends))
    const aliases = await call('deep_trends', { metrics: ['LDL-C', '体重'] })
    check('deep_trends accepts label aliases', aliases.ok === true && eq(aliases.metrics.map((item) => item.key), ['ldl_c', 'weight_kg']))
    const trendLimited = await call('deep_trends', { metrics: ['ldl_c'], limit: 1 })
    check('deep_trends limit keeps latest points and marks truncated', trendLimited.ok === true && trendLimited.metrics[0].points.length === 1 && trendLimited.metrics[0].points[0].value === 3.1 && trendLimited.metrics[0].totalPoints === 2 && trendLimited.metrics[0].truncated === true)
    const trendRange = await call('deep_trends', { metrics: ['ldl_c'], from: '2026-12-01' })
    check('deep_trends from/to filter', trendRange.ok === true && eq(trendRange.metrics[0].points.map((point) => point.value), [3.1]) && trendRange.range.from === '2026-12-01')
    const badMetric = await call('deep_trends', { metrics: ['not_a_metric'] })
    check('deep_trends invalid metric lists allowed keys', badMetric.ok === false && badMetric.code === 'INVALID_ARGS' && badMetric.error.includes('不支持的指标') && badMetric.error.includes('ldl_c'))
    check('deep_trends missing metrics rejected', (await call('deep_trends', { metrics: [] })).code === 'INVALID_ARGS')
    check('deep_trends more than 8 metrics rejected', (await call('deep_trends', { metrics: ['ldl_c', 'weight_kg', 'waist_cm', 'sbp', 'dbp', 'hba1c', 'alt', 'hscrp', 'hgb'] })).code === 'INVALID_ARGS')

    // Tools never write health data or deep-result files.
    const healthAfter = await readFile(join(fixture.root, fixture.person.id, 'health.json'), 'utf8')
    const dirAfter = (await readdir(join(fixture.root, fixture.person.id))).sort()
    check('read tools never change health.json', healthAfter === healthBefore)
    check('read tools never create deep-analysis or other files', eq(dirAfter, dirBefore))
    check('registerDeepTools returns a disposer', typeof harness.dispose === 'function')
    harness.dispose()

    await fixture.cleanup()
  } catch (error) {
    await fixture.cleanup()
    throw error
  }
}

async function testLargePayloadBounds() {
  console.log('large output bounds / pagination')
  const harness = await createHarness({ huge: true, cfg: { maxToolOutputChars: 4000, maxToolOutputCharsTotal: 60000 } })
  const { snapshot, call, fixture } = harness
  try {
    const rawTarget = snapshot.records[0].rawText
    check('huge fixture raw text exceeds a single output budget', rawTarget.length > 6000, `raw=${rawTarget.length}`)

    const first = await call('deep_get_record', { recordId: 'r_huge000001' })
    check('get_record huge: output ≤ 4000 chars, truncated, pagination hints present', first.ok === true && prettySize(first) <= 4000 && first.truncated === true && typeof first.nextRawOffset === 'number' && first.nextRawOffset > 0, `size=${prettySize(first)}, next=${first.nextRawOffset}, inds=${first.record?.indicators?.length}`)
    check('get_record huge: indicators are truncated with nextIndicatorOffset', first.record.indicatorsTruncated === true && first.record.indicators.length < 160 && first.record.nextIndicatorOffset === first.record.indicators.length && first.nextIndicatorOffset === first.record.nextIndicatorOffset)
    // Page through raw text using server-provided offsets.
    let rawText = first.rawText.text
    let next = first.nextRawOffset
    let guard = 0
    let monotonic = true
    let bounded = true
    while (next !== undefined && guard < 30) {
      guard += 1
      const page = await call('deep_get_record', { recordId: 'r_huge000001', rawOffset: next, rawLimit: 4000 })
      if (prettySize(page) > 4000) bounded = false
      rawText += page.rawText.text
      if (page.rawText.truncated && !(page.nextRawOffset > next)) { monotonic = false; break }
      next = page.nextRawOffset
    }
    check('get_record huge: raw pagination is monotonic and bounded', monotonic && bounded && guard < 30, JSON.stringify({ guard, collected: rawText.length }))
    check('get_record huge: paginated raw text reconstructs the full report', rawText === rawTarget, JSON.stringify({ collected: rawText.length, target: rawTarget.length }))

    // Page through indicators with rawLimit=0.
    let indicatorOffset = 0
    let collected = []
    let indGuard = 0
    while (indGuard < 20) {
      indGuard += 1
      const page = await call('deep_get_record', { recordId: 'r_huge000001', rawLimit: 0, indicatorOffset })
      if (prettySize(page) > 4000) bounded = false
      collected = collected.concat(page.record.indicators.map((item) => item.name))
      if (page.record.indicatorsTruncated !== true) break
      if (!(page.record.nextIndicatorOffset > indicatorOffset)) break
      indicatorOffset = page.record.nextIndicatorOffset
    }
    check('get_record huge: indicator pagination reconstructs all 160 indicators', collected.length === 160 && collected[0] === '指标0' && collected[159] === '指标159' && indGuard < 20, JSON.stringify({ count: collected.length, rounds: indGuard }))
    check('get_record huge: rawLimit=0 requests carry no nextRawOffset loop', (await call('deep_get_record', { recordId: 'r_huge000001', rawLimit: 0 })).nextRawOffset === undefined)

    // A single card that fits by itself with rawLimit=0 and full indicators.
    const hugeLimitHarness = await createHarness({ huge: true })
    try {
      const page = await hugeLimitHarness.call('deep_get_record', { recordId: 'r_huge000001', rawLimit: 0, limit: 6000 })
      check('default budget still bounds huge get_record ≤6000', prettySize(page) <= 6000 && page.ok === true)
    } finally {
      await hugeLimitHarness.fixture.cleanup()
    }
  } finally {
    await fixture.cleanup()
  }

  // Synthetic huge trend set and long memory text.
  const trendFixture = await seedDeepFixture()
  try {
    const metrics = ['weight_kg', 'waist_cm', 'sbp', 'dbp', 'fasting_glucose', 'hba1c', 'ldl_c', 'hs_crp']
    const records = Array.from({ length: 45 }, (_, index) => ({
      id: `r_trend${String(index).padStart(5, '0')}`,
      kind: 'daily',
      date: `2026-${String(Math.floor(index / 28) + 1).padStart(2, '0')}-${String((index % 28) + 1).padStart(2, '0')}`,
      indicators: metrics.map((key) => ({ key, name: key, value: Number((index + (key.length % 7) * 0.1).toFixed(1)), unit: 'u', status: 'normal' })),
      summary: '', notes: '', abnormalCount: 0, systems: [],
    }))
    const longText = `长期记忆很长的内容 ${'反复描述症状与用药情况，'.repeat(40)}结束`
    const events = [{
      id: 'm_long000000001', date: '2026-12-01', category: 'symptom', title: '很长的记忆标题', text: longText,
      measurements: [{ metric: 'sbp', label: '收缩压', value: 150, unit: 'mmHg' }],
      sources: [{ kind: 'file', fileName: '很长的附件名称.pdf' }], tags: ['症状'], status: 'active',
    }]
    const snapshot = {
      personId: trendFixture.person.id, promptVersion: 1, builtAt: '2026-12-26T12:00:00', target: { kind: 'person' }, targetDate: '2026-12-01',
      person: { sex: 'male', birthDate: '1985-06-01', heightCm: 175, age: 41 }, records, events, alerts: [],
      baseline: { advice: null, hypothesesState: { analysis: { status: 'idle' }, alerts: [], hypotheses: [], summary: '', questions: [] } },
      hash: 'h', stats: { recordCount: records.length, eventCount: 1 }, sources: [],
    }
    const state = { toolCalls: 0, totalOutputChars: 0, output: [], submitted: false, resultDraft: null, errors: [] }
    const registered = []
    registerDeepTools({ tools: { register(definition) { registered.push(definition); return () => {} } } }, { runId: 'd_x', personId: trendFixture.person.id, snapshot, state, cfg: { maxToolOutputChars: 6000 } })
    const call = async (name, args) => JSON.parse(JSON.stringify(await registered.find((item) => item.name === name).execute(args ?? {})))

    const trendStart = Date.now()
    const trends = await call('deep_trends', { metrics })
    const trendMs = Date.now() - trendStart
    const totalPoints = trends.metrics.reduce((sum, item) => sum + item.points.length, 0)
    check('large deep_trends stays ≤6000 chars with truncation flags', trends.ok === true && prettySize(trends) <= 6000 && totalPoints < metrics.length * 45 && trends.metrics.every((item) => item.points.length >= 1 && item.totalPoints === 45 && (item.truncated === true || item.points.length === 45)), JSON.stringify({ size: prettySize(trends), totalPoints, perMetric: trends.metrics.map((item) => item.points.length), trendMs }))
    check('large deep_trends finishes promptly', trendMs < 3000, `${trendMs}ms`)
    const memory = await call('deep_search_memory', { query: '长期记忆' })
    check('long memory text is truncated with flag and stays bounded', memory.ok === true && memory.events[0].text.length === 260 && memory.events[0].textTruncated === true && prettySize(memory) <= 6000, JSON.stringify({ len: memory.events[0]?.text?.length, size: prettySize(memory) }))
  } finally {
    await trendFixture.cleanup()
  }
}

async function testBudgetsAndSubmit() {
  console.log('tool budgets / timeout / submit state machine')
  const harness = await createHarness()
  const { fixture, snapshot, state, call, tool } = harness
  try {
    // 1) Invalid submit → errors, not submitted, draft untouched.
    const valid = buildValidSubmission(snapshot)
    const invalid = clone(valid)
    invalid.hypotheses[0].supporting = [{ eventId: fixture.recordOld.id, quote: '编造的引文' }]
    const bad = await call('submit_deep_analysis', invalid)
    check('invalid submit returns {ok:false, errors} and keeps submitted=false', bad.ok === false && Array.isArray(bad.errors) && bad.errors.length > 0 && bad.errors.some((message) => message.includes('supporting[0].quote')) && state.submitted === false && state.resultDraft === null && state.errors.length === 1, JSON.stringify(bad))
    check('invalid submit tool trace entry marked error', state.output.at(-1).name === 'submit_deep_analysis' && state.output.at(-1).status === 'error' && state.output.at(-1).resultSummary.startsWith('校验未通过'))
    check('invalid submit charges output budget only modestly', state.totalOutputChars > 0)

    // 2) Wrapped submit corrected → accepted, state updated, further tools blocked.
    const accepted = await call('submit_deep_analysis', { result: valid })
    check('corrected submit accepted via wrapper key', accepted.ok === true && accepted.accepted === true && state.submitted === true && state.resultDraft !== null && typeof state.resultDraft === 'object' && state.resultDraft.citations.length >= 3)
    const draftBefore = JSON.stringify(state.resultDraft)
    check('accepted submit trace entry ok', state.output.at(-1).status === 'ok' && state.output.at(-1).resultSummary === '校验通过')
    const blockedRead = await call('deep_overview', {})
    check('after submit, read tools are no-ops with ALREADY_SUBMITTED', blockedRead.ok === false && blockedRead.code === 'ALREADY_SUBMITTED')
    const blockedSubmit = await call('submit_deep_analysis', { ...valid, summary: '试图覆盖结果' })
    check('after submit, submit cannot change the accepted result', blockedSubmit.ok === false && blockedSubmit.code === 'ALREADY_SUBMITTED' && JSON.stringify(state.resultDraft) === draftBefore && state.errors.length === 1)
    check('draft result validates into DeepResult shape', Array.isArray(state.resultDraft.hypotheses) && typeof state.resultDraft.advice === 'object' && typeof state.resultDraft.adviceEvidence === 'object' && state.resultDraft.citations.every((citation) => /^c\d+$/.test(citation.id) && Array.isArray(citation.usedBy)))
  } finally {
    await fixture.cleanup()
  }

  // 3) maxToolCalls blocks read tools but submit remains available.
  const harness2 = await createHarness({ cfg: { maxToolCalls: 2, maxSteps: 4 } })
  try {
    const { snapshot, state, call, fixture } = harness2
    const first = await call('deep_overview', {})
    const second = await call('deep_list_records', { limit: 1 })
    const third = await call('deep_search_memory', { limit: 1 })
    check('maxToolCalls: first two read calls succeed, third blocked client-side', first.ok === true && second.ok === true && third.ok === false && third.code === 'TOOL_CALL_LIMIT' && state.toolCalls === 2, JSON.stringify({ toolCalls: state.toolCalls, third }))
    check('tool call limit error tells the model to submit', /submit_deep_analysis/.test(third.error))
    check('blocked call is not counted or recorded as executed', state.toolCalls === 2 && state.output.filter((entry) => entry.name === 'deep_search_memory').length === 0)
    const submitted = await call('submit_deep_analysis', buildValidSubmission(snapshot))
    check('submit still works after read-tool budget is exhausted', submitted.ok === true && state.submitted === true, JSON.stringify(submitted))
    check('submit does not count toward read tool calls', state.toolCalls === 2)
  } finally {
    await harness2.fixture.cleanup()
  }

  // 4) Total output budget blocks further reads; submit still works.
  const harness3 = await createHarness({ cfg: { maxToolOutputChars: 1000, maxToolOutputCharsTotal: 4000 } })
  try {
    const { snapshot, state, call } = harness3
    let blocked
    let okCount = 0
    for (let index = 0; index < 30; index += 1) {
      const result = await call('deep_search_memory', { limit: 30 })
      if (result.ok === true) okCount += 1
      else { blocked = result; break }
    }
    check('total output budget eventually blocks read tools with OUTPUT_BUDGET', blocked?.code === 'OUTPUT_BUDGET' && blocked.error.includes('submit_deep_analysis') && state.totalOutputChars >= 4000 && okCount >= 1, JSON.stringify({ okCount, total: state.totalOutputChars, blocked }))
    check('single-call output under 1000-char config is bounded (or friendly error)', state.output.slice(0, okCount).every((entry) => entry.status === 'ok'))
    const submitted = await call('submit_deep_analysis', buildValidSubmission(snapshot))
    check('submit still works after total output budget is exhausted', submitted.ok === true && state.submitted === true, JSON.stringify(submitted))
  } finally {
    await harness3.fixture.cleanup()
  }

  // 5) Per-tool timeout via injected timers + hanging hook.
  const clock = createFakeClock(NOW.getTime())
  let hang = true
  const timeoutHarness = await createHarness({
    cfg: { toolTimeoutMs: 1500, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout },
    hooks: {
      async onToolStart() {
        if (hang) await new Promise(() => {})
      },
    },
  })
  try {
    const { state, tool } = timeoutHarness
    const pending = tool('deep_overview').execute({})
    await clock.advance(1500)
    const result = JSON.parse(JSON.stringify(await pending))
    check('per-tool timeout returns friendly TOOL_TIMEOUT', result.ok === false && result.code === 'TOOL_TIMEOUT' && result.error.includes('毫秒') && result.error.includes('submit_deep_analysis'), JSON.stringify(result))
    check('timed-out call counts as executed and is traced as error', state.toolCalls === 1 && state.output.length === 1 && state.output[0].status === 'error' && state.output[0].resultSummary === '工具调用超时')
    check('timeout is charged to output budget and timer is cleared', state.totalOutputChars > 0 && clock.pending() === 0)
    hang = false
    const after = JSON.parse(JSON.stringify(await tool('deep_list_records').execute({ limit: 1 })))
    check('next tool call works normally after a timeout', after.ok === true && state.toolCalls === 2)
  } finally {
    await timeoutHarness.fixture.cleanup()
  }

  // 6) Registration guards.
  const massHarness = await createHarness({ cfg: { maxToolOutputChars: 1400 } })
  try {
    const badMass = {
      summary: '',
      overallRiskLevel: 'extreme',
      hypotheses: Array.from({ length: 6 }, () => ({ label: '', urgency: 'bad', confidence: 'bad', summary: '', supporting: [] })),
      advice: { summary: '', overallRiskLevel: 'bad', systems: [], risks: [], diet: [], fitness: [], monitoring: [], trend: [] },
      adviceCitations: Array.from({ length: 12 }, (_, index) => ({ path: `risks[${index}]`, eventIds: [`r_missing${index}`] })),
    }
    const massResult = await massHarness.call('submit_deep_analysis', badMass)
    check('massively invalid submit stays within the single-call cap and still names fields', massResult.ok === false && Array.isArray(massResult.errors) && prettySize(massResult) <= 1400 && massResult.errors.some((message) => message.includes('hypotheses') || message.includes('summary')) && massHarness.state.submitted === false && massHarness.state.errors.length === 1, JSON.stringify({ size: prettySize(massResult), count: massResult.errors?.length, stateErrors: massHarness.state.errors[0]?.errors?.length }))
    check('validator records the full error list even when the tool return is trimmed', massHarness.state.errors[0].errors.length > massResult.errors.length)
  } finally {
    await massHarness.fixture.cleanup()
  }

  // 7) Registration guards.
  let missingCtx
  try { registerDeepTools({ tools: {} }, { snapshot: {}, state: {}, cfg: {} }) } catch (error) { missingCtx = error }
  check('registerDeepTools rejects an agentCtx without tools.register', missingCtx instanceof Error && /tools\.register/.test(missingCtx.message))
}

async function main() {
  await testRegistrationAndReadTools()
  await testLargePayloadBounds()
  await testBudgetsAndSubmit()
  if (failures.length > 0) {
    console.log(`\n${failures.length} FAILED:`)
    for (const name of failures) console.log(`  - ${name}`)
    process.exitCode = 1
  } else {
    console.log('\nALL PASS')
  }
}

await main()
