/**
 * Self-check for the three health-manager additions:
 *   1. report extraction quality + verbatim evidence,
 *   2. indicator trend comparison,
 *   3. follow-up reminders + visit summary export.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import {
  assessReportQuality,
  compareIndicators,
  findEvidenceSnippet,
  normalizeEvidence,
  normalizeIndicatorEvidence,
} from '../host/health-insights.js'
import { followupSummary, suggestFollowups } from '../host/followups.js'
import { HealthStore, localDate } from '../host/store.js'
import { HealthAdvisor } from '../host/llm.js'
import { buildVisitSummary } from '../host/visit-summary.js'
import { createApiHandler } from '../host/api.js'

const failures = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ok  ${name}`)
  else { failures.push(name); console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`) }
}
const codesOf = (quality) => quality.issues.map((issue) => issue.code)
const hasAll = (list, expected) => expected.every((item) => list.includes(item))
const plusDays = (dateText, days) => {
  const date = new Date(`${dateText}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function testEvidenceAndQuality() {
  console.log('evidence and report quality')
  const rawText = [
    '某医院检验报告',
    '收缩压 150 mmHg 参考 90-139',
    '空腹血糖 5.2 mmol/L',
    '糖化血红蛋白 9.8 %',
  ].join('\n')
  const snippet = findEvidenceSnippet(rawText, { key: 'sbp', name: '收缩压', value: 150, unit: 'mmHg' })
  check('finds the best matching report line as evidence', snippet === '收缩压 150 mmHg 参考 90-139', String(snippet))
  check('returns no evidence for empty report text', findEvidenceSnippet('', { key: 'sbp', name: '收缩压', value: 150 }) === undefined)
  check('normalizes string evidence with trim and length cap',
    JSON.stringify(normalizeEvidence(`  ${'x'.repeat(300)}  `)) === JSON.stringify({ quote: 'x'.repeat(240) }))
  check('normalizes object evidence fields',
    JSON.stringify(normalizeEvidence({ text: ' 原句 ', page: 2.9, source: ' 检验单 ' })) === JSON.stringify({ quote: '原句', page: 2, source: '检验单' }))
  check('empty evidence object yields undefined', normalizeEvidence({ quote: '   ' }) === undefined)
  const explicit = normalizeIndicatorEvidence({ key: 'sbp', name: '收缩压', value: 150, unit: 'mmHg', evidence: { quote: '  原文明确  ' } }, rawText)
  check('explicit evidence wins over auto snippet', explicit?.quote === '原文明确')
  const auto = normalizeIndicatorEvidence({ key: 'sbp', name: '收缩压', value: 150, unit: 'mmHg' }, rawText)
  check('missing explicit evidence falls back to report line', auto?.quote === '收缩压 150 mmHg 参考 90-139', JSON.stringify(auto))

  const clean = assessReportQuality([
    { key: 'sbp', name: '收缩压', value: 120, unit: 'mmHg', refLow: 90, refHigh: 139, evidence: { quote: '收缩压 120 mmHg' } },
    { key: 'hgb', name: '血红蛋白', value: 140, unit: 'g/L', refLow: 130, refHigh: 175, evidence: { quote: '血红蛋白 140 g/L' } },
  ], { rawText })
  check('clean complete report scores good', clean.score === 100 && clean.level === 'good' && clean.issueCount === 0, JSON.stringify(clean))
  check('clean report coverage counters', clean.total === 2 && clean.numericCount === 2 && clean.rangedCount === 2 && clean.withEvidence === 2 && clean.evidenceCoverage === 100)

  const empty = assessReportQuality([], { rawText })
  check('empty report is poor with empty_report error', empty.level === 'poor' && empty.score === 75 && codesOf(empty).includes('empty_report') && empty.counts.error === 1 && empty.evidenceCoverage === 0)

  const inferred = assessReportQuality([
    { key: 'sbp', name: '收缩压', value: 120, unit: 'mmHg', unitInferred: true, rangeInferred: true, evidence: { quote: '收缩压 120' } },
  ], { kind: 'checkup' })
  check('inferred unit and range produce advisory warnings', hasAll(codesOf(inferred), ['missing_unit', 'missing_reference']) && inferred.level === 'warn', JSON.stringify(codesOf(inferred)))

  const messy = assessReportQuality([
    { key: 'sbp', name: '收缩压', value: '120', unit: 'mmHg', evidence: { quote: '收缩压 120' } },
    { key: 'fasting_glucose', name: '空腹血糖', value: 7.2, unit: 'mg/dL', refLow: 5.5, refHigh: 2 },
    { key: 'weight_kg', name: '体重', value: -5, unit: 'kg', unitInferred: true, evidence: { quote: '体重 -5 kg' } },
    { key: 'urine_protein', name: '尿蛋白', value: 1, unit: '', evidence: { quote: '尿蛋白 1' } },
    { key: 'sbp', name: '收缩压', value: 130, unit: 'mmHg', evidence: { quote: '收缩压 130' } },
    { key: 'custom:abc', name: '我的指标', value: 10, evidence: { quote: '我的指标 10' } },
  ], { kind: 'checkup' })
  const messyCodes = codesOf(messy)
  check('messy report raises all expected advisory codes',
    hasAll(messyCodes, [
      'value_not_numeric', 'missing_evidence', 'unit_mismatch', 'missing_unit', 'suspicious_value',
      'text_value_numeric', 'range_conflict', 'duplicate_indicator', 'custom_indicator',
    ]), JSON.stringify(messyCodes))
  check('messy report is poor with capped score and error count', messy.level === 'poor' && messy.counts.error >= 1 && messy.score >= 0 && messy.score <= 100, `${messy.score} ${messy.level}`)

  const sameDuplicate = assessReportQuality([
    { key: 'sbp', name: '收缩压', value: 120, unit: 'mmHg', evidence: { quote: 'a' } },
    { key: 'sbp', name: '收缩压', value: 120, unit: 'mmHg', evidence: { quote: 'b' } },
  ])
  check('identical duplicate rows do not raise duplicate_indicator', !codesOf(sameDuplicate).includes('duplicate_indicator'))

  const suggestions = suggestFollowups({
    id: 'r_test0001',
    kind: 'checkup',
    date: '2026-10-01',
    indicators: [
      { key: 'sbp', name: '收缩压', value: 150, unit: 'mmHg', status: 'high' },
      { key: 'hdl_c', name: '高密度脂蛋白胆固醇', value: 0.8, unit: 'mmol/L', status: 'low' },
      { key: 'fasting_glucose', name: '空腹血糖', value: 5.2, unit: 'mmol/L', status: 'normal' },
      { key: 'urine_protein', name: '尿蛋白', value: '阳性', status: 'abnormal' },
    ],
  }, { today: '2026-10-01' })
  check('suggestFollowups only covers abnormal checkup indicators', suggestions.length === 3, JSON.stringify(suggestions))
  const highItem = suggestions.find((item) => item.indicatorKey === 'sbp')
  const lowItem = suggestions.find((item) => item.indicatorKey === 'hdl_c')
  const abnormalItem = suggestions.find((item) => item.indicatorKey === 'urine_protein')
  check('high indicator gets 30-day high-priority reminder',
    highItem?.dueDate === '2026-10-31' && highItem?.priority === 'high' && highItem?.status === 'open' && highItem?.title === '复查 收缩压' && highItem?.sourceRecordId === 'r_test0001', JSON.stringify(highItem))
  check('low indicator gets 60-day medium-priority reminder', lowItem?.dueDate === '2026-11-30' && lowItem?.priority === 'medium', JSON.stringify(lowItem))
  check('abnormal indicator gets 60-day reminder', abnormalItem?.dueDate === '2026-11-30' && abnormalItem?.priority === 'medium', JSON.stringify(abnormalItem))
  check('non-checkup records produce no follow-up suggestions',
    suggestFollowups({ id: 'r_daily001', kind: 'daily', date: '2026-10-01', indicators: [{ key: 'sbp', value: 150, status: 'high' }] }).length === 0)
  const summary = followupSummary([
    { status: 'open', dueDate: '2026-09-30' },
    { status: 'open', dueDate: '2026-10-01' },
    { status: 'open', dueDate: '2026-10-05' },
    { status: 'open', dueDate: '2026-10-20' },
    { status: 'done', dueDate: '2026-09-01' },
    { status: 'cancelled', dueDate: '2026-09-02' },
  ], '2026-10-01')
  check('followupSummary counts open/done/cancelled/overdue/dueToday/dueSoon',
    summary.total === 6 && summary.open === 4 && summary.done === 1 && summary.cancelled === 1
      && summary.overdue === 1 && summary.dueToday === 1 && summary.dueSoon === 2 && summary.nextDueDate === '2026-09-30', JSON.stringify(summary))
}

function testComparison() {
  console.log('indicator comparison')
  const result = compareIndicators([
    {
      id: 'r_old00001', kind: 'checkup', date: '2026-01-01', createdAt: '2026-01-01T09:00:00',
      indicators: [
        { key: 'sbp', name: '收缩压', value: 120, unit: 'mmHg', status: 'normal' },
        { key: 'urine_protein', name: '尿蛋白', value: '阴性', unit: '', status: 'normal' },
        { key: 'custom:我的指标', name: '我的指标', value: 'A', unit: '', status: 'unknown' },
      ],
    },
    {
      id: 'r_new00001', kind: 'checkup', date: '2026-02-01', createdAt: '2026-02-01T09:00:00',
      indicators: [
        { key: 'sbp', name: '收缩压', value: 120, unit: 'mmHg', status: 'high' },
        { key: 'urine_protein', name: '尿蛋白', value: '阳性', unit: '', status: 'abnormal' },
        { key: 'custom:我的指标', name: '我的指标', value: 'B', unit: '', status: 'unknown' },
        { key: 'weight_kg', name: '体重', value: 70, unit: 'kg', status: 'normal' },
      ],
    },
  ])
  const byKey = new Map(result.items.map((item) => [item.key, item]))
  const sbp = byKey.get('sbp')
  const protein = byKey.get('urine_protein')
  const custom = byKey.get('custom:我的指标')
  const weight = byKey.get('weight_kg')
  check('numeric comparison computes delta/percent/trend', sbp?.delta === 0 && sbp?.deltaPercent === 0 && sbp?.trend === 'stable' && sbp?.previous?.date === '2026-01-01' && sbp?.latest?.date === '2026-02-01', JSON.stringify(sbp))
  check('status-only change marks item changed and abnormal', sbp?.statusChanged === true && sbp?.changed === true && sbp?.abnormal === true)
  check('text indicator change marks trend changed', protein?.trend === 'changed' && protein?.changed === true && protein?.abnormal === true, JSON.stringify(protein))
  check('custom indicator key preserved and compared', custom?.trend === 'changed' && custom?.name === '我的指标', JSON.stringify(custom))
  check('single-point indicator is tracked but not compared', weight?.previous === null && weight?.trend === 'none' && weight?.points.length === 1)
  check('comparison summary counters', result.trackedCount === 4 && result.comparedCount === 3 && result.changedCount === 3 && result.abnormalCount === 2, JSON.stringify({ tracked: result.trackedCount, compared: result.comparedCount, changed: result.changedCount, abnormal: result.abnormalCount }))
  check('abnormal items sort before normal items', result.items.slice(0, 2).every((item) => item.abnormal) && result.items.at(-1)?.key === 'weight_kg')

  const changing = compareIndicators([
    { id: 'r_a00001', date: '2026-01-01', indicators: [{ key: 'sbp', name: '收缩压', value: 130, unit: 'mmHg', status: 'normal' }] },
    { id: 'r_b00001', date: '2026-02-01', indicators: [{ key: 'sbp', name: '收缩压', value: 140, unit: 'mmHg', status: 'high' }] },
  ])
  const rising = changing.items[0]
  check('numeric rise trend is up with positive delta and percent',
    rising?.trend === 'up' && rising?.delta === 10 && Math.abs(rising.deltaPercent - (10 / 130) * 100) < 1e-9 && rising?.changed === true, JSON.stringify(rising))

  const many = Array.from({ length: 26 }, (_, index) => ({
    id: `r_m${String(index).padStart(6, '0')}`, kind: 'daily', date: `2026-${String(Math.floor(index / 28) + 1).padStart(2, '0')}-${String((index % 28) + 1).padStart(2, '0')}`,
    indicators: [{ key: 'weight_kg', name: '体重', value: 70 - index * 0.1, unit: 'kg', status: 'normal' }],
  }))
  const series = compareIndicators(many)
  check('comparison keeps at most 24 recent points in ascending order',
    series.items[0].points.length === 24 && series.items[0].points[0].date === '2026-01-03' && series.items[0].points.at(-1).date === '2026-01-26',
    JSON.stringify([series.items[0].points.length, series.items[0].points[0]?.date, series.items[0].points.at(-1)?.date]))
}

function testVisitSummary() {
  console.log('visit summary rendering')
  const person = { name: '<script>alert(1)</script>', sex: 'male', birthDate: '1980-05-01', heightCm: 175 }
  const records = [
    {
      id: 'r_a00001', kind: 'checkup', date: '2026-12-01', createdAt: '2026-12-01T09:00:00',
      summary: '<img src=x onerror=alert(1)>', notes: 'SECRET-NOTE-VALUE', rawText: 'SECRET-RAW-TEXT',
      indicators: [
        { key: 'sbp', name: '收缩压', value: 150, unit: 'mmHg', status: 'high', refLow: 90, refHigh: 139 },
        { key: 'fasting_glucose', name: '空腹血糖', value: 7.2, unit: 'mmol/L', status: 'high' },
      ],
    },
    {
      id: 'r_b00001', kind: 'checkup', date: '2025-01-01', createdAt: '2025-01-01T09:00:00',
      summary: '过期记录摘要', indicators: [{ key: 'sbp', name: '收缩压', value: 120, unit: 'mmHg', status: 'normal' }],
    },
  ]
  const memoryEvents = [
    { date: '2026-12-01', category: 'medication', text: '药A <b>每日</b>' },
    { date: '2026-12-01', category: 'symptom', text: '不应出现在用药里的症状' },
  ]
  const inference = {
    alerts: [{ urgency: 'high', text: '急诊提醒' }],
    hypotheses: [
      { label: '保留假设', status: 'active', urgency: 'medium', summary: '摘要' },
      { label: '排除假设', status: 'ruled-out' },
      { label: '忽略假设', status: 'dismissed' },
    ],
  }
  const followups = [
    { title: '逾期复查', dueDate: '2026-11-01', priority: 'high', status: 'open', notes: '带报告' },
    { title: '今天复查', dueDate: '2026-12-01', priority: 'medium', status: 'open' },
    { title: '完成事项', dueDate: '2026-12-01', status: 'done' },
    { title: '取消事项', dueDate: '2026-12-01', status: 'cancelled' },
  ]
  const summary = buildVisitSummary({ person, records, memoryEvents, inference, followups, advice: { summary: '建议摘要' }, days: 180, today: '2026-12-01' })
  check('visit summary includes all expected sections',
    ['基本信息', '近期指标趋势', '近期异常指标', '当前用药', '已知风险与提醒', '复查待办', '近期记录摘要', '说明'].every((title) => summary.markdown.includes(`## ${title}`)))
  check('visit summary window drops out-of-range records', summary.counts.records === 1 && summary.period.from === '2026-12-01' && !summary.markdown.includes('过期记录摘要'), JSON.stringify(summary.period))
  check('visit summary counts are consistent',
    summary.counts.trends === 0 && summary.counts.abnormal === 2 && summary.counts.medications === 1 && summary.counts.risks === 2 && summary.counts.followups === 2, JSON.stringify(summary.counts))
  check('medication section only uses medication memory events',
    summary.markdown.includes('药A <b>每日</b>') && !summary.markdown.includes('不应出现在用药里的症状'))
  check('risk section includes alerts, active hypotheses and advice',
    summary.markdown.includes('急诊提醒') && summary.markdown.includes('保留假设') && summary.markdown.includes('建议摘要'))
  check('ruled-out and dismissed hypotheses are omitted', !summary.markdown.includes('排除假设') && !summary.markdown.includes('忽略假设'))
  check('follow-up section shows overdue/today timing and hides closed items',
    summary.markdown.includes('已逾期（原定 2026-11-01）') && summary.markdown.includes('今天到期（2026-12-01）')
      && !summary.markdown.includes('完成事项') && !summary.markdown.includes('取消事项'))
  check('visit summary omits private notes and raw report text',
    !summary.markdown.includes('SECRET-NOTE-VALUE') && !summary.markdown.includes('SECRET-RAW-TEXT'))
  check('html escapes untrusted person and record text',
    !summary.html.includes('<script>alert(1)</script>') && !summary.html.includes('<img src=x')
      && summary.html.includes('&lt;script&gt;') && summary.html.includes('&lt;img'))
  check('html is self-contained and printable',
    summary.html.startsWith('<!doctype html>') && summary.html.includes('window.print()') && summary.html.includes('@media print'))
  check('summary filenames are safe and use expected suffixes',
    summary.filename.startsWith('就医摘要_') && summary.filename.endsWith('_2026-12-01.md')
      && summary.htmlFilename.endsWith('_2026-12-01.html') && !summary.filename.includes('/') && !summary.filename.includes('\\'),
    `${summary.filename} | ${summary.htmlFilename}`)

  const clampedLow = buildVisitSummary({ person, records: [], days: 2, today: '2026-12-01' })
  const clampedHigh = buildVisitSummary({ person, records: [], days: 99999, today: '2026-12-01' })
  check('visit summary clamps days to 7..3650', clampedLow.period.days === 7 && clampedHigh.period.days === 3650, `${clampedLow.period.days}/${clampedHigh.period.days}`)
  const fallback = buildVisitSummary({ person, records, today: '2028-01-01', days: 7 })
  check('visit summary falls back to last records when window is empty', fallback.counts.records === 2 && fallback.markdown.includes('过期记录摘要'))
}

async function testLlmExtractionEvidence() {
  console.log('LLM extraction evidence normalization')
  const advisor = new HealthAdvisor({
    getLlm: () => ({ resolveModelInfo: async () => ({ inputModalities: ['text'] }) }),
    getDefaultModel: () => ({ currentSelection: () => ({ provider: 'stub', model: 'stub' }) }),
    getAttachments: () => undefined,
    timeoutMs: () => 5000,
    modelOverride: () => ({}),
  })
  advisor.resolveModel = async () => ({ provider: 'stub', model: 'stub', imageSupported: false })
  advisor.complete = async () => JSON.stringify({
    reportDate: '2026-10-01',
    institution: '测试医院',
    indicators: [
      { name: '收缩压', value: '150', unit: 'mmHg', evidence: { quote: '  收缩压 150 mmHg  ', page: 2.9, source: ' 检验单 ' } },
      { name: '空腹血糖', value: '5.2', unit: 'mmol/L', text: ' 空腹血糖 5.2 mmol/L ' },
      { name: '尿酸', value: '420', unit: 'μmol/L', snippet: ' 尿酸 420 μmol/L ' },
    ],
    summary: '识别摘要',
  })
  const extraction = await advisor.extractReport({ text: '收缩压 150 mmHg 空腹血糖 5.2 mmol/L 尿酸 420 μmol/L' })
  const [sbp, glucose, uric] = extraction.indicators
  check('object evidence is trimmed, page-truncated and source-trimmed',
    JSON.stringify(sbp.evidence) === JSON.stringify({ quote: '收缩压 150 mmHg', page: 2, source: '检验单' }), JSON.stringify(sbp.evidence))
  check('text field is normalized into evidence', JSON.stringify(glucose.evidence) === JSON.stringify({ quote: '空腹血糖 5.2 mmol/L' }), JSON.stringify(glucose.evidence))
  check('snippet field is normalized into evidence', JSON.stringify(uric.evidence) === JSON.stringify({ quote: '尿酸 420 μmol/L' }), JSON.stringify(uric.evidence))
}

async function testApiIntegration() {
  console.log('API integration: follow-ups, comparison, summary export')
  const root = await mkdtemp(join(tmpdir(), 'dsh-health-insights-'))
  let server
  try {
    const store = new HealthStore(root)
    await store.init()
    const person = await store.createPerson({ name: '测试甲', sex: 'male', birthDate: '1985-06-01', heightCm: 175 })
    const advisor = {
      async resolveModel() { return { provider: 'stub', model: 'stub-model', imageSupported: true } },
      async extractReport() { return { indicators: [], summary: '', reportDate: '' } },
      async generateAdvice() {
        return { summary: 'stub', overallRiskLevel: 'low', systems: [], risks: [], diet: [], fitness: [], monitoring: [], trend: [] }
      },
    }
    const memoryStub = {
      async list() {
        return {
          events: [
            { date: '2026-12-01', category: 'medication', text: '二甲双胍 500mg 每日两次' },
            { date: '2026-12-01', category: 'symptom', text: 'STUB-SYMPTOM-NOT-IN-MEDS' },
          ],
        }
      },
    }
    const inferenceStub = {
      async getState() {
        return {
          alerts: [{ urgency: 'high', text: '胸痛需急诊' }],
          hypotheses: [
            { label: '糖代谢关注', status: 'active', urgency: 'medium', summary: '空腹血糖偏高' },
            { label: '已排除项', status: 'ruled-out' },
          ],
        }
      },
      async schedule() {},
    }
    const handler = createApiHandler({
      store,
      advisor,
      config: () => ({ maxUploadBytes: 1024 * 1024 }),
      memory: memoryStub,
      inference: inferenceStub,
      getSpeech: () => undefined,
      getAttachments: () => undefined,
    })
    server = createServer((request, response) => { void handler(request, response) })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const { port } = server.address()
    const base = `http://127.0.0.1:${port}/health-manager/api`
    const postAction = async (action, payload = {}) => {
      const response = await fetch(base, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, ...payload }),
      })
      const raw = await response.text()
      let json
      try { json = JSON.parse(raw) } catch { json = undefined }
      return { status: response.status, raw, json }
    }

    const added1 = await postAction('record.add', {
      personId: person.id,
      kind: 'checkup',
      date: '2026-10-01',
      generateAdvice: false,
      notes: 'PRIVATE-NOTE-XYZ',
      indicators: [
        { name: '收缩压', value: '150', unit: 'mmHg', evidence: { quote: '收缩压 150 mmHg' } },
        { name: '高密度脂蛋白胆固醇', value: '0.8', unit: 'mmol/L', evidence: { quote: 'HDL-C 0.8 mmol/L' } },
        { name: '空腹血糖', value: '5.2', unit: 'mmol/L', evidence: { quote: '空腹血糖 5.2 mmol/L' } },
      ],
    })
    check('record.add succeeds and returns two suggested follow-ups',
      added1.status === 200 && added1.json?.ok === true && added1.json.data.followups.length === 2, added1.raw.slice(0, 300))
    const record1 = added1.json?.data?.record
    const suggested = added1.json?.data?.followups ?? []
    const fSbp = suggested.find((item) => item.indicatorKey === 'sbp')
    const fHdl = suggested.find((item) => item.indicatorKey === 'hdl_c')
    check('suggested high reminder has due date +30 days and high priority',
      fSbp?.dueDate === '2026-10-31' && fSbp?.priority === 'high' && fSbp?.status === 'open' && fSbp?.sourceRecordId === record1?.id, JSON.stringify(fSbp))
    check('suggested low reminder has due date +60 days and medium priority',
      fHdl?.dueDate === '2026-11-30' && fHdl?.priority === 'medium' && fHdl?.status === 'open', JSON.stringify(fHdl))

    const added2 = await postAction('record.add', {
      personId: person.id,
      kind: 'checkup',
      date: '2026-12-01',
      generateAdvice: false,
      indicators: [
        { name: '收缩压', value: '145', unit: 'mmHg', evidence: { quote: '收缩压 145 mmHg' } },
        { name: '高密度脂蛋白胆固醇', value: '0.85', unit: 'mmol/L', evidence: { quote: 'HDL-C 0.85 mmol/L' } },
        { name: '空腹血糖', value: '5.2', unit: 'mmol/L', evidence: { quote: '空腹血糖 5.2 mmol/L' } },
      ],
    })
    check('second record with open reminders does not duplicate suggestions',
      added2.status === 200 && added2.json?.data?.followups?.length === 0, added2.raw.slice(0, 300))
    const list1 = await postAction('followup.list', { personId: person.id })
    check('followup.list returns both suggested reminders', list1.status === 200 && list1.json?.data?.followups?.length === 2 && list1.json.data.summary.open === 2)

    const detail = await postAction('person.get', { id: person.id })
    const detailData = detail.json?.data
    check('person.get detail includes followups, summary and comparison',
      detail.status === 200 && detailData?.followups?.length === 2 && detailData?.followupSummary?.open === 2 && Array.isArray(detailData?.comparison?.items))

    const compare = await postAction('indicators.compare', { personId: person.id })
    const compareItems = compare.json?.data?.comparison?.items ?? []
    const sbpCompare = compareItems.find((item) => item.key === 'sbp')
    const glucoseCompare = compareItems.find((item) => item.key === 'fasting_glucose')
    check('indicators.compare returns trend details across records',
      compare.status === 200 && sbpCompare?.delta === -5 && sbpCompare?.trend === 'down' && sbpCompare?.latest?.date === '2026-12-01' && sbpCompare?.previous?.date === '2026-10-01' && sbpCompare?.statusChanged === false, JSON.stringify(sbpCompare))
    check('indicators.compare keeps stable values for unchanged indicator',
      glucoseCompare?.trend === 'stable' && glucoseCompare?.changed === false && glucoseCompare?.delta === 0, JSON.stringify(glucoseCompare))

    const today = localDate()
    const created = await postAction('followup.create', {
      personId: person.id, title: '复查 眼底', dueDate: today, priority: 'high', notes: '空腹就诊',
    })
    const manualId = created.json?.data?.followup?.id
    check('followup.create adds a manual reminder and updates summary',
      created.status === 200 && typeof manualId === 'string' && created.json.data.followups.length === 3
        && created.json.data.summary.open === 3 && created.json.data.summary.dueToday >= 1, created.raw.slice(0, 300))
    const invalidCreate = await postAction('followup.create', { personId: person.id, title: '   ', dueDate: today })
    check('followup.create rejects empty title with 400', invalidCreate.status === 400 && invalidCreate.json?.ok === false)
    const done = await postAction('followup.update', {
      personId: person.id, followupId: manualId, patch: { status: 'done', notes: '已复查，结果正常' },
    })
    check('followup.update marks reminder done and sets completedAt',
      done.status === 200 && done.json?.data?.followup?.status === 'done' && typeof done.json.data.followup.completedAt === 'string'
        && done.json.data.summary.open === 2 && done.json.data.summary.done === 1, done.raw.slice(0, 300))
    const reopened = await postAction('followup.update', {
      personId: person.id, followupId: manualId, title: '复查 眼底（改）', dueDate: plusDays(today, 5), priority: 'low', status: 'open',
    })
    check('followup.update reopens reminder, edits fields and clears completedAt',
      reopened.status === 200 && reopened.json?.data?.followup?.status === 'open' && reopened.json?.data?.followup?.completedAt === undefined
        && reopened.json.data.followup.title === '复查 眼底（改）' && reopened.json.data.followup.dueDate === plusDays(today, 5)
        && reopened.json.data.followup.priority === 'low' && reopened.json.data.summary.open === 3, reopened.raw.slice(0, 300))
    const deleted = await postAction('followup.delete', { personId: person.id, followupId: manualId })
    check('followup.delete removes manual reminder', deleted.status === 200 && deleted.json?.data?.deleted === true
      && deleted.json.data.followups.length === 2 && !deleted.json.data.followups.some((item) => item.id === manualId))

    const exported = await postAction('summary.export', { personId: person.id, days: 365 })
    const exportedData = exported.json?.data
    check('summary.export returns markdown/html data',
      exported.status === 200 && typeof exportedData?.markdown === 'string' && typeof exportedData?.html === 'string'
        && exportedData?.filename?.startsWith('就医摘要_') && exportedData?.htmlFilename?.endsWith('.html'), exported.raw.slice(0, 200))
    check('summary.export integrates memory, inference and follow-ups',
      exportedData?.markdown?.includes('二甲双胍 500mg 每日两次') && exportedData?.markdown?.includes('胸痛需急诊')
        && exportedData?.markdown?.includes('糖代谢关注') && !exportedData?.markdown?.includes('已排除项')
        && exportedData?.markdown?.includes('复查 收缩压') && exportedData?.markdown?.includes('## 复查待办'), exportedData?.markdown?.slice(0, 500))
    check('summary.export keeps symptom memory out of medication section and omits private note',
      !exportedData?.markdown?.includes('STUB-SYMPTOM-NOT-IN-MEDS') && !exportedData?.markdown?.includes('PRIVATE-NOTE-XYZ'))
    check('summary.export counts cover two records, open follow-ups and derived height trend',
      exportedData?.counts?.records === 2 && exportedData?.counts?.followups === 2
        && exportedData?.counts?.medications === 1 && exportedData?.counts?.risks === 2 && exportedData?.counts?.trends === 4, JSON.stringify(exportedData?.counts))

    const delRecord = await postAction('record.delete', { personId: person.id, recordId: record1.id })
    const afterDelete = await postAction('followup.list', { personId: person.id })
    check('deleting a record removes the follow-ups suggested from it',
      delRecord.status === 200 && afterDelete.status === 200 && afterDelete.json?.data?.followups?.length === 0
        && afterDelete.json.data.summary.open === 0, afterDelete.raw.slice(0, 300))

    const added3 = await postAction('record.add', {
      personId: person.id,
      kind: 'checkup',
      date: '2026-12-10',
      generateAdvice: false,
      indicators: [{ name: '收缩压', value: '160', unit: 'mmHg', evidence: { quote: '收缩压 160 mmHg' } }],
    })
    check('after prior reminder deletion a new abnormal record suggests again',
      added3.status === 200 && added3.json?.data?.followups?.length === 1 && added3.json.data.followups[0].indicatorKey === 'sbp', added3.raw.slice(0, 300))
  } finally {
    if (server !== undefined) await new Promise((resolve) => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  }
}

async function main() {
  testEvidenceAndQuality()
  testComparison()
  testVisitSummary()
  await testLlmExtractionEvidence()
  await testApiIntegration()
  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} checks:`)
    for (const name of failures) console.error(`  - ${name}`)
    process.exit(1)
  }
  console.log('\nALL PASS')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
