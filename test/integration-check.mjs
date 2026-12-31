/**
 * API integration smoke for the health-manager Host route (`node test/integration-check.mjs`).
 *
 * Starts a real local HTTP server with the real createApiHandler + HealthStore +
 * HealthMemory on a fresh mkdtemp() dataDir, and drives it over HTTP (fetch):
 *   - action envelope: memory.state/capture/update/delete/search/export/import,
 *     hypotheses.refresh/feedback, person.delete, error envelopes
 *   - POST /memory/upload: text file, 1x1 PNG (stub attachments + advisor),
 *     WAV voice (stub speech), non-WAV voice rejection, unsupported type warning
 *   - GET /memory/file/...: bytes + content-type, missing/foreign blobs,
 *     path traversal, cross-origin rejection
 *
 * No browser, no inference engine, no real LLM/speech/attachments, and no real
 * member data: inference/getSpeech/getAttachments/advisor are deterministic stubs.
 * The real inference rules/evidence checks are covered by test/inference-check.mjs.
 *
 * Known API issues reported to Lead are tracked in KNOWN_ISSUES; while a flag is
 * true a failing check prints `TODO` instead of `FAIL`. Run with
 * INTEGRATION_STRICT=1 to treat every TODO as FAIL.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HealthStore, localDate, localTimestamp } from '../host/store.js'
import { HealthMemory } from '../host/memory.js'
import { createApiHandler } from '../host/api.js'
import { buildTestPdf } from './pdf-fixture.mjs'

const failures = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ok  ${name}`)
  else {
    failures.push(name)
    console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`)
  }
}
const eq = (left, right) => JSON.stringify(left) === JSON.stringify(right)
const sortedObject = (value) => Object.fromEntries(
  Object.entries(value ?? {}).sort(([left], [right]) => left.localeCompare(right)),
)
const isTimestamp = (value) => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(value))

/**
 * Known API issues reported to Lead.
 *  - fileErrorMapping: GET /memory/file missing/foreign blob used to return 500
 *    ENOENT with the absolute dataDir path and invalid ids/traversal returned
 *    500; fixed by Lead on 2026-12-24 (now 404/400 with clean messages), so the
 *    flag is cleared and the checks run strict.
 */
const KNOWN_ISSUES = {}
const STRICT = process.env.INTEGRATION_STRICT === '1'
let knownSkipped = 0
function todo(key, name, ok, detail = '') {
  if (ok) {
    console.log(`  ok  ${name}${KNOWN_ISSUES[key] ? `  [TODO ${key} 已通过，可从 KNOWN_ISSUES 移除]` : ''}`)
    return true
  }
  if (KNOWN_ISSUES[key] && !STRICT) {
    knownSkipped += 1
    console.log(` TODO ${name}  [known issue: ${key}]${detail ? ` — ${detail}` : ''}`)
    return false
  }
  failures.push(name)
  console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`)
  return false
}

const CATEGORY_KEYS = ['symptom', 'medication', 'clinician', 'test', 'wearable', 'lifestyle', 'mood', 'other']
const PNG_1X1_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

/** Contract shape shared by memory.state and the state returned by mutations. */
function stateShapeOk(state, { personId, events, total }) {
  if (state === null || typeof state !== 'object') return false
  return state.personId === personId
    && Array.isArray(state.events) && state.events.length === events
    && state.stats !== null && typeof state.stats === 'object'
    && typeof state.stats.total === 'number' && state.stats.total === total
    && state.stats.byCategory !== null && typeof state.stats.byCategory === 'object' && !Array.isArray(state.stats.byCategory)
    && typeof state.stats.blobCount === 'number'
    && Array.isArray(state.categories) && state.categories.length === 8
    && state.categories.every((item) => item !== null && typeof item === 'object' && typeof item.key === 'string' && typeof item.label === 'string')
    && eq(state.categories.map((item) => item.key).sort(), [...CATEGORY_KEYS].sort())
    && Array.isArray(state.alerts)
    && Array.isArray(state.hypotheses)
    && Array.isArray(state.clues)
    && state.decisions !== null && typeof state.decisions === 'object' && !Array.isArray(state.decisions)
    && Array.isArray(state.archive)
    && typeof state.watchingCount === 'number'
    && state.analysis !== null && typeof state.analysis === 'object' && typeof state.analysis.status === 'string'
    && typeof state.summary === 'string'
    && Array.isArray(state.questions)
    && state.today === localDate()
}

/** Minimal PCM WAV (16 kHz mono 16-bit) so the upload route sees RIFF....WAVE. */
function makeWav(sampleCount = 320) {
  const dataBytes = sampleCount * 2
  const buffer = Buffer.alloc(44 + dataBytes)
  buffer.write('RIFF', 0, 'ascii')
  buffer.writeUInt32LE(36 + dataBytes, 4)
  buffer.write('WAVE', 8, 'ascii')
  buffer.write('fmt ', 12, 'ascii')
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(16000, 24)
  buffer.writeUInt32LE(32000, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36, 'ascii')
  buffer.writeUInt32LE(dataBytes, 40)
  for (let index = 0; index < sampleCount; index += 1) {
    buffer.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * index) / 16000)), 44 + index * 2)
  }
  return buffer
}

/** Deterministic inference stub: mirrors the getState/schedule/refresh/feedback contract. */
function createInferenceStub() {
  const calls = { getState: [], schedule: [], refresh: [], feedback: [] }
  const states = new Map()
  const blank = (personId) => ({
    personId,
    analysis: { status: 'idle', updatedAt: null, model: null, error: null },
    alerts: [],
    hypotheses: [],
    summary: '',
    questions: [],
  })
  const stateOf = (personId) => {
    if (!states.has(personId)) states.set(personId, blank(personId))
    return states.get(personId)
  }
  return {
    calls,
    /** Evidence ids the stub puts into its generated alert/hypothesis. */
    evidenceIds: [],
    async getState(personId) {
      calls.getState.push(personId)
      return JSON.parse(JSON.stringify(stateOf(personId)))
    },
    async schedule(personId) {
      calls.schedule.push(personId)
      const state = stateOf(personId)
      if (state.analysis.status !== 'running') {
        state.analysis = { status: 'pending', updatedAt: localTimestamp(), model: null, error: null }
      }
    },
    async refresh(personId, options = {}) {
      calls.refresh.push({ personId, options: JSON.parse(JSON.stringify(options)) })
      const state = stateOf(personId)
      const evidenceIds = [...this.evidenceIds]
      state.analysis = { status: 'done', updatedAt: localTimestamp(), model: 'stub-inference-model', error: null }
      state.alerts = [{
        id: 'alert_test_1',
        urgency: 'urgent',
        title: '建议复测血压',
        message: '记录显示血压偏高（145/95），请安静休息后复测；如持续升高或伴胸痛、剧烈头痛，请及时就医。',
        evidence: evidenceIds.map((eventId) => ({ eventId, quote: '血压 145/95', date: '2026-12-21', label: '收缩压 145 mmHg' })),
      }]
      state.hypotheses = [{
        id: 'h_test_1',
        label: '可能与血压偏高有关',
        urgency: 'see-doctor',
        confidence: 'low',
        status: 'new',
        supportingEventIds: evidenceIds,
        contradictingEventIds: [],
        missingInfo: ['近期多次血压测量'],
        nextSteps: [{ type: 'test', label: '复测血压并记录' }, { type: 'doctor', label: '如持续偏高可就诊心内科' }],
        whenToSeekCare: '如出现胸痛、剧烈头痛、视物模糊或血压持续明显升高，请及时就医。',
        cannotMiss: ['高血压急症'],
        feedback: null,
        model: 'stub-inference-model',
        generatedAt: localTimestamp(),
      }]
      state.summary = '依据当前记录生成的测试摘要（仅用于 API 契约测试）'
      state.questions = ['最近是否规律服药？', '是否多次测量血压？']
    },
    async feedback(personId, hypothesisId, feedback) {
      calls.feedback.push({ personId, hypothesisId, feedback })
      const state = stateOf(personId)
      const target = state.hypotheses.find((item) => item.id === hypothesisId)
      if (target !== undefined) {
        target.feedback = feedback
        if (feedback === 'ruled-out') target.status = 'ruled-out'
      }
    },
  }
}

function createAdvisorStub() {
  const calls = { resolveModel: [], complete: [], extractReport: [], generateAdvice: [] }
  return {
    calls,
    async resolveModel() {
      calls.resolveModel.push(true)
      return { provider: 'stub-provider', model: 'stub-vision-model', imageSupported: true }
    },
    async complete(input) {
      calls.complete.push({ ...input, images: Array.isArray(input?.images) ? [...input.images] : input?.images })
      return '图片整理结果：手环截图显示昨晚睡眠 6.5 小时，步数 8200。'
    },
    async extractReport(input) {
      calls.extractReport.push({ images: Array.isArray(input?.images) ? input.images : [] })
      return { indicators: [], summary: '', reportDate: '' }
    },
    async generateAdvice(input) {
      calls.generateAdvice.push(true)
      const record = input?.record
      const person = input?.person
      return {
        id: `a_stub${String(calls.generateAdvice.length).padStart(6, '0')}`,
        personId: person?.id,
        recordId: record?.id,
        recordDate: record?.date,
        createdAt: localTimestamp(),
        askedAt: localDate(),
        model: 'stub-provider/stub-vision-model',
        summary: 'stub advice', overallRiskLevel: 'low', systems: [], risks: [], diet: [], fitness: [], monitoring: [], trend: [],
      }
    },
  }
}

function createAttachmentsStub() {
  const calls = { saveImage: [] }
  const refs = []
  return {
    calls,
    refs,
    async saveImage({ data, mediaType, name }) {
      calls.saveImage.push({ data: Buffer.from(data), mediaType, name })
      const ref = { id: `att_stub_${refs.length + 1}`, mediaType, name }
      refs.push(ref)
      return ref
    },
  }
}

function createSpeechStub(transcript) {
  const calls = { transcribe: [] }
  return {
    calls,
    async transcribe(input, signal) {
      calls.transcribe.push({
        audioBase64: input?.audioBase64,
        language: input?.language,
        signalOk: signal instanceof AbortSignal && typeof signal.aborted === 'boolean',
      })
      return { text: transcript, audioSeconds: 1.2, inferenceSeconds: 0.3 }
    },
  }
}

let base = ''
const rootHolder = { root: '' }

async function postAction(action, payload = {}, extraHeaders = {}) {
  const response = await fetch(base, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extraHeaders },
    body: JSON.stringify({ action, ...payload }),
  })
  const raw = await response.text()
  let json
  try { json = JSON.parse(raw) } catch { json = undefined }
  return { status: response.status, headers: response.headers, raw, json }
}

async function uploadFile({ personId, fileName, mime = 'application/octet-stream', bytes, kind = 'file', language = 'zh', date, omitPerson = false }) {
  const headers = { 'content-type': mime, 'x-hm-kind': kind, 'x-hm-language': language }
  if (!omitPerson && personId !== undefined) headers['x-hm-person'] = personId
  if (fileName !== undefined) headers['x-hm-filename'] = encodeURIComponent(fileName)
  if (date) headers['x-hm-date'] = date
  const response = await fetch(`${base}/memory/upload`, { method: 'POST', headers, body: bytes })
  const raw = await response.text()
  let json
  try { json = JSON.parse(raw) } catch { json = undefined }
  return { status: response.status, headers: response.headers, raw, json }
}

async function getPath(pathname) {
  const response = await fetch(`${base}${pathname}`)
  const buffer = Buffer.from(await response.arrayBuffer())
  const contentType = response.headers.get('content-type') ?? ''
  let json
  if (contentType.includes('application/json')) {
    try { json = JSON.parse(buffer.toString('utf8')) } catch { json = undefined }
  }
  return { status: response.status, headers: response.headers, buffer, text: buffer.toString('utf8'), json }
}

/** HTTP error envelope with no sensitive content in the body. */
function rejected(result, forbiddenTexts = []) {
  return result.status >= 400
    && result.status !== 200
    && result.json?.ok === false
    && typeof result.json?.error?.message === 'string'
    && result.json.error.message.length > 0
    && forbiddenTexts.every((needle) => !result.text.includes(needle))
}

/** Desired clean error mapping for the memory file route (no absolute path leak). */
function cleanFileError(result, expectedStatuses, forbiddenTexts = []) {
  const message = result.json?.error?.message ?? ''
  return expectedStatuses.includes(result.status)
    && result.json?.ok === false
    && typeof message === 'string' && message.length > 0
    && !message.includes(rootHolder.root)
    && !message.includes('ENOENT')
    && forbiddenTexts.every((needle) => !result.text.includes(needle))
}

async function main() {
  let root
  let server
  try {
    root = await mkdtemp(join(tmpdir(), 'dsh-health-api-test-'))
    rootHolder.root = root
    const store = new HealthStore(root)
    await store.init()
    const alice = await store.createPerson({ name: '接口测试甲', sex: 'male', birthDate: '1985-06-01', heightCm: 175 })
    const bob = await store.createPerson({ name: '接口测试乙', sex: 'female', birthDate: '1990-03-15' })
    const memory = new HealthMemory({ store })
    const inferenceStub = createInferenceStub()
    const advisorStub = createAdvisorStub()
    const speechStub = createSpeechStub('语音转写：今天下午头痛，有点恶心')
    const attachmentsStub = createAttachmentsStub()
    const handler = createApiHandler({
      store,
      advisor: advisorStub,
      config: () => ({ maxUploadBytes: 1024 * 1024 }),
      memory,
      inference: inferenceStub,
      getSpeech: () => speechStub,
      getAttachments: () => attachmentsStub,
    })
    server = createServer((request, response) => { void handler(request, response) })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const { port } = server.address()
    const origin = `http://127.0.0.1:${port}`
    base = `${origin}/health-manager/api`

    /* ------------------------------------------------------------ */
    console.log('基础: GET 健康检查 / action 错误 envelope / 跨站保护')
    const health = await getPath('')
    check('GET /health-manager/api → 200 service=health-manager / dataDir=临时目录', health.status === 200 && health.json?.ok === true && health.json?.data?.service === 'health-manager' && health.json?.data?.dataDir === root)
    const unknownPath = await getPath('/nope')
    check('GET 未知路径 → 404 {ok:false,error.message:"未知路径"}', unknownPath.status === 404 && unknownPath.json?.ok === false && unknownPath.json?.error?.message === '未知路径')
    const wrongMethod = await getPath('/memory/upload')
    check('GET /memory/upload（错误方法）→ 404 未知路径', wrongMethod.status === 404 && wrongMethod.json?.ok === false)

    const crossOrigin = await postAction('memory.state', { personId: alice.id }, { origin: 'http://evil.example' })
    check('跨站 Origin POST → 403 跨站请求被拒绝，且不调用 inference', crossOrigin.status === 403 && crossOrigin.json?.ok === false && crossOrigin.json?.error?.message === '跨站请求被拒绝' && inferenceStub.calls.getState.length === 0)
    const sameOrigin = await postAction('memory.state', { personId: alice.id }, { origin })
    check('同源 Origin POST（computed origin）→ 200', sameOrigin.status === 200 && sameOrigin.json?.ok === true)

    const badJsonResponse = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not-json' })
    const badJson = await badJsonResponse.json().catch(() => undefined)
    check('非法 JSON body → 400 请求 JSON 格式错误', badJsonResponse.status === 400 && badJson?.ok === false && badJson?.error?.message === '请求 JSON 格式错误')
    const unknownAction = await postAction('nope.action', {})
    check('未知 action → 400 未知操作：nope.action', unknownAction.status === 400 && unknownAction.json?.ok === false && unknownAction.json?.error?.message === '未知操作：nope.action')
    const noPerson = await postAction('memory.state', {})
    check('memory.state 缺 personId → 400 缺少成员参数', noPerson.status === 400 && noPerson.json?.ok === false && noPerson.json?.error?.message === '缺少成员参数')
    const ghostState = await postAction('memory.state', { personId: 'p_0000000000' })
    check('memory.state 不存在成员 → 404 成员不存在', ghostState.status === 404 && ghostState.json?.ok === false && ghostState.json?.error?.message === '成员不存在')

    /* ------------------------------------------------------------ */
    console.log('POST /upload: 内置 PDFium 渲染 PDF 并交给多模态模型')
    const uploadPdf = async ({ personId, fileName, bytes }) => {
      const response = await fetch(`${base}/upload`, {
        method: 'POST',
        headers: {
          'content-type': 'application/pdf',
          'x-hm-person': personId,
          'x-hm-filename': encodeURIComponent(fileName),
          'x-hm-date': '2026-12-25',
        },
        body: bytes,
      })
      const raw = await response.text()
      let json
      try { json = JSON.parse(raw) } catch { json = undefined }
      return { status: response.status, json }
    }
    const pdfBytes = buildTestPdf(2)
    const pdfUpload = await uploadPdf({ personId: alice.id, fileName: '测试体检报告.pdf', bytes: pdfBytes })
    const pdfDraft = pdfUpload.json?.data?.draft
    check('PDF 上传 → 200 {ok:true,data:{draft}}（无需系统 PDF 工具）', pdfUpload.status === 200 && pdfUpload.json?.ok === true && pdfDraft?.kind === 'checkup' && pdfDraft?.date === '2026-12-25' && pdfDraft?.source?.type === 'pdf' && pdfDraft?.source?.mime === 'application/pdf', JSON.stringify(pdfUpload.json))
    check('内置渲染器把 2 页 PDF 转成 PNG 图片交给模型', advisorStub.calls.extractReport.length === 1 && advisorStub.calls.extractReport[0].images?.length === 2 && advisorStub.calls.extractReport[0].images.every((image) => image.mediaType === 'image/png' && Buffer.isBuffer(image.data) && image.data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') && advisorStub.calls.extractReport[0].images[0].name === '第 1 页' && advisorStub.calls.extractReport[0].images[1].name === '第 2 页')
    check('PDF 上传警告不出现系统渲染工具提示', Array.isArray(pdfDraft?.warnings) && pdfDraft.warnings.every((warning) => !/pdftoppm|ghostscript|poppler|渲染工具/i.test(warning)), JSON.stringify(pdfDraft?.warnings))
    const brokenUpload = await uploadPdf({ personId: alice.id, fileName: '损坏的报告.pdf', bytes: Buffer.from('not a pdf at all') })
    check('损坏 PDF → 400 友好提示（归档已说明，不提系统工具）', brokenUpload.status === 400 && brokenUpload.json?.ok === false && brokenUpload.json?.error?.message?.includes('无法自动读取') && brokenUpload.json.error.message.includes('文件已归档到 reports/') && !/pdftoppm|ghostscript|poppler|渲染工具/i.test(brokenUpload.json.error.message), JSON.stringify(brokenUpload.json))
    check('损坏 PDF 不调用模型', advisorStub.calls.extractReport.length === 1)

    /* ------------------------------------------------------------ */
    console.log('memory.state: 初始状态形状（events/stats/categories/alerts/analysis）')
    const s0 = await postAction('memory.state', { personId: alice.id })
    const state0 = s0.json?.data
    check('memory.state → 200 {ok:true,data:{personId,events,stats,categories,hypotheses,alerts,analysis,summary,questions,today}}', s0.status === 200 && s0.json?.ok === true && stateShapeOk(state0, { personId: alice.id, events: 0, total: 0 }), JSON.stringify(Object.keys(state0 ?? {})))
    check('初始 state：stats 全 0 / hypotheses=[] / alerts=[] / analysis=idle / summary="" / questions=[]', state0?.stats?.total === 0 && eq(state0?.stats?.byCategory, {}) && state0?.stats?.blobCount === 0 && eq(state0?.hypotheses, []) && eq(state0?.alerts, []) && state0?.analysis?.status === 'idle' && state0?.summary === '' && eq(state0?.questions, []))
    check('categories 为 8 个分类（key/label）', state0?.categories?.length === 8 && eq(state0?.categories?.map((item) => item.key).sort(), [...CATEGORY_KEYS].sort()) && state0.categories.every((item) => typeof item.label === 'string' && item.label.length > 0))
    check('memory.state 调用 inference.getState(alice)', inferenceStub.calls.getState.at(-1) === alice.id)

    /* ------------------------------------------------------------ */
    console.log('memory.capture: 文本/日期/分类 + 触发 inference.schedule + 返回 state')
    const c1 = await postAction('memory.capture', { personId: alice.id, text: '今天下午头痛，有点恶心', date: '2026-12-20' })
    const e1 = c1.json?.data?.event
    check('capture 第 1 条 → 200 {ok:true,data:{event,state}}', c1.status === 200 && c1.json?.ok === true && e1 !== undefined && c1.json?.data?.state !== undefined)
    check('capture 事件：text/date/category=symptom/title/personId/sources=[]/entities', e1?.text === '今天下午头痛，有点恶心' && e1?.date === '2026-12-20' && e1?.category === 'symptom' && e1?.title === '今天下午头痛，有点恶心' && e1?.personId === alice.id && eq(e1?.sources, []) && e1?.entities?.some((item) => item.type === 'symptom' && item.name === '头痛') && isTimestamp(e1?.createdAt))
    check('capture 返回 state：events=1 / total=1 / byCategory={symptom:1} / analysis=pending', stateShapeOk(c1.json?.data?.state, { personId: alice.id, events: 1, total: 1 }) && eq(c1.json.data.state.stats.byCategory, { symptom: 1 }) && c1.json.data.state.analysis.status === 'pending' && c1.json.data.state.events[0]?.id === e1?.id, JSON.stringify(c1.json?.data?.state?.stats))
    check('memory.capture 触发 inference.schedule(alice)（1 次）', inferenceStub.calls.schedule.length === 1 && inferenceStub.calls.schedule[0] === alice.id)

    const c2 = await postAction('memory.capture', { personId: alice.id, text: '昨晚吃了布洛芬', date: '2026-12-19' })
    const c3 = await postAction('memory.capture', { personId: alice.id, text: '医生说要复查血常规', date: '2026-12-18' })
    const e2 = c2.json?.data?.event
    const e3 = c3.json?.data?.event
    check('再 capture 2 条 → 200；events=3 / total=3 / byCategory 正确', c2.status === 200 && c3.status === 200 && stateShapeOk(c3.json?.data?.state, { personId: alice.id, events: 3, total: 3 }) && eq(sortedObject(c3.json.data.state.stats.byCategory), sortedObject({ symptom: 1, medication: 1, clinician: 1 })), JSON.stringify(c3.json?.data?.state?.stats))
    check('capture 自动分类：布洛芬→medication、医生→clinician；实体抽取正确', e2?.category === 'medication' && e3?.category === 'clinician' && e2?.entities?.some((item) => item.type === 'drug' && item.name === '布洛芬') && e3?.entities?.some((item) => item.type === 'clinician' && item.name === '医生'))
    check('共 3 次 capture → schedule 3 次', inferenceStub.calls.schedule.length === 3 && inferenceStub.calls.schedule.every((id) => id === alice.id))

    const cEmpty = await postAction('memory.capture', { personId: alice.id, text: '   \n\t ' })
    check('capture 空文本且无来源 → 400 请写点什么…，不触发 schedule', cEmpty.status === 400 && cEmpty.json?.ok === false && cEmpty.json?.error?.message?.includes('请写点什么') && inferenceStub.calls.schedule.length === 3)
    const cBadSource = await postAction('memory.capture', { personId: alice.id, text: '带非法附件标识', sources: [{ blobId: '../x' }] })
    check('capture 带非法 blobId → 400 附件标识无效，不触发 schedule', cBadSource.status === 400 && cBadSource.json?.ok === false && cBadSource.json?.error?.message?.includes('附件标识无效') && inferenceStub.calls.schedule.length === 3)

    /* ------------------------------------------------------------ */
    console.log('memory.search: 命中 / 分类与日期过滤 / 无结果 / 缺失参数')
    const qHeadache = await postAction('memory.search', { personId: alice.id, query: '头痛' })
    check('search「头痛」→ 200 {total:1,events:[e1],query:"头痛"}，带数字 score/relevance', qHeadache.status === 200 && qHeadache.json?.ok === true && qHeadache.json.data?.total === 1 && qHeadache.json.data.events?.length === 1 && qHeadache.json.data.events[0]?.id === e1?.id && typeof qHeadache.json.data.events[0]?.score === 'number' && typeof qHeadache.json.data.events[0]?.relevance === 'number' && qHeadache.json.data.events[0].score > 0 && qHeadache.json.data.query === '头痛')
    const qIbuBefore = await postAction('memory.search', { personId: alice.id, query: '布洛芬' })
    check('search「布洛芬」→ 命中 e2', qIbuBefore.json?.data?.total === 1 && qIbuBefore.json.data.events[0]?.id === e2?.id)
    const qDoctor = await postAction('memory.search', { personId: alice.id, query: '医生说过什么' })
    check('search 口语问句「医生说过什么」→ 命中 e3', qDoctor.json?.data?.total === 1 && qDoctor.json.data.events[0]?.id === e3?.id)
    const qMed = await postAction('memory.search', { personId: alice.id, category: 'medication' })
    check('search 分类过滤 category=medication → total 1 [e2]', qMed.json?.data?.total === 1 && qMed.json.data.events[0]?.id === e2?.id)
    const qRange = await postAction('memory.search', { personId: alice.id, from: '2026-12-18', to: '2026-12-19' })
    check('search 日期过滤 12-18..12-19 → total 2 [e2,e3]（最新在前）', qRange.json?.data?.total === 2 && eq(qRange.json.data.events.map((event) => event.id), [e2?.id, e3?.id]))
    const qMiss = await postAction('memory.search', { personId: alice.id, query: '骨折' })
    check('search 无结果 → total 0 / events=[] / query 回显', qMiss.status === 200 && qMiss.json?.ok === true && qMiss.json?.data?.total === 0 && eq(qMiss.json?.data?.events, []) && qMiss.json?.data?.query === '骨折')
    const qCrossFilter = await postAction('memory.search', { personId: alice.id, query: '医生', from: '2026-12-19' })
    check('search 组合过滤（医生 + from=12-19）→ total 0（日期排除 e3）', qCrossFilter.json?.data?.total === 0 && eq(qCrossFilter.json?.data?.events, []))
    const qNoPerson = await postAction('memory.search', { query: '头痛' })
    check('memory.search 缺 personId → 400 缺少成员参数', qNoPerson.status === 400 && qNoPerson.json?.ok === false && qNoPerson.json?.error?.message === '缺少成员参数')

    /* ------------------------------------------------------------ */
    console.log('memory.update: 重算抽取/分类/日期 + schedule + 搜索索引更新')
    const u1 = await postAction('memory.update', { personId: alice.id, eventId: e1.id, patch: { text: '体检报告：血压 145/95，体温 38.2', date: '2026-12-21', category: 'test', title: '复查血压记录' } })
    const ue1 = u1.json?.data?.event
    check('memory.update → 200 {event,state}；text/title/category/date/occurredAt 更新', u1.status === 200 && u1.json?.ok === true && ue1?.id === e1?.id && ue1?.text === '体检报告：血压 145/95，体温 38.2' && ue1?.title === '复查血压记录' && ue1?.category === 'test' && ue1?.date === '2026-12-21' && ue1?.occurredAt === '2026-12-21T12:00:00')
    check('update 后抽取重算：entities=[test:体检,test:报告] / measurements=3 / tags=3', ue1?.entities?.length === 2 && ue1.entities.every((item) => item.type === 'test') && ue1?.measurements?.length === 3 && eq(ue1?.tags, ['收缩压', '舒张压', '体温']), JSON.stringify({ entities: ue1?.entities, tags: ue1?.tags }))
    check('update 返回 state：events=3 / byCategory={test:1,medication:1,clinician:1} / e1 已更新', stateShapeOk(u1.json?.data?.state, { personId: alice.id, events: 3, total: 3 }) && eq(sortedObject(u1.json.data.state.stats.byCategory), sortedObject({ test: 1, medication: 1, clinician: 1 })) && u1.json.data.state.events.find((event) => event.id === e1?.id)?.text === '体检报告：血压 145/95，体温 38.2')
    check('memory.update 触发 schedule（累计 4 次）', inferenceStub.calls.schedule.length === 4)
    const uMissing = await postAction('memory.update', { personId: alice.id, eventId: 'm_000000000000', patch: { text: '不存在' } })
    check('update 不存在事件 → 404 这条记忆不存在或已删除，不触发 schedule', uMissing.status === 404 && uMissing.json?.ok === false && uMissing.json?.error?.message === '这条记忆不存在或已删除' && inferenceStub.calls.schedule.length === 4)
    const uEmpty = await postAction('memory.update', { personId: alice.id, eventId: e1.id, patch: { text: '   ' } })
    check('update 空文本 → 400 记忆内容不能为空，不触发 schedule', uEmpty.status === 400 && uEmpty.json?.ok === false && uEmpty.json?.error?.message === '记忆内容不能为空' && inferenceStub.calls.schedule.length === 4)
    const uNoEvent = await postAction('memory.update', { personId: alice.id, patch: { text: 'x' } })
    check('memory.update 缺 eventId → 400 缺少成员或记忆 ID', uNoEvent.status === 400 && uNoEvent.json?.ok === false && uNoEvent.json?.error?.message === '缺少成员或记忆 ID')

    const qOldHeadache = await postAction('memory.search', { personId: alice.id, query: '头痛' })
    const qNewValue = await postAction('memory.search', { personId: alice.id, query: '38.2' })
    const qDoctorStill = await postAction('memory.search', { personId: alice.id, query: '医生' })
    check('update 后搜索索引同步：头痛 0 / 38.2 → e1 / 医生 → e3', qOldHeadache.json?.data?.total === 0 && qNewValue.json?.data?.total === 1 && qNewValue.json.data.events[0]?.id === e1?.id && qDoctorStill.json?.data?.total === 1 && qDoctorStill.json.data.events[0]?.id === e3?.id, `头痛=${qOldHeadache.json?.data?.total}, 38.2=${qNewValue.json?.data?.total}, 医生=${qDoctorStill.json?.data?.total}`)

    /* ------------------------------------------------------------ */
    console.log('memory.delete: 软删除 + state + 幂等错误 + 搜索不可见')
    const d2 = await postAction('memory.delete', { personId: alice.id, eventId: e2.id })
    check('memory.delete → 200 {deleted:true,state}', d2.status === 200 && d2.json?.ok === true && d2.json?.data?.deleted === true && d2.json?.data?.state !== undefined)
    check('delete 后 state：events=2 / total=2 / byCategory 移除 medication / 不含 e2', stateShapeOk(d2.json?.data?.state, { personId: alice.id, events: 2, total: 2 }) && eq(sortedObject(d2.json.data.state.stats.byCategory), sortedObject({ test: 1, clinician: 1 })) && !d2.json.data.state.events.some((event) => event.id === e2?.id), JSON.stringify(d2.json?.data?.state?.stats))
    check('memory.delete 触发 schedule（累计 5 次）', inferenceStub.calls.schedule.length === 5)
    const d2Again = await postAction('memory.delete', { personId: alice.id, eventId: e2.id })
    check('重复 delete → 404 这条记忆不存在或已删除，不触发 schedule', d2Again.status === 404 && d2Again.json?.ok === false && d2Again.json?.error?.message === '这条记忆不存在或已删除' && inferenceStub.calls.schedule.length === 5)
    const dNoEvent = await postAction('memory.delete', { personId: alice.id })
    check('memory.delete 缺 eventId → 400 缺少成员或记忆 ID', dNoEvent.status === 400 && dNoEvent.json?.ok === false && dNoEvent.json?.error?.message === '缺少成员或记忆 ID')
    const qIbuAfter = await postAction('memory.search', { personId: alice.id, query: '布洛芬' })
    check('delete 后 search「布洛芬」→ total 0 / events=[]', qIbuAfter.json?.data?.total === 0 && eq(qIbuAfter.json?.data?.events, []))

    /* ------------------------------------------------------------ */
    console.log('memory.import: 观测按日聚合 + state + schedule + 非法输入')
    const importObservations = [
      { date: '2026-12-20', metric: 'steps', label: '步数', value: 8000, unit: '步' },
      { date: '2026-12-20', metric: 'sleep_hours', label: '睡眠时长', value: 7.5, unit: '小时' },
      { date: '2026-12-20', metric: 'resting_hr', label: '静息心率', value: 62, unit: '次/分' },
      { date: '2026-12-21', metric: 'steps', label: '步数', value: 9500, unit: '步' },
    ]
    const imported = await postAction('memory.import', { personId: alice.id, source: { adapter: 'test-wearable', fileName: 'band-export.json' }, observations: importObservations })
    const impCreated = imported.json?.data?.created ?? []
    const imp20 = impCreated.find((event) => event.date === '2026-12-20')
    const imp21 = impCreated.find((event) => event.date === '2026-12-21')
    check('memory.import → 200 {created:[2], count:2, state}', imported.status === 200 && imported.json?.ok === true && imported.json?.data?.count === 2 && Array.isArray(impCreated) && impCreated.length === 2 && imported.json?.data?.state !== undefined)
    check('import 事件为 wearable，按日聚合 measurements 正确，文本含适配器名', imp20?.category === 'wearable' && imp20?.kind === 'wearable' && eq(imp20?.measurements, [{ metric: 'steps', label: '步数', value: 8000, unit: '步' }, { metric: 'sleep_hours', label: '睡眠时长', value: 7.5, unit: '小时' }, { metric: 'resting_hr', label: '静息心率', value: 62, unit: '次/分' }]) && eq(imp21?.measurements, [{ metric: 'steps', label: '步数', value: 9500, unit: '步' }]) && imp20?.text === '外部健康数据导入（test-wearable）：步数 8000 步、睡眠时长 7.5 小时、静息心率 62 次/分。' && imp21?.text === '外部健康数据导入（test-wearable）：步数 9500 步。' && imp20?.title === 'test-wearable 导入 · 2026-12-20', JSON.stringify({ text: imp20?.text, measurements: imp20?.measurements }))
    check('import 返回 state：events=4 / total=4 / byCategory 含 wearable:2 / analysis=pending', stateShapeOk(imported.json?.data?.state, { personId: alice.id, events: 4, total: 4 }) && eq(sortedObject(imported.json.data.state.stats.byCategory), sortedObject({ test: 1, clinician: 1, wearable: 2 })) && imported.json.data.state.analysis.status === 'pending', JSON.stringify(imported.json?.data?.state?.stats))
    check('memory.import 触发 schedule（累计 6 次）', inferenceStub.calls.schedule.length === 6)
    const impEmpty = await postAction('memory.import', { personId: alice.id, source: { adapter: 'test-wearable' }, observations: [] })
    check('memory.import 空 observations → 400 没有收到可导入的观测数据，不触发 schedule', impEmpty.status === 400 && impEmpty.json?.ok === false && impEmpty.json?.error?.message === '没有收到可导入的观测数据' && inferenceStub.calls.schedule.length === 6)
    const qSteps = await postAction('memory.search', { personId: alice.id, query: '步数' })
    check('import 后 search「步数」→ 命中 2 条导入事件且带 score/relevance', qSteps.json?.data?.total === 2 && qSteps.json.data.events.length === 2 && qSteps.json.data.events.every((event) => [imp20?.id, imp21?.id].includes(event.id) && typeof event.score === 'number' && typeof event.relevance === 'number' && event.score > 0))

    /* ------------------------------------------------------------ */
    console.log('POST /memory/upload: 文本文件 → 规范化 text + 下载原始字节')
    const textBytes = Buffer.from('\uFEFF体检摘要：血压 145/95，建议复查。\r\n第二行', 'utf8')
    const textUpload = await uploadFile({ personId: alice.id, fileName: '体检摘要.txt', mime: 'text/plain', bytes: textBytes, kind: 'file' })
    const textSource = textUpload.json?.data?.source
    const expectedTextSha = createHash('sha256').update(textBytes).digest('hex')
    check('上传文本 → 200 {source,text,warnings:[]}；source.kind=text / sha256 / blobId', textUpload.status === 200 && textUpload.json?.ok === true && textSource?.kind === 'text' && textSource?.fileName === '体检摘要.txt' && textSource?.mime === 'text/plain' && textSource?.bytes === textBytes.length && textSource?.sha256 === expectedTextSha && textSource?.blobId === `${expectedTextSha}.txt` && eq(textUpload.json?.data?.warnings, []), JSON.stringify({ source: textSource, warnings: textUpload.json?.data?.warnings }))
    check('文本上传：text 去掉 BOM、CRLF→LF 并 trim', textUpload.json?.data?.text === '体检摘要：血压 145/95，建议复查。\n第二行', JSON.stringify(textUpload.json?.data?.text))
    const dlText = await getPath(`/memory/file/${alice.id}/${encodeURIComponent(textSource.blobId)}`)
    check('GET memory/file 文本 blob → 200，原始字节一致（含 BOM/CRLF）+ content-type/length/cache/disposition', dlText.status === 200 && Buffer.compare(dlText.buffer, textBytes) === 0 && dlText.headers.get('content-type') === 'text/plain; charset=utf-8' && dlText.headers.get('content-length') === String(textBytes.length) && dlText.headers.get('cache-control') === 'private, max-age=300' && dlText.headers.get('content-disposition') === `inline; filename*=UTF-8''${textSource.blobId}`, `status=${dlText.status}, ct=${dlText.headers.get('content-type')}`)

    /* ------------------------------------------------------------ */
    console.log('POST /memory/upload: 1x1 PNG → stub attachments.saveImage + advisor.complete')
    const pngBytes = Buffer.from(PNG_1X1_BASE64, 'base64')
    check('（测试素材）PNG 魔数正确', pngBytes.length > 0 && pngBytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    const pngUpload = await uploadFile({ personId: alice.id, fileName: 'screenshot.png', mime: 'image/png', bytes: pngBytes, kind: 'image' })
    const pngSource = pngUpload.json?.data?.source
    check('上传 PNG → 200 source.kind=image / mime=image/png / text=advisor stub 结果 / warnings=[]', pngUpload.status === 200 && pngUpload.json?.ok === true && pngSource?.kind === 'image' && pngSource?.mime === 'image/png' && pngSource?.fileName === 'screenshot.png' && pngSource?.bytes === pngBytes.length && pngSource?.blobId === `${createHash('sha256').update(pngBytes).digest('hex')}.png` && pngUpload.json?.data?.text === '图片整理结果：手环截图显示昨晚睡眠 6.5 小时，步数 8200。' && eq(pngUpload.json?.data?.warnings, []), JSON.stringify({ source: pngSource, text: pngUpload.json?.data?.text, warnings: pngUpload.json?.data?.warnings }))
    check('attachments.saveImage 被调用一次，传入原图字节/mediaType/文件名', attachmentsStub.calls.saveImage.length === 1 && attachmentsStub.calls.saveImage[0].mediaType === 'image/png' && attachmentsStub.calls.saveImage[0].name === 'screenshot.png' && Buffer.compare(attachmentsStub.calls.saveImage[0].data, pngBytes) === 0)
    check('advisor.resolveModel + complete 被调用：images 为 attachments ref，maxTokens=1800，system/user 非空', advisorStub.calls.resolveModel.length === 1 && advisorStub.calls.complete.length === 1 && eq(advisorStub.calls.complete[0].images, attachmentsStub.refs) && advisorStub.calls.complete[0].maxTokens === 1800 && typeof advisorStub.calls.complete[0].system === 'string' && advisorStub.calls.complete[0].system.length > 0 && advisorStub.calls.complete[0].user.includes('screenshot.png'), JSON.stringify({ modelCalls: advisorStub.calls.resolveModel.length, completeCalls: advisorStub.calls.complete.length, images: advisorStub.calls.complete[0]?.images }))
    const dlPng = await getPath(`/memory/file/${alice.id}/${encodeURIComponent(pngSource.blobId)}`)
    check('GET memory/file PNG blob → 200 image/png + 字节一致', dlPng.status === 200 && dlPng.headers.get('content-type') === 'image/png' && Buffer.compare(dlPng.buffer, pngBytes) === 0)

    /* ------------------------------------------------------------ */
    console.log('POST /memory/upload: WAV → stub speech.transcribe；非 WAV 语音 400')
    const wavBytes = makeWav()
    check('（测试素材）WAV 头为 RIFF....WAVE', wavBytes.subarray(0, 4).toString('ascii') === 'RIFF' && wavBytes.subarray(8, 12).toString('ascii') === 'WAVE')
    const wavUpload = await uploadFile({ personId: alice.id, fileName: 'voice-note.wav', mime: 'audio/wav', bytes: wavBytes, kind: 'voice', language: 'zh' })
    const wavSource = wavUpload.json?.data?.source
    check('上传 WAV → 200 source.kind=voice / mime=audio/wav / transcript=stub 转写 / text 一致', wavUpload.status === 200 && wavUpload.json?.ok === true && wavSource?.kind === 'voice' && wavSource?.mime === 'audio/wav' && wavSource?.fileName === 'voice-note.wav' && wavSource?.bytes === wavBytes.length && wavSource?.blobId === `${createHash('sha256').update(wavBytes).digest('hex')}.wav` && wavSource?.transcript === '语音转写：今天下午头痛，有点恶心' && wavUpload.json?.data?.text === '语音转写：今天下午头痛，有点恶心' && eq(wavUpload.json?.data?.warnings, []), JSON.stringify({ source: wavSource, text: wavUpload.json?.data?.text, warnings: wavUpload.json?.data?.warnings }))
    check('speech.transcribe 被调用一次：audioBase64=原 WAV、language=zh、传入 AbortSignal', speechStub.calls.transcribe.length === 1 && speechStub.calls.transcribe[0].audioBase64 === wavBytes.toString('base64') && speechStub.calls.transcribe[0].language === 'zh' && speechStub.calls.transcribe[0].signalOk === true)
    const dlWav = await getPath(`/memory/file/${alice.id}/${encodeURIComponent(wavSource.blobId)}`)
    check('GET memory/file WAV blob → 200 audio/wav + 字节一致', dlWav.status === 200 && dlWav.headers.get('content-type') === 'audio/wav' && Buffer.compare(dlWav.buffer, wavBytes) === 0)
    const blobsBeforeBadVoice = (await readdir(memory.blobsDir(alice.id))).sort()
    const badVoice = await uploadFile({ personId: alice.id, fileName: 'recording.mp3', mime: 'audio/mpeg', bytes: Buffer.from('ID3-not-a-real-wav'), kind: 'voice' })
    check('非 WAV 语音 → 400 提示需要 WAV、不保存 blob、不调用 transcribe', badVoice.status === 400 && badVoice.json?.ok === false && badVoice.json?.error?.message?.includes('WAV') && speechStub.calls.transcribe.length === 1 && eq((await readdir(memory.blobsDir(alice.id))).sort(), blobsBeforeBadVoice), `status=${badVoice.status}, message=${badVoice.json?.error?.message}`)

    /* ------------------------------------------------------------ */
    console.log('POST /memory/upload: 不支持类型 → warnings + source 仍保存；文件名清洗')
    const docxBytes = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('fake-docx-payload', 'utf8')])
    const blobsBeforeDoc = (await readdir(memory.blobsDir(alice.id))).sort()
    const docUpload = await uploadFile({ personId: alice.id, fileName: '../../evil.docx', mime: 'application/octet-stream', bytes: docxBytes, kind: 'file' })
    const docSource = docUpload.json?.data?.source
    check('不支持类型 → 200 ok:true，text 为空，warnings=[已保存原始文件…暂不支持…]', docUpload.status === 200 && docUpload.json?.ok === true && docUpload.json?.data?.text === '' && Array.isArray(docUpload.json?.data?.warnings) && docUpload.json.data.warnings.length === 1 && docUpload.json.data.warnings[0].includes('已保存原始文件') && docUpload.json.data.warnings[0].includes('暂不支持'), JSON.stringify({ status: docUpload.status, warnings: docUpload.json?.data?.warnings }))
    check('不支持类型 source 仍保存：kind=file / 文件名清洗为 _.._evil.docx / 仅落在 blobs 目录', docSource?.kind === 'file' && docSource?.fileName === '_.._evil.docx' && !docSource.fileName.includes('/') && !docSource.fileName.includes('\\') && docSource?.blobId === `${createHash('sha256').update(docxBytes).digest('hex')}.docx` && existsSync(join(memory.blobsDir(alice.id), docSource.blobId)) && !existsSync(join(root, 'evil.docx')) && !existsSync(join(store.dataDir, alice.id, 'evil.docx')) && (await readdir(memory.blobsDir(alice.id))).length === blobsBeforeDoc.length + 1, JSON.stringify(docSource))
    const dlDoc = await getPath(`/memory/file/${alice.id}/${encodeURIComponent(docSource.blobId)}`)
    check('不支持类型 blob 仍可下载：原始字节一致 + octet-stream', dlDoc.status === 200 && Buffer.compare(dlDoc.buffer, docxBytes) === 0 && dlDoc.headers.get('content-type') === 'application/octet-stream')

    console.log('POST /memory/upload: 缺成员 / 不存在成员 / 空文件 错误')
    const blobsBeforeErrors = (await readdir(memory.blobsDir(alice.id))).sort()
    const noPersonUpload = await uploadFile({ fileName: 'a.txt', mime: 'text/plain', bytes: Buffer.from('x'), kind: 'file', omitPerson: true })
    check('上传缺 x-hm-person → 400 缺少成员参数', noPersonUpload.status === 400 && noPersonUpload.json?.ok === false && noPersonUpload.json?.error?.message === '缺少成员参数')
    const ghostUpload = await uploadFile({ personId: 'p_0000000000', fileName: 'a.txt', mime: 'text/plain', bytes: Buffer.from('x'), kind: 'file' })
    check('上传到不存在成员 → 404 成员不存在', ghostUpload.status === 404 && ghostUpload.json?.ok === false && ghostUpload.json?.error?.message === '成员不存在')
    const emptyUpload = await uploadFile({ personId: alice.id, fileName: 'empty.txt', mime: 'text/plain', bytes: Buffer.alloc(0), kind: 'file' })
    check('上传空文件 → 400 上传的文件为空，不落 blob', emptyUpload.status === 400 && emptyUpload.json?.ok === false && emptyUpload.json?.error?.message === '上传的文件为空' && eq((await readdir(memory.blobsDir(alice.id))).sort(), blobsBeforeErrors))

    /* ------------------------------------------------------------ */
    console.log('memory.capture 使用上传返回的 source：保存来源并规范化 + state/stats')
    const uploadText = '上传附件整理：体检摘要、手环截图与语音记录'
    const cUpload = await postAction('memory.capture', { personId: alice.id, text: uploadText, date: '2026-12-22', category: 'test', sources: [textSource, pngSource, wavSource] })
    const uploadEvent = cUpload.json?.data?.event
    check('capture 带 3 个上传 source → 200；sources 全部保存，kind=[text,image,voice]，sha256 来自 blobId', cUpload.status === 200 && cUpload.json?.ok === true && uploadEvent?.sources?.length === 3 && eq(uploadEvent.sources.map((item) => item.kind), ['text', 'image', 'voice']) && eq(uploadEvent.sources.map((item) => item.blobId), [textSource.blobId, pngSource.blobId, wavSource.blobId]) && uploadEvent.sources.every((item) => item.sha256 === item.blobId.split('.')[0]) && uploadEvent.sources[0]?.fileName === '体检摘要.txt' && uploadEvent.sources[1]?.fileName === 'screenshot.png' && uploadEvent.sources[2]?.fileName === 'voice-note.wav' && uploadEvent.sources[2]?.transcript === '语音转写：今天下午头痛，有点恶心', JSON.stringify(uploadEvent?.sources))
    check('带来源 capture 事件：category=test / date=2026-12-22 / title 取正文', uploadEvent?.category === 'test' && uploadEvent?.date === '2026-12-22' && uploadEvent?.title === uploadText && uploadEvent?.personId === alice.id)
    check('capture 返回 state：events=5 / total=5 / blobCount=4 / byCategory 正确 / analysis=pending', stateShapeOk(cUpload.json?.data?.state, { personId: alice.id, events: 5, total: 5 }) && eq(sortedObject(cUpload.json.data.state.stats.byCategory), sortedObject({ test: 2, clinician: 1, wearable: 2 })) && cUpload.json.data.state.stats.blobCount === 4 && cUpload.json.data.state.analysis.status === 'pending' && cUpload.json.data.state.events[0]?.id === uploadEvent?.id, JSON.stringify(cUpload.json?.data?.state?.stats))
    check('带来源 capture 触发 schedule（累计 7 次）', inferenceStub.calls.schedule.length === 7)
    const storedAfterRestart = await new HealthMemory({ store }).list(alice.id)
    check('来源写入 journal：新 HealthMemory 实例读取到同一条事件及 3 个 sources', storedAfterRestart.events[0]?.id === uploadEvent?.id && storedAfterRestart.events[0]?.sources?.length === 3 && storedAfterRestart.events[0]?.sources?.[2]?.transcript === '语音转写：今天下午头痛，有点恶心')

    /* ------------------------------------------------------------ */
    console.log('跨成员隔离: capture / search / state / upload / blob / source 引用')
    const bCap = await postAction('memory.capture', { personId: bob.id, text: 'B 成员的记录：牙痛，吃了布洛芬', date: '2026-12-20' })
    const b1 = bCap.json?.data?.event
    check('为乙成员 capture → 200；乙 state events=1 / total=1，仅含乙事件', bCap.status === 200 && bCap.json?.ok === true && stateShapeOk(bCap.json?.data?.state, { personId: bob.id, events: 1, total: 1 }) && bCap.json.data.state.events[0]?.id === b1?.id && b1?.personId === bob.id && b1?.category === 'medication', JSON.stringify(bCap.json?.data?.state?.stats))
    check('乙 capture 触发 schedule(bob)（累计 8 次）', inferenceStub.calls.schedule.length === 8 && inferenceStub.calls.schedule.at(-1) === bob.id)
    const bobState = await postAction('memory.state', { personId: bob.id })
    check('乙 memory.state：events=1 / total=1，不含甲事件', bobState.status === 200 && stateShapeOk(bobState.json?.data, { personId: bob.id, events: 1, total: 1 }) && bobState.json.data.events.every((event) => event.personId === bob.id))
    const aliceStateBeforeExport = await postAction('memory.state', { personId: alice.id })
    check('甲 memory.state 不受乙影响：events=5 / total=5，不含乙事件', aliceStateBeforeExport.status === 200 && stateShapeOk(aliceStateBeforeExport.json?.data, { personId: alice.id, events: 5, total: 5 }) && aliceStateBeforeExport.json.data.events.every((event) => event.personId === alice.id))

    const aTooth = await postAction('memory.search', { personId: alice.id, query: '牙痛' })
    const bTooth = await postAction('memory.search', { personId: bob.id, query: '牙痛' })
    check('search 不跨成员：牙痛 甲=0 / 乙=1（b1）', aTooth.json?.data?.total === 0 && bTooth.json?.data?.total === 1 && bTooth.json.data.events[0]?.id === b1?.id, `甲=${aTooth.json?.data?.total}, 乙=${bTooth.json?.data?.total}`)
    const aIbu = await postAction('memory.search', { personId: alice.id, query: '布洛芬' })
    const bIbu = await postAction('memory.search', { personId: bob.id, query: '布洛芬' })
    check('search 不跨成员：布洛芬 甲=0（e2 已删除）/ 乙=1（b1）', aIbu.json?.data?.total === 0 && bIbu.json?.data?.total === 1 && bIbu.json.data.events[0]?.id === b1?.id, `甲=${aIbu.json?.data?.total}, 乙=${bIbu.json?.data?.total}`)
    const a38 = await postAction('memory.search', { personId: alice.id, query: '38.2' })
    const b38 = await postAction('memory.search', { personId: bob.id, query: '38.2' })
    check('search 不跨成员：38.2 甲=1（e1）/ 乙=0', a38.json?.data?.total === 1 && a38.json.data.events[0]?.id === e1?.id && b38.json?.data?.total === 0, `甲=${a38.json?.data?.total}, 乙=${b38.json?.data?.total}`)
    const aMedication = await postAction('memory.search', { personId: alice.id, category: 'medication' })
    const bMedication = await postAction('memory.search', { personId: bob.id, category: 'medication' })
    check('search 分类不跨成员：medication 甲=0（e2 已删）/ 乙=1（b1）', aMedication.json?.data?.total === 0 && bMedication.json?.data?.total === 1 && bMedication.json.data.events[0]?.id === b1?.id, `甲=${aMedication.json?.data?.total}, 乙=${bMedication.json?.data?.total}`)

    const bobTextBytes = Buffer.from('仅乙成员可见的附件内容', 'utf8')
    const bobUpload = await uploadFile({ personId: bob.id, fileName: '乙附件.txt', mime: 'text/plain', bytes: bobTextBytes, kind: 'file' })
    const bobSource = bobUpload.json?.data?.source
    check('为乙成员上传文本 → 200 source.kind=text / text 正确', bobUpload.status === 200 && bobSource?.kind === 'text' && bobSource?.fileName === '乙附件.txt' && bobUpload.json?.data?.text === '仅乙成员可见的附件内容')
    const dlBobOwn = await getPath(`/memory/file/${bob.id}/${encodeURIComponent(bobSource.blobId)}`)
    check('乙可下载自己的 blob → 200 字节一致', dlBobOwn.status === 200 && Buffer.compare(dlBobOwn.buffer, bobTextBytes) === 0 && dlBobOwn.headers.get('content-type') === 'text/plain; charset=utf-8')

    const crossCapture = await postAction('memory.capture', { personId: alice.id, text: '尝试引用乙成员附件', sources: [bobSource] })
    check('甲 capture 引用乙的 blob → 400 附件不存在，不跨成员附加、不触发 schedule', crossCapture.status === 400 && crossCapture.json?.ok === false && crossCapture.json?.error?.message?.includes('不存在') && inferenceStub.calls.schedule.length === 8)
    const aliceStateAfterCross = await postAction('memory.state', { personId: alice.id })
    check('被拒的跨成员 capture 未改变甲 state：events=5 / total=5 / blobCount=4', aliceStateAfterCross.status === 200 && stateShapeOk(aliceStateAfterCross.json?.data, { personId: alice.id, events: 5, total: 5 }) && aliceStateAfterCross.json.data.stats.blobCount === 4)

    /* ------------------------------------------------------------ */
    console.log('memory.export: 数量/内容/不含已删除与跨成员内容')
    const exA = await postAction('memory.export', { personId: alice.id })
    const exported = exA.json?.data
    const md = typeof exported?.markdown === 'string' ? exported.markdown : ''
    check('memory.export → 200 {personId,exportedAt,events,markdown}', exA.status === 200 && exA.json?.ok === true && exported?.personId === alice.id && isTimestamp(exported?.exportedAt) && Array.isArray(exported?.events) && exported.events.length === 5 && typeof exported?.markdown === 'string')
    check('export.events 顺序/内容与 state 一致，全部 active 且不含已删除 e2', eq(exported?.events?.map((event) => event.id), aliceStateBeforeExport.json?.data?.events?.map((event) => event.id)) && exported.events.every((event) => event.status === 'active' && event.personId === alice.id) && !exported.events.some((event) => event.id === e2?.id), JSON.stringify(exported?.events?.map((event) => event.date)))
    check('Markdown 含成员名/更新后的标题正文/导入与上传记录/附件来源/标签', md.includes('成员：接口测试甲') && md.includes('复查血压记录') && md.includes('体检报告：血压 145/95，体温 38.2') && md.includes('医生说要复查血常规') && md.includes('外部健康数据导入（test-wearable）') && md.includes(uploadText) && md.includes('附件：体检摘要.txt（text）、screenshot.png（image）、voice-note.wav（voice）') && md.includes('标签：收缩压、舒张压、体温'), md.slice(0, 320))
    check('Markdown 不含已删除事件（昨晚吃了布洛芬）与乙成员内容（牙痛/B 成员的记录）', !md.includes('昨晚吃了布洛芬') && !md.includes('B 成员的记录') && !md.includes('牙痛') && !md.includes('仅乙成员可见'), '导出中包含已删除或跨成员内容')
    const exB = await postAction('memory.export', { personId: bob.id })
    const mdB = typeof exB.json?.data?.markdown === 'string' ? exB.json.data.markdown : ''
    check('乙 memory.export 仅含乙：events=1 [b1]，Markdown 含乙成员名/牙痛，不含甲内容', exB.status === 200 && exB.json?.ok === true && exB.json?.data?.events?.length === 1 && exB.json.data.events[0]?.id === b1?.id && mdB.includes('成员：接口测试乙') && mdB.includes('牙痛') && !mdB.includes('接口测试甲') && !mdB.includes('复查血压记录') && !mdB.includes('体检摘要'), mdB.slice(0, 200))

    /* ------------------------------------------------------------ */
    console.log('hypotheses.refresh / hypotheses.feedback：状态透传（alerts/hypotheses/analysis/summary/questions）')
    inferenceStub.evidenceIds = [e1.id, e3.id]
    const refresh = await postAction('hypotheses.refresh', { personId: alice.id })
    const refreshed = refresh.json?.data
    const expectedAfterRefresh = await inferenceStub.getState(alice.id)
    check('hypotheses.refresh → 200，调用 inference.refresh(alice,{force:true})', refresh.status === 200 && refresh.json?.ok === true && inferenceStub.calls.refresh.length === 1 && inferenceStub.calls.refresh[0].personId === alice.id && inferenceStub.calls.refresh[0].options?.force === true, JSON.stringify(inferenceStub.calls.refresh))
    check('refresh 返回 state 形状：events=5 / analysis=done / alerts=1 / hypotheses=1 / summary/questions 非空', stateShapeOk(refreshed, { personId: alice.id, events: 5, total: 5 }) && refreshed?.analysis?.status === 'done' && refreshed?.alerts?.length === 1 && refreshed?.hypotheses?.length === 1 && typeof refreshed?.summary === 'string' && refreshed.summary.length > 0 && refreshed?.questions?.length === 2, JSON.stringify({ analysis: refreshed?.analysis, alerts: refreshed?.alerts?.length, hypotheses: refreshed?.hypotheses?.length }))
    check('refresh 状态与 stub getState 完全一致（alerts/hypotheses/analysis/summary/questions 透传）', eq(refreshed?.alerts, expectedAfterRefresh.alerts) && eq(refreshed?.hypotheses, expectedAfterRefresh.hypotheses) && eq(refreshed?.analysis, expectedAfterRefresh.analysis) && refreshed?.summary === expectedAfterRefresh.summary && eq(refreshed?.questions, expectedAfterRefresh.questions))
    check('预警/假设形状：alert(id/urgency/title/message/evidence) 与 hypothesis(id/label/urgency/confidence/status/supportingEventIds/feedback)', refreshed?.alerts?.[0]?.id === 'alert_test_1' && refreshed.alerts[0]?.urgency === 'urgent' && typeof refreshed.alerts[0]?.title === 'string' && typeof refreshed.alerts[0]?.message === 'string' && Array.isArray(refreshed.alerts[0]?.evidence) && refreshed.alerts[0].evidence.every((item) => [e1.id, e3.id].includes(item.eventId) && typeof item.quote === 'string') && refreshed?.hypotheses?.[0]?.id === 'h_test_1' && typeof refreshed.hypotheses[0]?.label === 'string' && refreshed.hypotheses[0]?.urgency === 'see-doctor' && refreshed.hypotheses[0]?.confidence === 'low' && refreshed.hypotheses[0]?.status === 'new' && eq(refreshed.hypotheses[0]?.supportingEventIds, [e1.id, e3.id]) && refreshed.hypotheses[0]?.feedback === null, JSON.stringify({ alert: refreshed?.alerts?.[0], hypothesis: refreshed?.hypotheses?.[0] }))
    check('refresh 不触发 schedule（累计仍 8 次）', inferenceStub.calls.schedule.length === 8)

    const feedback = await postAction('hypotheses.feedback', { personId: alice.id, hypothesisId: 'h_test_1', feedback: 'helpful' })
    const expectedAfterFeedback = await inferenceStub.getState(alice.id)
    check('hypotheses.feedback → 200，调用 inference.feedback(alice, h_test_1, helpful)', feedback.status === 200 && feedback.json?.ok === true && inferenceStub.calls.feedback.length === 1 && eq(inferenceStub.calls.feedback[0], { personId: alice.id, hypothesisId: 'h_test_1', feedback: 'helpful' }), JSON.stringify(inferenceStub.calls.feedback))
    check('feedback 返回 state：hypotheses[0].feedback=helpful，alerts/analysis 保持', stateShapeOk(feedback.json?.data, { personId: alice.id, events: 5, total: 5 }) && feedback.json?.data?.hypotheses?.[0]?.id === 'h_test_1' && feedback.json?.data?.hypotheses?.[0]?.feedback === 'helpful' && eq(feedback.json?.data?.hypotheses, expectedAfterFeedback.hypotheses) && eq(feedback.json?.data?.alerts, expectedAfterFeedback.alerts) && feedback.json?.data?.analysis?.status === 'done')
    const feedbackMissing = await postAction('hypotheses.feedback', { personId: alice.id, hypothesisId: 'h_test_1' })
    check('hypotheses.feedback 缺 feedback → 400 缺少参数，不调用 inference.feedback', feedbackMissing.status === 400 && feedbackMissing.json?.ok === false && feedbackMissing.json?.error?.message === '缺少参数' && inferenceStub.calls.feedback.length === 1)
    const refreshMissing = await postAction('hypotheses.refresh', {})
    check('hypotheses.refresh 缺 personId → 400 缺少成员参数，不调用 inference.refresh', refreshMissing.status === 400 && refreshMissing.json?.ok === false && refreshMissing.json?.error?.message === '缺少成员参数' && inferenceStub.calls.refresh.length === 1)

    const sFinal = await postAction('memory.state', { personId: alice.id })
    const finalState = sFinal.json?.data
    check('memory.state 最终：events=5 / total=5 / byCategory / lastEventDate=2026-12-22 / blobCount=4', sFinal.status === 200 && stateShapeOk(finalState, { personId: alice.id, events: 5, total: 5 }) && eq(sortedObject(finalState?.stats?.byCategory), sortedObject({ test: 2, clinician: 1, wearable: 2 })) && finalState?.stats?.lastEventDate === '2026-12-22' && isTimestamp(finalState?.stats?.lastEventAt) && finalState?.stats?.blobCount === 4, JSON.stringify(finalState?.stats))
    check('memory.state 最终保留 refresh/feedback 结果（alerts/hypotheses/analysis=done/summary/questions）', eq(finalState?.alerts, expectedAfterFeedback.alerts) && eq(finalState?.hypotheses, expectedAfterFeedback.hypotheses) && finalState?.analysis?.status === 'done' && finalState?.summary === expectedAfterFeedback.summary && eq(finalState?.questions, expectedAfterFeedback.questions))

    /* ------------------------------------------------------------ */
    console.log('安全边界: memory/file 不存在/跨成员/路径遍历/非法标识')
    const missingBlob = await getPath(`/memory/file/${alice.id}/${'a'.repeat(64)}.txt`)
    check('缺失 blob → 被拒（非 200/{ok:false}），不返回任何成员内容', rejected(missingBlob, [alice.name, '接口测试', '体检摘要', '仅乙成员可见']), `status=${missingBlob.status}`)
    todo('fileErrorMapping', '缺失 blob → 404 {ok:false}，错误消息不含 dataDir 绝对路径 / ENOENT', cleanFileError(missingBlob, [404], [alice.name, '接口测试']), `实际 status=${missingBlob.status}, message=${missingBlob.json?.error?.message}`)

    const invalidBlob = await getPath(`/memory/file/${alice.id}/AB`)
    check('非法 blobId「AB」→ 被拒（非 200/{ok:false}），不泄漏路径', rejected(invalidBlob, [alice.name, '接口测试']), `status=${invalidBlob.status}`)
    todo('fileErrorMapping', '非法 blobId「AB」→ 400 {ok:false}，错误消息不含 dataDir 绝对路径', cleanFileError(invalidBlob, [400, 404], [alice.name, '接口测试']), `实际 status=${invalidBlob.status}, message=${invalidBlob.json?.error?.message}`)

    const traversal1 = await getPath(`/memory/file/${alice.id}/..%2F..%2Fhealth.json`)
    check('路径遍历 ../..%2Fhealth.json → 被拒，不返回 health.json（无成员名/records）', rejected(traversal1, [alice.name, '接口测试', '"records"', '"person"']), `status=${traversal1.status}`)
    todo('fileErrorMapping', '路径遍历（/%2F）→ 4xx {ok:false}，不泄漏 dataDir', cleanFileError(traversal1, [400, 404], [alice.name, '接口测试', '"records"']), `实际 status=${traversal1.status}, message=${traversal1.json?.error?.message}`)

    const traversal2 = await getPath(`/memory/file/${alice.id}/..%5C..%5Chealth.json`)
    check('路径遍历（编码反斜杠 ..%5C）→ 被拒，不返回 health.json', rejected(traversal2, [alice.name, '接口测试', '"records"']), `status=${traversal2.status}`)
    todo('fileErrorMapping', '路径遍历（%5C）→ 4xx {ok:false}，不泄漏 dataDir', cleanFileError(traversal2, [400, 404], [alice.name, '接口测试', '"records"']), `实际 status=${traversal2.status}, message=${traversal2.json?.error?.message}`)

    const traversal3 = await getPath(`/memory/file/${alice.id}/..%2F..%2F${bob.id}%2Fhealth.json`)
    check('遍历到乙成员 health.json → 被拒，不返回乙资料', rejected(traversal3, [bob.name, '接口测试乙', '"records"', '"person"']), `status=${traversal3.status}`)
    const traversalPerson = await getPath(`/memory/file/..%2F..%2Fhealth.json/x`)
    check('personId 路径遍历 → 被拒（404 成员不存在或错误），不返回 health.json', rejected(traversalPerson, [alice.name, '接口测试', '"records"', '"person"']), `status=${traversalPerson.status}, message=${traversalPerson.json?.error?.message}`)
    const tb = await getPath(`/memory/file/${alice.id}/%2e%2e%2f%2e%2e%2fhealth.json`)
    check('URL 编码 dot-segment（%2e%2e%2f）→ 被拒，不返回 health.json', rejected(tb, [alice.name, '接口测试', '"records"']), `status=${tb.status}`)

    const foreignBlob = await getPath(`/memory/file/${alice.id}/${encodeURIComponent(bobSource.blobId)}`)
    check('甲路径读取乙 blob → 被拒，不返回乙附件内容', rejected(foreignBlob, ['仅乙成员可见', bob.name, '接口测试乙']), `status=${foreignBlob.status}`)
    todo('fileErrorMapping', '甲路径读取乙 blob → 404 {ok:false}，不泄漏 dataDir/ENOENT', cleanFileError(foreignBlob, [404], ['仅乙成员可见', bob.name]), `实际 status=${foreignBlob.status}, message=${foreignBlob.json?.error?.message}`)

    const oldReportTraversal = await getPath(`/file/${alice.id}/..%2Fhealth.json`)
    check('旧报告下载路径遍历 → 被拒，不返回 health.json', rejected(oldReportTraversal, [alice.name, '接口测试', '"records"', root, JSON.stringify(root).slice(1, -1)]), `status=${oldReportTraversal.status}, message=${oldReportTraversal.json?.error?.message}`)

    /* ------------------------------------------------------------ */
    console.log('删除级联: person.delete 后乙的 memory 接口 404、目录清理、甲不受影响')
    const beforeDeleteStats = await readdir(memory.blobsDir(bob.id))
    check('（前置）乙 blobs 目录含 1 个附件', beforeDeleteStats.length === 1 && existsSync(join(store.dataDir, bob.id)))
    const deletedPerson = await postAction('person.delete', { id: bob.id })
    check('person.delete → 200 {deleted:true}', deletedPerson.status === 200 && deletedPerson.json?.ok === true && deletedPerson.json?.data?.deleted === true)
    check('删除乙后数据目录（含 memory/blobs）不存在', !existsSync(join(store.dataDir, bob.id)))
    const bobStateAfter = await postAction('memory.state', { personId: bob.id })
    check('删除乙后 memory.state → 404 成员不存在', bobStateAfter.status === 404 && bobStateAfter.json?.ok === false && bobStateAfter.json?.error?.message === '成员不存在')
    const bobSearchAfter = await postAction('memory.search', { personId: bob.id, query: '牙痛' })
    check('删除乙后 memory.search → 404 成员不存在', bobSearchAfter.status === 404 && bobSearchAfter.json?.ok === false && bobSearchAfter.json?.error?.message === '成员不存在')
    const bobExportAfter = await postAction('memory.export', { personId: bob.id })
    check('删除乙后 memory.export → 404 成员不存在', bobExportAfter.status === 404 && bobExportAfter.json?.ok === false && bobExportAfter.json?.error?.message === '成员不存在')
    const bobCaptureAfter = await postAction('memory.capture', { personId: bob.id, text: '删除后的幽灵记录' })
    check('删除乙后 memory.capture → 404 成员不存在，不写库、不触发 schedule', bobCaptureAfter.status === 404 && bobCaptureAfter.json?.ok === false && bobCaptureAfter.json?.error?.message === '成员不存在' && inferenceStub.calls.schedule.length === 8)
    const bobUploadAfter = await uploadFile({ personId: bob.id, fileName: 'ghost.txt', mime: 'text/plain', bytes: Buffer.from('x'), kind: 'file' })
    check('删除乙后 memory/upload → 404 成员不存在', bobUploadAfter.status === 404 && bobUploadAfter.json?.ok === false && bobUploadAfter.json?.error?.message === '成员不存在')
    const bobBlobAfter = await getPath(`/memory/file/${bob.id}/${encodeURIComponent(bobSource.blobId)}`)
    check('删除乙后下载其 blob → 404 成员不存在，不返回内容', bobBlobAfter.status === 404 && bobBlobAfter.json?.ok === false && !bobBlobAfter.text.includes('仅乙成员可见') && !bobBlobAfter.text.includes(root), `status=${bobBlobAfter.status}, message=${bobBlobAfter.json?.error?.message}`)

    const aliceAfterDelete = await postAction('memory.state', { personId: alice.id })
    check('删除乙不影响甲：state events=5 / total=5 / blobCount=4 / alerts+hypotheses 保留', aliceAfterDelete.status === 200 && stateShapeOk(aliceAfterDelete.json?.data, { personId: alice.id, events: 5, total: 5 }) && aliceAfterDelete.json.data.stats.blobCount === 4 && eq(aliceAfterDelete.json.data.alerts, expectedAfterFeedback.alerts) && eq(aliceAfterDelete.json.data.hypotheses, expectedAfterFeedback.hypotheses) && aliceAfterDelete.json.data.analysis?.status === 'done')
    const aliceBlobAfter = await getPath(`/memory/file/${alice.id}/${encodeURIComponent(textSource.blobId)}`)
    check('删除乙后甲自己的 blob 仍可下载（字节一致）', aliceBlobAfter.status === 200 && Buffer.compare(aliceBlobAfter.buffer, textBytes) === 0 && aliceBlobAfter.headers.get('content-type') === 'text/plain; charset=utf-8')

    /* ------------------------------------------------------------ */
    console.log('action 错误边界: 不存在的成员')
    const ghostCapture = await postAction('memory.capture', { personId: 'p_0000000000', text: '幽灵' })
    check('memory.capture 不存在成员 → 404 成员不存在', ghostCapture.status === 404 && ghostCapture.json?.ok === false && ghostCapture.json?.error?.message === '成员不存在')
    const ghostImport = await postAction('memory.import', { personId: 'p_0000000000', source: { adapter: 'x' }, observations: [{ date: '2026-12-20', metric: 'steps', value: 1 }] })
    check('memory.import 不存在成员 → 404 成员不存在', ghostImport.status === 404 && ghostImport.json?.ok === false && ghostImport.json?.error?.message === '成员不存在')
    const ghostExport = await postAction('memory.export', { personId: 'p_0000000000' })
    check('memory.export 不存在成员 → 404 成员不存在', ghostExport.status === 404 && ghostExport.json?.ok === false && ghostExport.json?.error?.message === '成员不存在')

    /* ------------------------------------------------------------ */
    console.log('record.confirm: 提交体检后自动生成并挂载健康建议')
    const advicePerson = await store.createPerson({ name: '接口测试自动建议', sex: 'female', birthDate: '1992-02-02' })
    const confirmed = await postAction('record.confirm', {
      personId: advicePerson.id,
      kind: 'checkup',
      date: '2026-12-26',
      indicators: [{ name: '体重', value: 60, unit: 'kg' }, { name: '收缩压', value: 118, unit: 'mmHg' }],
      summary: '自动建议测试小结',
      source: { type: 'text' },
      generateAdvice: true,
    })
    const confirmedAdvice = confirmed.json?.data?.advice
    check('record.confirm → 200，同步返回 advice 且没有 warnings', confirmed.status === 200 && confirmed.json?.ok === true && confirmedAdvice?.summary === 'stub advice' && Array.isArray(confirmed.json?.data?.warnings) && confirmed.json.data.warnings.length === 0, JSON.stringify(confirmed.json))
    check('提交后自动调用 generateAdvice 一次', advisorStub.calls.generateAdvice.length === 1)
    check('返回的 advice 指向刚保存的记录', typeof confirmedAdvice?.id === 'string' && confirmedAdvice.recordId === confirmed.json?.data?.record?.id && confirmedAdvice.personId === advicePerson.id, JSON.stringify({ advice: confirmedAdvice?.id, recordId: confirmedAdvice?.recordId }))
    const afterConfirmDetail = await postAction('person.get', { id: advicePerson.id })
    check('person.get 能读到刚生成的建议与记录 adviceId', afterConfirmDetail.status === 200 && afterConfirmDetail.json?.data?.advice?.id === confirmedAdvice?.id && afterConfirmDetail.json?.data?.records?.[0]?.adviceId === confirmedAdvice?.id)
    check('提交体检后 inference.schedule 仍被触发', inferenceStub.calls.schedule.at(-1) === advicePerson.id)
    const adviceAgain = await postAction('advice.generate', { personId: advicePerson.id, recordId: confirmed.json?.data?.record?.id })
    check('advice.generate 手动重新生成也返回 advice', adviceAgain.status === 200 && adviceAgain.json?.ok === true && adviceAgain.json?.data?.advice?.id !== confirmedAdvice?.id)
  } catch (error) {
    failures.push('unexpected error')
    console.error(error)
  } finally {
    if (server !== undefined) {
      await new Promise((resolve) => {
        try {
          server.close(() => resolve())
          server.closeAllConnections?.()
        } catch {
          resolve()
        }
      })
    }
    if (root !== undefined) await rm(root, { recursive: true, force: true })
  }
}

await main()

if (knownSkipped > 0) console.log(`TODO skipped (known API issues reported to Lead): ${knownSkipped}  [KNOWN_ISSUES flags: ${Object.entries(KNOWN_ISSUES).filter(([, active]) => active).map(([key]) => key).join(', ')}]`)
console.log(failures.length === 0 ? 'ALL PASS' : `FAILURES: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
