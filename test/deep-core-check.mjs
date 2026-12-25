/**
 * Deep-analysis core checks (no Agent runtime):
 *   - computeDeepSuggestion rules
 *   - snapshot de-identification, target cutoff, hash stability/recomputation
 *   - submission validation (structure, evidence ids/quotes, coverage, wording,
 *     normalization into citations/adviceEvidence/usedBy)
 *   - DeepAnalysisStore lifecycle, retention, interrupted recovery, retention
 *     pruning and evidence purge
 *
 * Run: node test/deep-core-check.mjs
 */
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { computeDeepSuggestion } from '../host/deep-analysis.js'
import {
  buildDeepSnapshot,
  computeEvidenceHash,
  computeCurrentEvidenceHash,
  snapshotEvidenceMap,
  canonicalJson,
  normalizeQuoteForMatch,
} from '../host/deep-snapshot.js'
import { validateDeepSubmission } from '../host/deep-validate.js'
import { DeepAnalysisStore, referencesEvidence, newAnalysisId } from '../host/deep-store.js'
import { seedDeepFixture, createInferenceStub, buildValidSubmission } from './deep-fake-agents.mjs'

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
const hasError = (validation, needle) => validation.ok === false && validation.errors.some((message) => message.includes(needle))
const errorsText = (validation) => (validation.ok === false ? validation.errors.join(' | ') : 'ok')

/* ====================================================================== */
/* 1. computeDeepSuggestion                                                */
/* ====================================================================== */
function testSuggestion() {
  console.log('computeDeepSuggestion')
  const empty = computeDeepSuggestion({ hypothesesState: { hypotheses: [] }, records: [], events: [] })
  check('no hypotheses → not recommended', empty.recommended === false && eq(empty.reasons, []))

  const conflict = computeDeepSuggestion({
    hypothesesState: { hypotheses: [{ label: 'A', urgency: 'self-monitor', confidence: 'moderate', contradicting: [{ id: 'r_1' }] }] },
    records: [], events: [],
  })
  check('contradicting evidence → conflict reason with detail', conflict.recommended === true && conflict.reasons.length === 1 && conflict.reasons[0].code === 'conflict' && conflict.reasons[0].detail === '1 条假设有反证', JSON.stringify(conflict))

  const twoUrgent = computeDeepSuggestion({
    hypothesesState: { hypotheses: [
      { label: 'A', urgency: 'urgent', confidence: 'moderate', missingInfo: [] },
      { label: 'B', urgency: 'urgent', confidence: 'high', missingInfo: [] },
      { label: 'C', urgency: 'see-doctor', confidence: 'high', missingInfo: [] },
    ] },
    records: [], events: [],
  })
  check('≥2 urgent with non-low confidence → multiple_urgent', twoUrgent.recommended === true && eq(twoUrgent.reasons.map((item) => item.code), ['multiple_urgent']) && twoUrgent.reasons[0].label === '2 条需尽快评估', JSON.stringify(twoUrgent))

  const oneUrgent = computeDeepSuggestion({
    hypothesesState: { hypotheses: [
      { label: 'A', urgency: 'urgent', confidence: 'moderate', missingInfo: [] },
      { label: 'B', urgency: 'see-doctor', confidence: 'high', missingInfo: [] },
    ] },
    records: [], events: [],
  })
  check('one urgent + see-doctor → not recommended (no upgrade)', oneUrgent.recommended === false, JSON.stringify(oneUrgent))

  const lowUrgent = computeDeepSuggestion({
    hypothesesState: { hypotheses: [
      { label: 'A', urgency: 'urgent', confidence: 'low', missingInfo: [] },
      { label: 'B', urgency: 'urgent', confidence: 'low', missingInfo: [] },
    ] },
    records: [], events: [],
  })
  check('urgent with low confidence → low_confidence_urgent only', eq(lowUrgent.reasons.map((item) => item.code), ['low_confidence_urgent']), JSON.stringify(lowUrgent))

  const insufficientNoUnexplored = computeDeepSuggestion({
    hypothesesState: { hypotheses: [{ label: 'A', urgency: 'insufficient', confidence: 'low', missingInfo: ['缺家族史'] }] },
    records: [{ id: 'r_1', summary: 'x', rawText: '', notes: '' }],
    events: [{ id: 'm_1' }],
  })
  check('insufficient without unexplored material → no reason', insufficientNoUnexplored.recommended === false, JSON.stringify(insufficientNoUnexplored))

  const insufficientNotes = computeDeepSuggestion({
    hypothesesState: { hypotheses: [{ label: 'A', urgency: 'self-monitor', confidence: 'moderate', missingInfo: ['缺家族史'] }] },
    records: [{ id: 'r_1', notes: '有一条备注' }],
    events: [],
  })
  check('missingInfo + record notes → insufficient reason', eq(insufficientNotes.reasons.map((item) => item.code), ['insufficient']), JSON.stringify(insufficientNotes))

  const insufficientManyRecords = computeDeepSuggestion({
    hypothesesState: { hypotheses: [{ label: 'A', urgency: 'insufficient', confidence: 'low', missingInfo: [] }] },
    records: Array.from({ length: 13 }, (_, index) => ({ id: `r_${index}`, rawText: '', notes: '' })),
    events: [],
  })
  check('insufficient + >12 records → insufficient reason', eq(insufficientManyRecords.reasons.map((item) => item.code), ['insufficient']), JSON.stringify(insufficientManyRecords))

  const insufficientManyEvents = computeDeepSuggestion({
    hypothesesState: { hypotheses: [{ label: 'A', urgency: 'insufficient', confidence: 'low', missingInfo: [] }] },
    records: [],
    events: Array.from({ length: 46 }, (_, index) => ({ id: `m_${index}` })),
  })
  check('insufficient + >45 events → insufficient reason', eq(insufficientManyEvents.reasons.map((item) => item.code), ['insufficient']), JSON.stringify(insufficientManyEvents))

  const emergencyOnly = computeDeepSuggestion({
    hypothesesState: { hypotheses: [
      { label: 'A', urgency: 'emergency', confidence: 'high', missingInfo: [] },
      { label: 'B', urgency: 'self-monitor', confidence: 'moderate', missingInfo: [] },
    ] },
    records: [], events: [], alerts: [{ severity: 'emergency', title: '胸痛' }],
  })
  check('emergency alert/hypothesis does not by itself recommend deep analysis', emergencyOnly.recommended === false, JSON.stringify(emergencyOnly))

  const allFour = computeDeepSuggestion({
    hypothesesState: { hypotheses: [
      { label: 'A', urgency: 'urgent', confidence: 'moderate', contradicting: [{ id: 'r_1' }], missingInfo: [] },
      { label: 'B', urgency: 'urgent', confidence: 'high', missingInfo: [] },
      { label: 'C', urgency: 'urgent', confidence: 'low', missingInfo: [] },
      { label: 'D', urgency: 'insufficient', confidence: 'low', missingInfo: [] },
    ] },
    records: [{ id: 'r_1', rawText: '原文', notes: '' }],
    events: [],
  })
  check('reasons sliced to top 3 in priority order', eq(allFour.reasons.map((item) => item.code), ['conflict', 'multiple_urgent', 'insufficient']), JSON.stringify(allFour))
}

/* ====================================================================== */
/* 2. Snapshot, de-identification, hash                                    */
/* ====================================================================== */
async function testSnapshot() {
  console.log('snapshot / de-identification / hash')
  const fixture = await seedDeepFixture()
  try {
    const { store, memory, person, recordOld, recordNew, eventOne, eventTwo, eventThree } = fixture
    const inference = createInferenceStub({
      hypotheses: [{ id: 'h_1', label: '王小明 的血脂方向', urgency: 'see-doctor', confidence: 'moderate', supporting: [{ id: recordOld.id, quote: 'LDL-C 3.8 mmol/L' }], contradicting: [], missingInfo: [] }],
      summary: '王小明 的血脂偏高',
    })
    await store.saveAdvice(person.id, {
      id: 'a_0000000001', recordId: recordNew.id, recordDate: recordNew.date, createdAt: '2026-12-20T10:00:00',
      summary: '王小明 血脂较前下降', overallRiskLevel: 'medium',
      systems: [], risks: [], diet: [], fitness: [], monitoring: [], trend: [],
    })
    const now = new Date('2026-12-26T12:00:00')
    const liveHashBefore = await computeCurrentEvidenceHash({ store, memory, personId: person.id })
    const snapshot = await buildDeepSnapshot({ store, memory, inference, personId: person.id, target: { kind: 'person' }, now })

    check('snapshot hash is 64-char sha256 and equals live recomputation', /^[0-9a-f]{64}$/.test(snapshot.hash) && snapshot.hash === liveHashBefore)
    check('person target includes all records and events', snapshot.records.length === 3 && snapshot.events.length === 3 && snapshot.stats.recordCount === 3 && snapshot.stats.eventCount === 3)
    check('snapshot person keeps sex/birthDate/heightCm/age, omits name', snapshot.person.sex === 'male' && snapshot.person.birthDate === '1985-06-01' && snapshot.person.heightCm === 175 && snapshot.person.age === 41 && snapshot.person.name === undefined, JSON.stringify(snapshot.person))
    check('snapshot targetDate = latest record date', snapshot.targetDate === '2026-12-21' && snapshot.cutoffDate === undefined)
    const serialized = JSON.stringify(snapshot)
    check('real name scrubbed from the entire model-visible snapshot', !serialized.includes('王小明') && serialized.includes('成员'))
    check('record rawText/notes/summary/source scrubbed', snapshot.records.some((record) => record.id === recordOld.id && record.rawText.includes('成员') && !record.rawText.includes('王小明') && !JSON.stringify(record.source).includes('王小明')))
    check('memory text/title/source scrubbed', snapshot.events.every((event) => !JSON.stringify(event).includes('王小明')))
    check('baseline advice and hypotheses state scrubbed', JSON.stringify(snapshot.baseline).includes('成员') && !JSON.stringify(snapshot.baseline).includes('王小明'))
    check('sources list covers records + memories with labels', snapshot.sources.length === 6 && snapshot.sources.some((item) => item.id === recordOld.id && item.kind === 'record' && item.label === '体检记录 2026-11-01') && snapshot.sources.some((item) => item.id === eventOne.id && item.kind === 'memory' && item.label.includes('夜间胸闷')))
    check('deterministic alerts evaluated from scrubbed data', Array.isArray(snapshot.alerts) && snapshot.alerts.some((alert) => alert.id === 'al_chest') === false)
    check('prompt version is 1', snapshot.promptVersion === 1)

    // Evidence map quoteSource matches scrubbed model-visible data.
    const evidence = snapshotEvidenceMap(snapshot)
    check('evidence map has records + memories', evidence.size === 6 && evidence.get(recordOld.id).kind === 'record' && evidence.get(eventOne.id).kind === 'memory')
    check('evidence quoteSource is de-identified and contains rawText', evidence.get(recordOld.id).quoteSource.includes('LDL-C 3.8 mmol/L') && !evidence.get(recordOld.id).quoteSource.includes('王小明'))

    // Hash is stable across name/advice/baseline changes.
    const hashBefore = snapshot.hash
    await store.updatePerson(person.id, { name: '李四', heightCm: 175 })
    check('renaming member does not change evidence hash', await computeCurrentEvidenceHash({ store, memory, personId: person.id }) === hashBefore)
    await store.updatePerson(person.id, { name: '王小明', heightCm: 175 })
    await store.saveAdvice(person.id, {
      id: 'a_0000000002', recordId: recordNew.id, recordDate: recordNew.date, createdAt: '2026-12-21T10:00:00',
      summary: '更新后的快速建议', overallRiskLevel: 'high', systems: [], risks: [], diet: [], fitness: [], monitoring: [], trend: [],
    })
    const inference2 = createInferenceStub({ hypotheses: [{ label: '全新的快速假设', urgency: 'urgent', confidence: 'high', supporting: [], contradicting: [], missingInfo: [] }] })
    const snapshotAfterAdvice = await buildDeepSnapshot({ store, memory, inference: inference2, personId: person.id, target: { kind: 'person' }, now })
    check('fast advice/hypotheses updates never change evidence hash', snapshotAfterAdvice.hash === hashBefore)

    // Hash changes when evidence changes.
    await memory.updateEvent(person.id, eventOne.id, { text: '成员 昨晚夜间胸闷加重，持续约 20 分钟。' })
    const liveAfterMemory = await computeCurrentEvidenceHash({ store, memory, personId: person.id })
    check('editing a memory event changes live evidence hash', liveAfterMemory !== hashBefore)
    const { record: addedRecord } = await store.addRecord(person.id, { kind: 'daily', date: '2026-12-23', indicators: [{ name: '体重', value: 78.1, unit: 'kg' }] })
    const liveAfterRecord = await computeCurrentEvidenceHash({ store, memory, personId: person.id })
    check('adding a record changes live evidence hash', liveAfterRecord !== liveAfterMemory)
    await store.deleteRecord(person.id, addedRecord.id)
    check('deleting the added record restores the previous hash', await computeCurrentEvidenceHash({ store, memory, personId: person.id }) === liveAfterMemory)

    // Target-record cutoff.
    const oldSnap = await buildDeepSnapshot({ store, memory, inference, personId: person.id, target: { kind: 'record', recordId: recordOld.id }, now })
    check('record target keeps only records ≤ target date', oldSnap.records.length === 1 && oldSnap.records[0].id === recordOld.id && oldSnap.cutoffDate === '2026-11-01' && oldSnap.targetDate === '2026-11-01', JSON.stringify(oldSnap.records.map((item) => item.id)))
    check('record target keeps only memory events ≤ target date', oldSnap.events.length === 0, JSON.stringify(oldSnap.events.map((item) => item.id)))
    check('record-target hash equals live recomputation with cutoff', oldSnap.hash === await computeCurrentEvidenceHash({ store, memory, personId: person.id, cutoffDate: '2026-11-01' }))
    const newSnap = await buildDeepSnapshot({ store, memory, inference, personId: person.id, target: { kind: 'record', recordId: recordNew.id }, now })
    check('later record target includes old + new records, excludes future daily', newSnap.records.map((item) => item.id).sort().join(',') === [recordOld.id, recordNew.id].sort().join(',') && newSnap.events.map((item) => item.id).sort().join(',') === [eventOne.id, eventTwo.id].sort().join(','), JSON.stringify({ records: newSnap.records.map((item) => item.id), events: newSnap.events.map((item) => item.id) }))
    check('later record-target hash equals live recomputation with cutoff', newSnap.hash === await computeCurrentEvidenceHash({ store, memory, personId: person.id, cutoffDate: '2026-12-20' }))
    check('record-target baseline uses the target record advice', newSnap.baseline.advice?.recordDate === '2026-12-20')
    const oldSnapAdvice = oldSnap.baseline.advice
    check('old record target does not leak newer advice into baseline', oldSnapAdvice === null || oldSnapAdvice === undefined || oldSnapAdvice.recordDate <= '2026-11-01', JSON.stringify(oldSnapAdvice))

    let badTarget
    try { await buildDeepSnapshot({ store, memory, inference, personId: person.id, target: { kind: 'record', recordId: 'r_doesnotexist' }, now }) } catch (error) { badTarget = error }
    check('missing target record → 400', badTarget?.statusCode === 400)

    // Canonical hash: key order / array order independent.
    const p = { sex: 'female', birthDate: '1990-01-02', heightCm: 165 }
    const r1 = { id: 'r_a', date: '2026-01-01', kind: 'checkup', indicators: [{ value: 1, name: 'x', unit: 'u' }], summary: 's', notes: 'n', rawText: 'raw', source: { reportPath: 'reports/a.pdf', mime: 'application/pdf' } }
    const r2 = { id: 'r_b', date: '2026-01-03', kind: 'daily', indicators: [], summary: '', notes: '', rawText: '' }
    const e1 = { id: 'm_a', date: '2026-01-02', category: 'symptom', title: 't', text: 'x', measurements: [{ value: 2, label: 'bp' }], status: 'active', updatedAt: '2026-01-02T10:00:00' }
    const reordered = { source: { mime: 'application/pdf', reportPath: 'reports/a.pdf' }, rawText: 'raw', notes: 'n', summary: 's', indicators: [{ unit: 'u', name: 'x', value: 1 }], kind: 'checkup', date: '2026-01-01', id: 'r_a' }
    const hashA = computeEvidenceHash({ person: p, records: [r1, r2], events: [e1] })
    const hashB = computeEvidenceHash({ person: { heightCm: 165, birthDate: '1990-01-02', sex: 'female' }, records: [r2, reordered], events: [e1] })
    check('evidence hash independent of object key order and record array order', hashA === hashB)
    check('evidence hash equals sha256(canonicalJson(selected fields))', hashA === createHash('sha256').update(canonicalJson({
      person: { sex: 'female', birthDate: '1990-01-02', heightCm: 165 },
      records: [
        { id: 'r_a', date: '2026-01-01', kind: 'checkup', indicators: [{ value: 1, name: 'x', unit: 'u' }], notes: 'n', summary: 's', rawText: 'raw', source: { reportPath: 'reports/a.pdf' } },
        { id: 'r_b', date: '2026-01-03', kind: 'daily', indicators: [], notes: '', summary: '', rawText: '', source: { reportPath: null } },
      ],
      events: [{ id: 'm_a', date: '2026-01-02', category: 'symptom', title: 't', text: 'x', measurements: [{ value: 2, label: 'bp' }], status: 'active', updatedAt: '2026-01-02T10:00:00' }],
    })).digest('hex'))
    check('record source.reportPath participates in hash; source.mime does not', computeEvidenceHash({ person: p, records: [{ ...r1, source: { reportPath: 'reports/b.pdf' } }], events: [] }) !== computeEvidenceHash({ person: p, records: [r1], events: [] }) && computeEvidenceHash({ person: p, records: [{ ...r1, source: { reportPath: 'reports/a.pdf', mime: 'other' } }], events: [] }) === computeEvidenceHash({ person: p, records: [r1], events: [] }))
    check('deleted memory events excluded from hash', computeEvidenceHash({ person: p, records: [], events: [{ ...e1, status: 'deleted' }] }) === computeEvidenceHash({ person: p, records: [], events: [] }))
    check('normalizeQuoteForMatch unifies width, quotes, dashes and whitespace', normalizeQuoteForMatch('  ＬＤＬ-C： 3.8  mmol/L–偏高  ') === normalizeQuoteForMatch('LDL-C: 3.8 mmol/L-偏高'), JSON.stringify([normalizeQuoteForMatch('  ＬＤＬ-C： 3.8  mmol/L–偏高  '), normalizeQuoteForMatch('LDL-C: 3.8 mmol/L-偏高')]))
  } finally {
    await fixture.cleanup()
  }
}

/* ====================================================================== */
/* 3. Submission validation                                                */
/* ====================================================================== */
async function testValidation() {
  console.log('submission validation / normalization')
  const fixture = await seedDeepFixture()
  try {
    const inference = createInferenceStub({
      hypotheses: [{ id: 'h_1', label: '快速方向', urgency: 'see-doctor', confidence: 'moderate', supporting: [{ id: fixture.recordOld.id, quote: 'LDL-C 3.8 mmol/L' }], contradicting: [], missingInfo: [] }],
    })
    const snapshot = await buildDeepSnapshot({ store: fixture.store, memory: fixture.memory, inference, personId: fixture.person.id, target: { kind: 'person' } })
    const base = buildValidSubmission(snapshot)
    const valid = validateDeepSubmission(base, snapshot, { now: '2026-12-26T12:30:00', model: 'deepseek/model-x' })
    check('valid submission accepted', valid.ok === true, errorsText(valid))
    if (valid.ok) {
      const result = valid.result
      check('result keeps summary/overallRiskLevel/hypotheses/advice', result.summary === base.summary && result.overallRiskLevel === 'medium' && result.hypotheses.length === 1 && result.advice.diet.length === 3)
      const hypothesis = result.hypotheses[0]
      check('hypothesis gets dh_ id, status new, timestamps and model', /^dh_[0-9a-z]{8,32}$/.test(hypothesis.id) && hypothesis.status === 'new' && hypothesis.createdAt === '2026-12-26T12:30:00' && hypothesis.updatedAt === hypothesis.createdAt && hypothesis.generatedAt === hypothesis.createdAt && hypothesis.model === 'deepseek/model-x')
      check('supporting evidence resolved with date/label/kind/quote', hypothesis.supporting.length === 2 && hypothesis.supporting[0].eventId === fixture.recordOld.id && hypothesis.supporting[0].kind === 'record' && hypothesis.supporting[0].date === '2026-11-01' && hypothesis.supporting[0].label === '体检记录 2026-11-01' && hypothesis.supporting[0].quote === 'LDL-C 3.8 mmol/L')
      check('memory supporting evidence labelled with category/title', hypothesis.supporting[1].kind === 'memory' && hypothesis.supporting[1].label.includes('夜间胸闷') && hypothesis.supporting[1].date === '2026-11-02')
      check('citations get c1.. ids and usedBy', result.citations.length >= 3 && result.citations[0].id === 'c1' && result.citations.every((citation, index) => citation.id === `c${index + 1}`) && result.citations.some((citation) => citation.eventId === fixture.recordOld.id && citation.usedBy.includes('H1') && citation.usedBy.includes('advice.risks.0') && citation.usedBy.includes('advice.systems.0')))
      check('adviceEvidence maps dot paths to citation ids', eq(result.adviceEvidence['risks.0'], [result.citations.find((citation) => citation.eventId === fixture.recordOld.id).id]) && eq(result.adviceEvidence['systems.0'], [result.citations.find((citation) => citation.eventId === fixture.recordOld.id).id]) && Array.isArray(result.adviceEvidence['trend.0']), JSON.stringify(result.adviceEvidence))
      check('advice normalizes to the existing Advice shape', ['summary', 'overallRiskLevel', 'systems', 'risks', 'diet', 'fitness', 'monitoring', 'trend'].every((key) => key in result.advice) && result.advice.systems[0].system === '脂蛋白结构与脂质转运系统' && result.advice.risks[0].level === 'medium')
      check('advice citation for a normal system is allowed but not required', (() => {
        const extended = clone(base)
        extended.adviceCitations.push({ path: 'systems[1]', eventIds: [fixture.recordNew.id] })
        const checked = validateDeepSubmission(extended, snapshot)
        return checked.ok === true && Array.isArray(checked.result.adviceEvidence['systems.1']) && checked.result.adviceEvidence['systems.1'].length === 1
      })())
      check('whitespace-normalized quote matches and is stored collapsed', (() => {
        const spaced = clone(base)
        spaced.hypotheses[0].supporting[0].quote = '  LDL-C    3.8   mmol/L  '
        const checked = validateDeepSubmission(spaced, snapshot)
        return checked.ok === true && checked.result.hypotheses[0].supporting[0].quote === 'LDL-C 3.8 mmol/L' && checked.result.citations.some((citation) => citation.quote === 'LDL-C 3.8 mmol/L')
      })())
      check('evidence citation can reference an event from quoteSource notes', (() => {
        const fromNotes = clone(base)
        fromNotes.hypotheses[0].supporting[0].quote = '自述偶有胸闷'
        const checked = validateDeepSubmission(fromNotes, snapshot)
        return checked.ok === true && checked.result.hypotheses[0].supporting[0].quote === '自述偶有胸闷'
      })())
    }

    // Structural failures.
    check('non-object submission rejected', validateDeepSubmission(null, snapshot).ok === false && validateDeepSubmission([], snapshot).ok === false)
    check('empty summary rejected with field path', hasError(validateDeepSubmission({ ...base, summary: '   ' }, snapshot), 'summary 不能为空'))
    check('overlong summary rejected', hasError(validateDeepSubmission({ ...base, summary: '长'.repeat(501) }, snapshot), 'summary 超过 500 字'))
    check('invalid overallRiskLevel rejected', hasError(validateDeepSubmission({ ...base, overallRiskLevel: 'severe' }, snapshot), 'overallRiskLevel 必须为 high、medium 或 low'))
    check('empty hypotheses rejected', hasError(validateDeepSubmission({ ...base, hypotheses: [] }, snapshot), 'hypotheses 必须为 1–6 条'))
    check('more than 6 hypotheses rejected', hasError(validateDeepSubmission({ ...base, hypotheses: Array.from({ length: 7 }, () => clone(base.hypotheses[0])) }, snapshot), 'hypotheses 必须为 1–6 条'))
    check('duplicate hypothesis labels rejected', (() => {
      const second = clone(base.hypotheses[0])
      second.label = `${second.label} `
      return hasError(validateDeepSubmission({ ...base, hypotheses: [base.hypotheses[0], second] }, snapshot), '与 hypotheses[0].label 重复')
    })())
    check('missing supporting evidence rejected', hasError(validateDeepSubmission({ ...base, hypotheses: [{ ...base.hypotheses[0], supporting: [] }] }, snapshot), 'hypotheses[0].supporting 至少需要 1 条有效证据'))
    check('supporting with unknown eventId rejected with path', hasError(validateDeepSubmission({ ...base, hypotheses: [{ ...base.hypotheses[0], supporting: [{ eventId: 'r_unknown000', quote: 'LDL-C 3.8 mmol/L' }] }] }, snapshot), 'hypotheses[0].supporting[0].eventId 不在本次证据快照中'))
    check('supporting with empty quote rejected', hasError(validateDeepSubmission({ ...base, hypotheses: [{ ...base.hypotheses[0], supporting: [{ eventId: fixture.recordOld.id, quote: '  ' }] }] }, snapshot), 'hypotheses[0].supporting[0].quote 不能为空'))
    check('bad quote rejected without silent replacement', (() => {
      const bad = clone(base)
      bad.hypotheses[0].supporting[0].quote = 'LDL-C 已经高到必须吃药'
      const checked = validateDeepSubmission(bad, snapshot)
      return checked.ok === false && checked.errors.some((message) => message.includes('hypotheses[0].supporting[0].quote 无法在证据')) && checked.errors.some((message) => message.includes(fixture.recordOld.id))
    })())
    check('quote from another event rejected', hasError(validateDeepSubmission({ ...base, hypotheses: [{ ...base.hypotheses[0], supporting: [{ eventId: fixture.recordOld.id, quote: '夜间胸闷' }] }] }, snapshot), '无法在证据'))
    check('overlong quote rejected', hasError(validateDeepSubmission({ ...base, hypotheses: [{ ...base.hypotheses[0], supporting: [{ eventId: fixture.recordOld.id, quote: 'LDL-C 3.8 mmol/L'.padEnd(210, '。') }] }] }, snapshot), 'quote 超过 200 字'))
    check('same evidence in supporting and contradicting rejected', (() => {
      const bad = clone(base)
      bad.hypotheses[0].contradicting = [{ eventId: fixture.recordOld.id, quote: 'LDL-C 3.8 mmol/L' }]
      const checked = validateDeepSubmission(bad, snapshot)
      return checked.ok === false && checked.errors.some((message) => message.includes('同一条证据不能同时作为支持和反证'))
    })())
    check('invalid urgency rejected', hasError(validateDeepSubmission({ ...base, hypotheses: [{ ...base.hypotheses[0], urgency: 'critical' }] }, snapshot), 'hypotheses[0].urgency 必须为'))
    check('invalid confidence rejected', hasError(validateDeepSubmission({ ...base, hypotheses: [{ ...base.hypotheses[0], confidence: 'certain' }] }, snapshot), 'hypotheses[0].confidence 必须为'))
    check('insufficient without missingInfo rejected', hasError(validateDeepSubmission({ ...base, hypotheses: [{ ...base.hypotheses[0], urgency: 'insufficient', confidence: 'low', missingInfo: [] }] }, snapshot), 'hypotheses[0].missingInfo'))
    check('invalid nextSteps type rejected', hasError(validateDeepSubmission({ ...base, hypotheses: [{ ...base.hypotheses[0], nextSteps: [{ type: 'surgery', text: '手术' }] }] }, snapshot), 'hypotheses[0].nextSteps[0].type 必须为'))
    check('nextSteps non-object rejected', hasError(validateDeepSubmission({ ...base, hypotheses: [{ ...base.hypotheses[0], nextSteps: ['多喝水'] }] }, snapshot), 'hypotheses[0].nextSteps[0] 必须是'))

    // Diagnostic wording.
    check('diagnostic wording in hypothesis label rejected', (() => {
      const bad = clone(base)
      bad.hypotheses[0].label = '确诊为糖尿病'
      const checked = validateDeepSubmission(bad, snapshot)
      return checked.ok === false && checked.errors.some((message) => message.includes('hypotheses[0].label 含有诊断式措辞'))
    })())
    check('diagnostic wording in hypothesis summary rejected', hasError(validateDeepSubmission({ ...base, hypotheses: [{ ...base.hypotheses[0], summary: '该成员患有高血压' }] }, snapshot), 'hypotheses[0].summary 含有诊断式措辞'))
    check('diagnostic wording in advice rejected with path', hasError(validateDeepSubmission({ ...base, advice: { ...base.advice, summary: '该成员就是高血压' } }, snapshot), 'advice.summary 含有诊断式措辞'))
    check('diagnostic wording in diet item rejected with path', hasError(validateDeepSubmission({ ...base, advice: { ...base.advice, diet: [{ title: '一定', detail: '肯定是糖尿病' }, base.advice.diet[1], base.advice.diet[2]] } }, snapshot), 'advice.diet[0].detail 含有诊断式措辞'))

    // Advice structure.
    check('missing advice rejected', hasError(validateDeepSubmission({ ...base, advice: undefined, adviceCitations: [] }, snapshot), 'advice 必须是'))
    check('advice summary empty rejected', hasError(validateDeepSubmission({ ...base, advice: { ...base.advice, summary: '' } }, snapshot), 'advice.summary 不能为空'))
    check('advice diet count below 3 rejected', hasError(validateDeepSubmission({ ...base, advice: { ...base.advice, diet: base.advice.diet.slice(0, 2) } }, snapshot), 'advice.diet 必须为 3–6 条'))
    check('advice fitness count below 3 rejected', hasError(validateDeepSubmission({ ...base, advice: { ...base.advice, fitness: base.advice.fitness.slice(0, 2) } }, snapshot), 'advice.fitness 必须为 3–6 条'))
    check('advice monitoring empty rejected', hasError(validateDeepSubmission({ ...base, advice: { ...base.advice, monitoring: [] } }, snapshot), 'advice.monitoring 必须为 1–4 条'))
    check('advice trend empty rejected', hasError(validateDeepSubmission({ ...base, advice: { ...base.advice, trend: [] } }, snapshot), 'advice.trend 必须为 1–3 条'))
    check('advice system invalid status rejected', (() => {
      const advice = clone(base.advice)
      advice.systems[0].status = '严重'
      return hasError(validateDeepSubmission({ ...base, advice }, snapshot), 'advice.systems[0].status 必须为 关注、正常 或 数据不足')
    })())
    check('advice system empty finding rejected', (() => {
      const advice = clone(base.advice)
      advice.systems[0].finding = ''
      return hasError(validateDeepSubmission({ ...base, advice }, snapshot), 'advice.systems[0].finding 不能为空')
    })())
    check('advice risk overlong title rejected', (() => {
      const advice = clone(base.advice)
      advice.risks[0].title = '标'.repeat(41)
      return hasError(validateDeepSubmission({ ...base, advice }, snapshot), 'advice.risks[0].title 超过 40 字')
    })())
    check('advice risk detail over 600 rejected (normalizeAdvice bound)', (() => {
      const advice = clone(base.advice)
      advice.risks[0].detail = '详'.repeat(601)
      return hasError(validateDeepSubmission({ ...base, advice }, snapshot), 'advice.risks[0].detail 超过 600 字')
    })())

    // Advice citations & coverage.
    const dropCitation = (predicate) => ({ ...base, adviceCitations: base.adviceCitations.filter((item) => !predicate(item)) })
    check('unsupported citation path rejected', hasError(validateDeepSubmission({ ...base, adviceCitations: [...base.adviceCitations, { path: 'diet[0]', eventIds: [fixture.recordOld.id] }] }, snapshot), '仅支持 risks[i]、systems[i]、trend[i]'))
    check('citation to out-of-range risk rejected', hasError(validateDeepSubmission({ ...base, adviceCitations: [...base.adviceCitations, { path: 'risks[9]', eventIds: [fixture.recordOld.id] }] }, snapshot), '指向不存在的条目'))
    check('citation with empty eventIds rejected', hasError(validateDeepSubmission({ ...base, adviceCitations: [...base.adviceCitations, { path: 'risks[0]', eventIds: [] }] }, snapshot), 'eventIds 至少需要 1 个证据 ID'))
    check('citation with bad eventId rejected', hasError(validateDeepSubmission({ ...base, adviceCitations: [...base.adviceCitations, { path: 'risks[0]', eventIds: ['m_bad000000000'] }] }, snapshot), '不在本次证据快照中'))
    check('missing risk citation reported at advice.risks[0]', hasError(validateDeepSubmission(dropCitation((item) => item.path === 'risks[0]'), snapshot), 'advice.risks[0] 缺少有效的证据引用'))
    check('missing 关注 system citation reported at advice.systems[0]', hasError(validateDeepSubmission(dropCitation((item) => item.path === 'systems[0]'), snapshot), 'advice.systems[0]（状态：关注）缺少有效的证据引用'))
    check('missing trend citation reported at advice.trend[0]', hasError(validateDeepSubmission(dropCitation((item) => item.path === 'trend[0]'), snapshot), 'advice.trend[0] 缺少有效的证据引用'))
    check('normal system needs no citation', (() => {
      const onlyNormal = clone(base)
      onlyNormal.advice.systems[0].status = '正常'
      onlyNormal.adviceCitations = onlyNormal.adviceCitations.filter((item) => item.path !== 'systems[0]')
      return validateDeepSubmission(onlyNormal, snapshot).ok === true
    })())
    check('missing adviceCitations yields actionable error', hasError(validateDeepSubmission({ ...base, adviceCitations: undefined }, snapshot), 'adviceCitations 缺失'))

    // Multiple issues are all reported with paths.
    const multi = clone(base)
    multi.summary = ''
    multi.hypotheses[0].supporting[0].quote = '编造的引用'
    multi.adviceCitations = []
    const multiCheck = validateDeepSubmission(multi, snapshot)
    check('multiple errors reported together', multiCheck.ok === false && multiCheck.errors.some((message) => message.startsWith('summary')) && multiCheck.errors.some((message) => message.includes('hypotheses[0].supporting[0].quote')) && multiCheck.errors.some((message) => message.includes('advice.risks[0] 缺少')), errorsText(multiCheck))

    // Deleted evidence is rejected: snapshot still holds id, live deletion should purge first.
    await fixture.memory.deleteEvent(fixture.person.id, fixture.eventOne.id)
    const afterDelete = clone(base)
    afterDelete.hypotheses[0].supporting[1] = { eventId: fixture.eventOne.id, quote: '成员 昨晚夜间胸' }
    const checkedDeleted = validateDeepSubmission(afterDelete, snapshot)
    check('snapshot stays frozen after live deletion (validation still works against snapshot)', checkedDeleted.ok === true, errorsText(checkedDeleted))
    const freshSnap = await buildDeepSnapshot({ store: fixture.store, memory: fixture.memory, inference, personId: fixture.person.id, target: { kind: 'person' } })
    check('fresh snapshot no longer contains the deleted memory; citing its id is rejected', validateDeepSubmission(afterDelete, freshSnap).ok === false && hasError(validateDeepSubmission(afterDelete, freshSnap), '不在本次证据快照中'))
  } finally {
    await fixture.cleanup()
  }
}

/* ====================================================================== */
/* 4. DeepAnalysisStore                                                    */
/* ====================================================================== */
async function testStore() {
  console.log('DeepAnalysisStore lifecycle / retention / purge')
  const root = await mkdtemp(join(tmpdir(), 'dsh-deep-store-test-'))
  const personId = 'p_0123456789'
  const otherId = 'p_abcdef0123'
  try {
    const deep = new DeepAnalysisStore(root)
    const baseRecord = (id, createdAt, extra = {}) => ({
      id, personId, status: 'running', target: { kind: 'person' }, focus: 'all', trigger: { kind: 'manual' }, createdAt, startedAt: createdAt,
      model: { provider: 'p', model: 'm' }, evidence: { hash: 'h', snapshotAt: createdAt, recordCount: 1, eventCount: 0, sources: [] },
      budget: { maxSteps: 6, maxToolCalls: 10, timeLimitMs: 120000 }, progress: { steps: 0, toolCalls: 0, elapsedMs: 0 }, trace: [], result: null, error: null,
      ...extra,
    })
    const firstId = newAnalysisId()
    check('newAnalysisId matches d_ + 10 lowercase alnum', /^d_[0-9a-z]{10}$/.test(firstId))
    const first = await deep.create(personId, baseRecord(firstId, '2026-12-26T10:00:00'))
    check('create persists record file and index', first.id === firstId && (await readdir(join(root, personId, 'deep-analysis'))).sort().join(',') === ['d_' + firstId.slice(2) + '.json', 'index.json'].sort().join(','))
    const rawIndex = JSON.parse(await readFile(join(root, personId, 'deep-analysis', 'index.json'), 'utf8'))
    check('index lists summaries newest-first without result/trace/stale', rawIndex.analyses.length === 1 && rawIndex.analyses[0].id === firstId && rawIndex.analyses[0].stale === undefined && rawIndex.analyses[0].result === undefined && rawIndex.analyses[0].trace === undefined && rawIndex.analyses[0].error === null)

    // Active run visibility + interrupted recovery.
    const activeList = await deep.list(personId, { full: true, activeIds: [firstId] })
    check('running record stays running while listed as active', activeList.length === 1 && activeList[0].status === 'running')
    const interrupted = await deep.get(personId, firstId)
    check('reading a running record with no active owner turns it into DEEP_INTERRUPTED error', interrupted?.status === 'error' && interrupted?.error?.code === 'DEEP_INTERRUPTED' && typeof interrupted?.finishedAt === 'string' && interrupted?.result === null, JSON.stringify(interrupted?.error))
    check('recovered record progress carries elapsedMs', typeof interrupted?.progress?.elapsedMs === 'number')

    // Update + terminal life cycle with separate ids.
    const secondId = 'd_aaaaaaaaaa'
    const thirdId = 'd_bbbbbbbbbb'
    await deep.create(personId, baseRecord(secondId, '2026-12-26T11:00:00'))
    await deep.update(personId, secondId, { status: 'done', finishedAt: '2026-12-26T11:00:40', durationMs: 40000, result: { summary: 's', overallRiskLevel: 'low', hypotheses: [], advice: {}, adviceEvidence: {}, citations: [] }, overallRiskLevel: 'low', summary: 's', resultSummary: 's', validation: { checked: true, citations: 0, warnings: [] }, overlap: { quickEvidenceIds: [], newEvidenceCount: 0, citedEvidenceCount: 0, quickCitedCount: 0 }, trace: [{ type: 'snapshot', at: '2026-12-26T11:00:00' }] })
    await deep.create(personId, baseRecord(thirdId, '2026-12-26T12:00:00'))
    await deep.update(personId, thirdId, { status: 'cancelled', finishedAt: '2026-12-26T12:00:10', durationMs: 10000, result: null })
    const listed = await deep.list(personId, { activeIds: [] })
    check('list returns newest-first summaries', listed.map((item) => item.id).join(',') === [thirdId, secondId, firstId].join(',') && listed.every((item) => item.stale === undefined && item.result === undefined && item.trace === undefined))
    const fullList = await deep.list(personId, { full: true, activeIds: [] })
    check('list({full:true}) returns complete records', fullList[1].result?.summary === 's' && fullList[1].status === 'done' && fullList[0].status === 'cancelled')
    check('get scoped to person (cross-member returns undefined)', await deep.get(otherId, secondId) === undefined)
    check('delete removes record and returns boolean', await deep.delete(personId, thirdId) === true && await deep.delete(personId, thirdId) === false && (await deep.get(personId, thirdId)) === undefined)
    const patched = await deep.update(personId, secondId, { id: 'd_hack', personId: otherId, summary: 'updated' })
    check('update keeps id/personId even if patch tries to change them', patched.id === secondId && patched.personId === personId && patched.summary === 'updated')

    // Invalid ids / traversal.
    let invalidGet
    try { await deep.get(personId, '../health') } catch (error) { invalidGet = error }
    check('malformed analysis id rejected (400)', invalidGet?.statusCode === 400)
    let invalidPerson
    try { await deep.create('../evil', baseRecord('d_cccccccccc', '2026-12-26T12:00:00')) } catch (error) { invalidPerson = error }
    check('malformed person id rejected (400)', invalidPerson?.statusCode === 400)
    let duplicate
    try { await deep.create(personId, baseRecord(secondId, '2026-12-26T12:00:00')) } catch (error) { duplicate = error }
    check('duplicate analysis id rejected (409)', duplicate?.statusCode === 409)

    // Retention: running records are never pruned; oldest terminal records are.
    const retentionRoot = await mkdtemp(join(tmpdir(), 'dsh-deep-retain-test-'))
    try {
      const store = new DeepAnalysisStore(retentionRoot)
      const ids = []
      for (let index = 0; index < 5; index += 1) {
        const id = `d_${String(index).padStart(10, '0')}`
        ids.push(id)
        await store.create(personId, baseRecord(id, `2026-12-26T0${index}:00:00`))
        await store.update(personId, id, { status: 'done', finishedAt: `2026-12-26T0${index}:00:30`, durationMs: 30000 })
      }
      const runningId = 'd_zzzzzzzzzz'
      await store.create(personId, baseRecord(runningId, '2026-12-26T09:00:00'))
      const pruned = await store.prune(personId, { maxRetained: 3, activeIds: [runningId] })
      const remaining = await store.list(personId, { activeIds: [runningId] })
      check('prune keeps running record + newest terminal records up to maxRetained', pruned.retained === 3 && remaining.length === 3 && remaining[0].id === runningId && eq(remaining.slice(1).map((item) => item.id), [ids[4], ids[3]]), JSON.stringify({ pruned, remaining: remaining.map((item) => item.id) }))
      check('prune deleted the oldest terminal records beyond the total limit (running counts toward maxRetained)', eq(pruned.deleted.slice().sort(), [ids[0], ids[1], ids[2]].sort()), JSON.stringify(pruned.deleted))
      // A stale running record with no active owner is recovered and treated as terminal for retention.
      const staleId = 'd_yyyyyyyyyy'
      await store.create(personId, baseRecord(staleId, '2026-12-26T01:30:00'))
      const pruned2 = await store.prune(personId, { maxRetained: 2, activeIds: [runningId] })
      const remaining2 = await store.list(personId, { activeIds: [runningId] })
      check('stale running record is recovered then pruned when over retention', pruned2.retained === 2 && pruned2.deleted.includes(staleId) && remaining2.every((item) => item.id !== staleId) && remaining2[0].id === runningId && remaining2[1].id === ids[4], JSON.stringify({ pruned2, remaining2: remaining2.map((item) => item.id) }))
      const rawStale = await store.get(personId, 'd_zzzzzzzzzz', { activeIds: [runningId] })
      check('active running record is untouched by prune', rawStale?.status === 'running')
    } finally {
      await rm(retentionRoot, { recursive: true, force: true })
    }

    // Purge by evidence.
    const purgeRoot = await mkdtemp(join(tmpdir(), 'dsh-deep-purge-test-'))
    try {
      const store = new DeepAnalysisStore(purgeRoot)
      const make = async (id, createdAt, patch) => {
        await store.create(personId, baseRecord(id, createdAt, patch))
      }
      const resultFor = ({ citations = [], hypotheses = [], quick = [] }) => ({
        summary: 's', overallRiskLevel: 'low', hypotheses, advice: {}, adviceEvidence: {}, citations,
      })
      await make('d_0000000001', '2026-12-26T01:00:00', { status: 'done', target: { kind: 'record', recordId: 'r_aaaaaaaaaa' }, evidence: { hash: 'h', sources: [{ id: 'r_aaaaaaaaaa', kind: 'record' }, { id: 'm_bbbbbbbbbb', kind: 'memory' }] }, result: resultFor({ citations: [{ id: 'c1', eventId: 'r_cccccccccc' }] }), overlap: { quickEvidenceIds: [], newEvidenceCount: 1, citedEvidenceCount: 1, quickCitedCount: 0 } })
      await make('d_0000000002', '2026-12-26T02:00:00', { status: 'done', target: { kind: 'person' }, evidence: { hash: 'h', sources: [{ id: 'm_bbbbbbbbbb', kind: 'memory' }, { id: 'r_dddddddddd', kind: 'record' }, { id: 'r_aaaaaaaaaa', kind: 'record' }] }, result: resultFor({ citations: [{ id: 'c1', eventId: 'm_bbbbbbbbbb' }], hypotheses: [{ id: 'dh_1', supporting: [{ eventId: 'm_bbbbbbbbbb' }], contradicting: [] }] }), overlap: { quickEvidenceIds: ['r_dddddddddd'], newEvidenceCount: 1, citedEvidenceCount: 1, quickCitedCount: 1 } })
      await make('d_0000000003', '2026-12-26T03:00:00', { status: 'done', target: { kind: 'person', recordId: 'r_zzzzzzzzzz' }, evidence: { hash: 'h', sources: [{ id: 'r_eeeeeeeeee', kind: 'record' }] }, result: resultFor({ citations: [{ id: 'c1', eventId: 'r_eeeeeeeeee' }] }), overlap: { quickEvidenceIds: ['m_ffffffffff'], newEvidenceCount: 1, citedEvidenceCount: 1, quickCitedCount: 1 } })
      await make('d_0000000004', '2026-12-26T04:00:00', { status: 'done', target: { kind: 'person' }, evidence: { hash: 'h', sources: [{ id: 'r_gggggggggg', kind: 'record' }] }, result: resultFor({ citations: [{ id: 'c1', eventId: 'r_gggggggggg' }] }), overlap: { quickEvidenceIds: [], newEvidenceCount: 1, citedEvidenceCount: 1, quickCitedCount: 0 } })
      check('referencesEvidence detects target/citation/support/overlap', referencesEvidence({ target: { kind: 'record', recordId: 'r_x' } }, { recordId: 'r_x' }) && referencesEvidence({ result: { citations: [{ eventId: 'm_a' }] } }, { eventId: 'm_a' }) && referencesEvidence({ result: { hypotheses: [{ supporting: [{ eventId: 'r_b' }] }] } }, { recordId: 'r_b' }) && referencesEvidence({ overlap: { quickEvidenceIds: ['m_c'] } }, { eventId: 'm_c' }) && !referencesEvidence({ evidence: { sources: [{ id: 'r_uncited' }] } }, { recordId: 'r_uncited' }))
      const purgedByRecord = await store.purgeForEvidence(personId, { recordId: 'r_aaaaaaaaaa' })
      check('purge by recordId deletes analyses targeting that record only', eq(purgedByRecord.deleted, ['d_0000000001']), JSON.stringify(purgedByRecord))
      const remainingAfterRecord = await store.list(personId, { activeIds: [] })
      check('analyses whose evidence.sources mention the deleted id but never target/cite it stay (become stale)', remainingAfterRecord.map((item) => item.id).join(',') === 'd_0000000004,d_0000000003,d_0000000002' && (await store.get(personId, 'd_0000000002', { activeIds: [] }))?.id === 'd_0000000002')
      const purgedByEvent = await store.purgeForEvidence(personId, { eventId: 'm_bbbbbbbbbb' })
      check('purge by eventId deletes analyses citing / hypothesizing that memory', eq(purgedByEvent.deleted, ['d_0000000002']), JSON.stringify(purgedByEvent))
      const remainingAfterEvent = await store.list(personId, { activeIds: [] })
      check('purge keeps unrelated analyses after memory deletion', remainingAfterEvent.map((item) => item.id).join(',') === 'd_0000000004,d_0000000003')
      const purgedByQuick = await store.purgeForEvidence(personId, { eventId: 'm_ffffffffff' })
      check('purge by eventId deletes analyses with that quick evidence id', eq(purgedByQuick.deleted, ['d_0000000003']), JSON.stringify(purgedByQuick))
      check('purge with no evidence is a no-op', eq(await store.purgeForEvidence(personId, {}), { deleted: [] }))
      check('purge keeps unrelated analyses', (await store.list(personId, { activeIds: [] })).map((item) => item.id).join(',') === 'd_0000000004')
      const indexAfter = JSON.parse(await readFile(join(purgeRoot, personId, 'deep-analysis', 'index.json'), 'utf8'))
      check('index matches files after purge', indexAfter.analyses.map((item) => item.id).join(',') === 'd_0000000004')
    } finally {
      await rm(purgeRoot, { recursive: true, force: true })
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function main() {
  testSuggestion()
  await testSnapshot()
  await testValidation()
  await testStore()
  if (failures.length > 0) {
    console.log(`\n${failures.length} FAILED:`)
    for (const name of failures) console.log(`  - ${name}`)
    process.exitCode = 1
  } else {
    console.log('\nALL PASS')
  }
}

await main()
