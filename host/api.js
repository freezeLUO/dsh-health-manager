/**
 * HTTP surface for the health panel. One prefix route on the Harness web server:
 *
 *   POST /health-manager/api                    JSON action envelope
 *   POST /health-manager/api/upload             one binary PDF/report upload
 *   GET  /health-manager/api/file/...           archived report download
 *   POST /health-manager/api/memory/upload      one memory attachment / voice WAV
 *   GET  /health-manager/api/memory/file/...    archived memory blob download
 *
 * Report recognition is always done by the multimodal model: images are passed
 * through, PDFs are rasterized to page images first. Nothing is written to the
 * history until the user confirms the extracted draft through `record.confirm`.
 */
import { randomUUID } from 'node:crypto'
import { ageFrom, isDateText, localDate, safeFileName } from './store.js'
import { buildIndicator } from './indicators.js'
import { renderPdfPages } from './pdf-images.js'
import { describeMemoryMaterial } from './memory-ai.js'
import { CATEGORY_LABELS } from './memory.js'
import { assessReportQuality, compareIndicators, normalizeIndicatorEvidence } from './health-insights.js'
import { followupSummary, suggestFollowups } from './followups.js'
import { buildVisitSummary } from './visit-summary.js'
import { mealVisitText } from './meals.js'

const JSON_LIMIT = 24 * 1024 * 1024
const MAX_IMAGES = 6
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/** Read a request body with a hard byte limit. */
async function readBody(req, limit) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > limit) {
      const error = new Error(`请求内容超过上限（${Math.round(limit / 1024 / 1024)} MB）`)
      error.statusCode = 413
      throw error
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/** Read and parse a JSON request body. */
async function readJsonBody(req) {
  const buffer = await readBody(req, JSON_LIMIT)
  if (buffer.length === 0) return {}
  try {
    return JSON.parse(buffer.toString('utf8'))
  } catch {
    const error = new Error('请求 JSON 格式错误')
    error.statusCode = 400
    throw error
  }
}

/** Send one JSON response. */
function sendJson(res, status, value) {
  if (res.headersSent) return
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

/** Decode a URL path; malformed percent-encoding is a client error. */
function decodePath(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    throw Object.assign(new Error('文件路径无效'), { statusCode: 400 })
  }
}

/** Same-origin guard for browser callers that send an Origin header. */
function sameOrigin(req) {
  const origin = req.headers.origin
  if (typeof origin !== 'string' || origin.length === 0) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

/** Resolve a media type for an uploaded buffer from its filename. */
function mediaTypeOf(fileName, declared) {
  const extension = String(fileName).toLowerCase().split('.').at(-1)
  switch (extension) {
    case 'pdf': return 'application/pdf'
    case 'png': return 'image/png'
    case 'jpg':
    case 'jpeg': return 'image/jpeg'
    case 'webp': return 'image/webp'
    case 'gif': return 'image/gif'
    case 'txt':
    case 'md':
    case 'csv': return 'text/plain'
    default: return typeof declared === 'string' && declared.startsWith('image/') ? declared : 'application/octet-stream'
  }
}

/** Person summary used by the panel landing state. */
function summarizePerson(person, records, advice, followups = []) {
  const checkups = records.filter((record) => record.kind === 'checkup')
  const daily = records.filter((record) => record.kind === 'daily')
  const latest = records.at(-1)
  const followUp = followupSummary(followups)
  return {
    id: person.id,
    name: person.name,
    sex: person.sex,
    birthDate: person.birthDate,
    age: ageFrom(person.birthDate),
    heightCm: person.heightCm,
    relation: person.relation,
    notes: person.notes,
    createdAt: person.createdAt,
    recordCount: records.length,
    checkupCount: checkups.length,
    lastCheckup: checkups.at(-1)?.date,
    lastDaily: daily.at(-1)?.date,
    lastRecordAt: latest?.createdAt,
    abnormalLatest: latest?.abnormalCount ?? 0,
    adviceDate: advice?.recordDate,
    followupOpen: followUp.open,
    followupOverdue: followUp.overdue,
    followupDueSoon: followUp.dueSoon,
    nextFollowupDue: followUp.nextDueDate,
  }
}

/** Normalize one model-extracted indicator row into a confirm-form row. */
function draftRow(row, person, rawText) {
  const indicator = buildIndicator(row.name, row.value, row.unit, row.refLow, row.refHigh, person?.sex === 'female' ? 'female' : person?.sex === 'male' ? 'male' : undefined)
  const unitMissing = row.unit === undefined || row.unit === null || String(row.unit).trim().length === 0
  const rangeMissing = (row.refLow === undefined || row.refLow === null || String(row.refLow).trim() === '')
    && (row.refHigh === undefined || row.refHigh === null || String(row.refHigh).trim() === '')
  const unitInferred = unitMissing && Boolean(indicator.unit)
  const rangeInferred = rangeMissing && (indicator.refLow !== undefined || indicator.refHigh !== undefined)
  const evidence = normalizeIndicatorEvidence({ ...indicator, evidence: row.evidence }, rawText)
  return {
    key: indicator.key,
    name: indicator.name,
    value: indicator.value,
    unit: indicator.unit,
    ...(indicator.refLow === undefined ? {} : { refLow: indicator.refLow }),
    ...(indicator.refHigh === undefined ? {} : { refHigh: indicator.refHigh }),
    status: indicator.status,
    group: indicator.group,
    ...(evidence === undefined ? {} : { evidence }),
    ...(unitInferred ? { unitInferred: true } : {}),
    ...(rangeInferred ? { rangeInferred: true } : {}),
  }
}

/**
 * Create the Host route handler.
 * @param {object} options
 * @param {import('./store.js').HealthStore} options.store
 * @param {import('./llm.js').HealthAdvisor} options.advisor
 * @param {() => object} options.config
 */
export function createApiHandler({ store, advisor, config, memory, inference, getSpeech, getAttachments, deepAnalysis, meals }) {
  /** Friendly 503 when the optional deep-analysis manager was not injected. */
  const requireDeepAnalysis = () => {
    if (deepAnalysis === undefined || deepAnalysis === null) {
      throw Object.assign(new Error('深度分析功能未启用'), { statusCode: 503 })
    }
    return deepAnalysis
  }

  /** Friendly 503 when meal memory was not injected. */
  const requireMeals = () => {
    if (meals === undefined || meals === null) {
      throw Object.assign(new Error('饮食记忆功能未启用'), { statusCode: 503 })
    }
    return meals
  }

  /** Generate advice for one stored record. */
  const generateAndSave = async (personId, recordId) => {
    const person = await store.getPerson(personId)
    if (person === undefined) {
      store.personDir(personId)
      throw Object.assign(new Error('成员不存在'), { statusCode: 404 })
    }
    const records = await store.listRecords(personId)
    const record = records.find((entry) => entry.id === recordId)
    if (record === undefined) throw Object.assign(new Error('记录不存在'), { statusCode: 404 })
    let mealContext = ''
    if (meals !== undefined) {
      try {
        mealContext = await meals.promptContext(personId, { today: localDate() })
      } catch {
        mealContext = ''
      }
    }
    const advice = await advisor.generateAdvice({ person, record, records, ...(mealContext ? { mealContext } : {}) })
    await store.saveAdvice(personId, advice)
    return advice
  }

  /** Build the payload the memory / hypotheses tabs render. */
  const memoryState = async (personId) => {
    if (memory === undefined) throw Object.assign(new Error('长期记忆功能未启用'), { statusCode: 500 })
    const listed = await memory.list(personId, { limit: 300 })
    const stats = await memory.stats(personId)
    const state = inference !== undefined
      ? await inference.getState(personId)
      : { analysis: { status: 'idle' }, alerts: [], hypotheses: [], clues: [], decisions: {}, archive: [], watchingCount: 0, summary: '', questions: [] }
    return {
      personId,
      events: listed.events,
      stats,
      categories: Object.entries(CATEGORY_LABELS).map(([key, label]) => ({ key, label })),
      hypotheses: state.hypotheses || [],
      clues: state.clues || state.hypotheses || [],
      decisions: state.decisions || {},
      archive: state.archive || [],
      watchingCount: Number(state.watchingCount) || 0,
      alerts: state.alerts || [],
      analysis: state.analysis || { status: 'idle' },
      summary: state.summary || '',
      questions: state.questions || [],
      today: localDate(),
    }
  }

  /** Ask the background engine to reconsider this person after a change. */
  const nudgeInference = async (personId) => {
    if (inference === undefined) return
    try { await inference.schedule(personId) } catch {}
  }

  /** Store one memory attachment and extract readable text from it. */
  const handleMemoryUpload = async (req, res) => {
    if (memory === undefined) throw Object.assign(new Error('长期记忆功能未启用'), { statusCode: 500 })
    const personId = String(req.headers['x-hm-person'] ?? '')
    if (personId.length === 0) throw Object.assign(new Error('缺少成员参数'), { statusCode: 400 })
    await memory.requirePerson(personId)
    const encodedName = String(req.headers['x-hm-filename'] ?? '')
    let fileName = 'memory-attachment'
    try { fileName = safeFileName(decodeURIComponent(encodedName)) } catch { fileName = safeFileName(encodedName) }
    const kindHeader = String(req.headers['x-hm-kind'] ?? 'file').toLowerCase()
    const declaredMime = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
    const maxBytes = Number(config()?.maxUploadBytes) > 0 ? Number(config().maxUploadBytes) : 15 * 1024 * 1024
    const buffer = await readBody(req, maxBytes)
    if (buffer.length === 0) throw Object.assign(new Error('上传的文件为空'), { statusCode: 400 })
    const extension = fileName.toLowerCase().split('.').at(-1)
    let mime = declaredMime || mediaTypeOf(fileName, '')
    const audioHeader = buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE'
    const isAudio = kindHeader === 'voice' || mime.startsWith('audio/') || ['wav', 'mp3', 'm4a', 'webm', 'ogg', 'flac'].includes(extension)
    const isPdf = mime === 'application/pdf' || extension === 'pdf'
    const isImage = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime) || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(extension)
    const isText = mime.startsWith('text/') || ['txt', 'md', 'csv', 'json'].includes(extension) || mime === 'application/json'
    if (isAudio) {
      if (!audioHeader) {
        throw Object.assign(new Error('语音需要为 WAV 格式；请重新录音，或从页面选择音频文件（会自动转换为 16k WAV）'), { statusCode: 400 })
      }
      fileName = `${fileName.replace(/\.[^.]+$/, '') || 'voice-note'}.wav`
      mime = 'audio/wav'
    }
    const saved = await memory.saveBlob(personId, buffer, fileName, mime)
    const source = {
      blobId: saved.blobId,
      kind: isAudio ? 'voice' : isPdf ? 'pdf' : isImage ? 'image' : isText ? 'text' : 'file',
      fileName: saved.fileName,
      mime: isAudio ? 'audio/wav' : saved.mime,
      bytes: saved.bytes,
      sha256: saved.sha256,
    }
    const warnings = []
    let text = ''
    try {
      if (isAudio) {
        const speech = typeof getSpeech === 'function' ? getSpeech() : undefined
        if (speech === undefined || typeof speech.transcribe !== 'function') {
          throw new Error('当前 profile 未启用语音识别服务（Voice input），无法转写')
        }
        const language = String(req.headers['x-hm-language'] ?? 'zh').slice(0, 20) || 'zh'
        const transcript = await speech.transcribe({
          audioBase64: buffer.toString('base64'),
          language,
        }, AbortSignal.timeout(120000))
        text = String(transcript?.text ?? '').trim()
        if (text.length === 0) warnings.push('语音已保存，但识别结果为空；可以在下方补充文字后保存')
        else source.transcript = text.slice(0, 20000)
      } else if (isPdf) {
        const rendered = await renderPdfPages(buffer)
        const described = await describeMemoryMaterial({
          advisor,
          getAttachments: () => (typeof getAttachments === 'function' ? getAttachments() : undefined),
          images: rendered.images,
          fileName: saved.fileName,
          sessionId: `health-manager:${personId}:material`,
        })
        text = described.text
      } else if (isImage) {
        const described = await describeMemoryMaterial({
          advisor,
          getAttachments: () => (typeof getAttachments === 'function' ? getAttachments() : undefined),
          images: [{ data: buffer, mediaType: mime, name: saved.fileName }],
          fileName: saved.fileName,
          sessionId: `health-manager:${personId}:material`,
        })
        text = described.text
      } else if (isText) {
        text = buffer.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().slice(0, 20000)
        if (text.length === 0) warnings.push('文件内容为空')
      } else {
        throw new Error('暂不支持这种文件类型；可以上传 PDF、图片、文本文件或语音，也可以直接输入文字')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      warnings.push(`已保存原始文件，但自动读取失败：${message}。可以在下方手动补充文字后保存。`)
    }
    return sendJson(res, 200, { ok: true, data: { source, text, warnings } })
  }

  /** Serve one stored memory blob to the authenticated panel. */
  const handleMemoryFile = async (req, res, pathname) => {
    if (memory === undefined) throw Object.assign(new Error('长期记忆功能未启用'), { statusCode: 500 })
    const prefix = '/health-manager/api/memory/file/'
    const rest = decodePath(pathname.slice(prefix.length))
    const slash = rest.indexOf('/')
    if (slash <= 0) throw Object.assign(new Error('文件路径无效'), { statusCode: 400 })
    const personId = rest.slice(0, slash)
    const blobId = rest.slice(slash + 1)
    let file
    try {
      file = await memory.readBlob(personId, blobId)
    } catch (error) {
      if (error?.code === 'ENOENT') throw Object.assign(new Error('附件不存在或已被删除'), { statusCode: 404 })
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('无效的文件标识') || message.includes('非法的文件路径')) {
        throw Object.assign(new Error(message), { statusCode: 400 })
      }
      throw error
    }
    const encoded = encodeURIComponent(blobId)
    res.writeHead(200, {
      'content-type': file.mime,
      'content-length': file.data.length,
      'cache-control': 'private, max-age=300',
      'content-disposition': `inline; filename*=UTF-8''${encoded}`,
    })
    res.end(file.data)
  }

  /**
   * Run model recognition and shape a draft the user must confirm.
   * @param {object} options
   */
  const buildDraft = async ({ personId, date, extraction, source, rawText, warnings }) => {
    const person = await store.getPerson(personId)
    if (person === undefined) throw Object.assign(new Error('成员不存在'), { statusCode: 404 })
    const rows = []
    const unmatched = []
    for (const row of Array.isArray(extraction?.indicators) ? extraction.indicators : []) {
      if (row === null || typeof row !== 'object') continue
      const name = String(row.name ?? '').trim()
      if (name.length === 0) continue
      const normalized = draftRow({ ...row, name }, person, rawText)
      rows.push(normalized)
      if (normalized.key.startsWith('custom:')) unmatched.push(name)
    }
    if (unmatched.length > 0) warnings.push(`有 ${unmatched.length} 项指标未匹配内置指标库（将按自定义指标保存）：${unmatched.slice(0, 8).join('、')}`)
    if (rows.length === 0) warnings.push('模型没有提取到结构化指标，你可以手动添加后再保存')
    const quality = assessReportQuality(rows, { rawText, kind: 'checkup' })
    const reportDate = isDateText(date)
      ? date
      : isDateText(extraction?.reportDate)
        ? extraction.reportDate
        : localDate()
    return {
      draftId: randomUUID(),
      personId,
      kind: 'checkup',
      date: reportDate,
      modelDate: extraction?.reportDate,
      institution: typeof extraction?.institution === 'string' ? extraction.institution.slice(0, 120) : '',
      summary: typeof extraction?.summary === 'string' ? extraction.summary.slice(0, 3000) : '',
      indicators: rows,
      quality,
      warnings,
      source,
      ...(typeof rawText === 'string' && rawText.length > 0 ? { rawText: rawText.slice(0, 20000) } : {}),
    }
  }

  /** Handle a PDF (or text file) upload: archive and recognize the pages. */
  const handleUpload = async (req, res) => {
    const personId = String(req.headers['x-hm-person'] ?? '')
    const encodedName = String(req.headers['x-hm-filename'] ?? '')
    let fileName = 'report'
    try {
      fileName = safeFileName(decodeURIComponent(encodedName))
    } catch {
      fileName = safeFileName(encodedName)
    }
    if (personId.length === 0) throw Object.assign(new Error('缺少成员参数'), { statusCode: 400 })
    const person = await store.getPerson(personId)
    if (person === undefined) throw Object.assign(new Error('成员不存在'), { statusCode: 404 })
    const maxBytes = Number(config()?.maxUploadBytes) > 0 ? Number(config().maxUploadBytes) : 15 * 1024 * 1024
    const buffer = await readBody(req, maxBytes)
    if (buffer.length === 0) throw Object.assign(new Error('上传的文件为空'), { statusCode: 400 })
    const mime = mediaTypeOf(fileName, req.headers['content-type'])
    if (mime.startsWith('image/') && !IMAGE_TYPES.has(mime)) {
      throw Object.assign(new Error(`不支持的图片格式：${mime}`), { statusCode: 400 })
    }
    const dateHeader = String(req.headers['x-hm-date'] ?? '')
    const date = isDateText(dateHeader) ? dateHeader : undefined
    const stored = await store.saveReportFile(personId, fileName, buffer, date ?? localDate())
    const warnings = []
    let extraction
    let source
    let rawText
    if (mime === 'application/pdf') {
      let rendered
      try {
        rendered = await renderPdfPages(buffer)
      } catch (error) {
        throw Object.assign(new Error(`${error instanceof Error ? error.message : String(error)}\n文件已归档到 reports/。`), { statusCode: 400 })
      }
      extraction = await advisor.extractReport({ images: rendered.images })
      source = { type: 'pdf', fileName: stored.name, reportPath: stored.reportPath, mime }
    } else if (mime.startsWith('image/')) {
      if (!IMAGE_TYPES.has(mime)) throw Object.assign(new Error(`不支持的图片格式：${mime}`), { statusCode: 400 })
      extraction = await advisor.extractReport({ images: [{ data: buffer, mediaType: mime, name: fileName }] })
      source = { type: 'image', fileName: stored.name, reportPath: stored.reportPath, mime }
    } else {
      const text = buffer.toString('utf8')
      if (text.replace(/\s/g, '').length < 40) {
        throw Object.assign(new Error('这个文件看起来不是文本报告。文件已归档，请上传 PDF/图片，或粘贴报告文字。'), { statusCode: 400 })
      }
      rawText = text
      extraction = await advisor.extractReport({ text })
      source = { type: 'file', fileName: stored.name, reportPath: stored.reportPath, mime }
    }
    const draft = await buildDraft({ personId, date, extraction, source, rawText, warnings })
    return sendJson(res, 200, { ok: true, data: { draft } })
  }

  /** Handle archived file download. */
  const handleFile = async (req, res, pathname) => {
    const prefix = '/health-manager/api/file/'
    const rest = decodePath(pathname.slice(prefix.length))
    const slash = rest.indexOf('/')
    if (slash <= 0) throw Object.assign(new Error('文件路径无效'), { statusCode: 400 })
    const personId = rest.slice(0, slash)
    const relative = rest.slice(slash + 1)
    let file
    try {
      file = await store.readReportFile(personId, relative)
    } catch (error) {
      const statusCode = typeof error?.statusCode === 'number' ? error.statusCode : 0
      const message = error instanceof Error ? error.message : String(error)
      if (error?.code === 'ENOENT' || statusCode === 404) {
        throw Object.assign(new Error('文件不存在或已被删除'), { statusCode: 404 })
      }
      if (statusCode === 400) {
        throw Object.assign(new Error(message === '无效的成员 ID' ? '成员参数无效' : '文件路径无效'), { statusCode: 400 })
      }
      // Never echo filesystem paths or internal errors to the client.
      throw Object.assign(new Error('读取文件失败'), { statusCode: 500 })
    }
    const encoded = encodeURIComponent(file.name)
    res.writeHead(200, {
      'content-type': file.mime,
      'content-length': file.data.length,
      'content-disposition': `inline; filename*=UTF-8''${encoded}`,
      'cache-control': 'private, max-age=300',
    })
    res.end(file.data)
  }

  /** Serve one meal photo that has not yet reached its retention limit. */
  const handleMealPhoto = async (req, res, pathname) => {
    const manager = requireMeals()
    const prefix = '/health-manager/api/meal/photo/'
    const rest = decodePath(pathname.slice(prefix.length))
    const slash = rest.indexOf('/')
    if (slash <= 0 || slash === rest.length - 1) throw Object.assign(new Error('照片路径无效'), { statusCode: 400 })
    const personId = rest.slice(0, slash)
    const mealId = rest.slice(slash + 1)
    let file
    try {
      file = await manager.readPhoto(personId, mealId)
    } catch (error) {
      const statusCode = typeof error?.statusCode === 'number' ? error.statusCode : 500
      if (statusCode === 404) throw Object.assign(new Error('饮食照片不存在或已过期'), { statusCode: 404 })
      if (statusCode === 400) throw Object.assign(new Error(error.message || '照片路径无效'), { statusCode: 400 })
      throw error
    }
    const encoded = encodeURIComponent(file.fileName)
    res.writeHead(200, {
      'content-type': file.mime,
      'content-length': file.data.length,
      'content-disposition': `inline; filename*=UTF-8''${encoded}`,
      'cache-control': 'private, max-age=300',
    })
    res.end(file.data)
  }

  /** Dispatch one JSON action. */
  const handleAction = async (action, payload, res) => {
    switch (action) {
      case 'state': {
        const people = await store.listPeopleState(summarizePerson)
        let model
        try {
          const route = await advisor.resolveModel()
          model = { provider: route.provider, model: route.model, imageSupported: route.imageSupported }
        } catch (error) {
          model = { error: error instanceof Error ? error.message : String(error) }
        }
        return sendJson(res, 200, { ok: true, data: { dataDir: store.dataDir, today: localDate(), model, people } })
      }
      case 'person.create': {
        const person = await store.createPerson(payload)
        return sendJson(res, 200, { ok: true, data: { person } })
      }
      case 'person.update': {
        if (typeof payload?.id !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const person = await store.updatePerson(payload.id, payload)
        return sendJson(res, 200, { ok: true, data: { person } })
      }
      case 'person.delete': {
        if (typeof payload?.id !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        // Stop any live deep-analysis run before the whole member folder is removed.
        if (deepAnalysis !== undefined && deepAnalysis !== null && typeof deepAnalysis.forgetPerson === 'function') {
          try { await deepAnalysis.forgetPerson(payload.id) } catch {}
        }
        await store.deletePerson(payload.id)
        return sendJson(res, 200, { ok: true, data: { deleted: true } })
      }
      case 'person.get': {
        if (typeof payload?.id !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const person = await store.getPerson(payload.id)
        if (person === undefined) throw Object.assign(new Error('成员不存在'), { statusCode: 404 })
        const records = await store.listRecords(payload.id)
        const advice = await store.latestAdvice(payload.id)
        const followups = await store.listFollowups(payload.id)
        const model = await advisor.resolveModel().catch(() => undefined)
        return sendJson(res, 200, { ok: true, data: { person, records, advice, model, followups, followupSummary: followupSummary(followups), comparison: compareIndicators(records) } })
      }
      case 'record.list': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const person = await store.getPerson(payload.personId)
        if (person === undefined) {
          store.personDir(payload.personId)
          throw Object.assign(new Error('成员不存在'), { statusCode: 404 })
        }
        const records = await store.listRecords(payload.personId)
        return sendJson(res, 200, { ok: true, data: { records } })
      }
      case 'report.analyzeText': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const text = String(payload?.text ?? '').trim()
        if (text.replace(/\s/g, '').length < 40) throw Object.assign(new Error('报告文字太短，请粘贴完整的报告文本'), { statusCode: 400 })
        const extraction = await advisor.extractReport({ text })
        const draft = await buildDraft({
          personId: payload.personId,
          date: payload.date,
          extraction,
          source: { type: 'text' },
          rawText: text,
          warnings: [],
        })
        return sendJson(res, 200, { ok: true, data: { draft } })
      }
      case 'report.analyzeImages': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const list = Array.isArray(payload?.images) ? payload.images.slice(0, MAX_IMAGES) : []
        if (list.length === 0) throw Object.assign(new Error('没有收到图片'), { statusCode: 400 })
        const person = await store.getPerson(payload.personId)
        if (person === undefined) throw Object.assign(new Error('成员不存在'), { statusCode: 404 })
        const routes = []
        const warnings = []
        const reportPaths = []
        // Validate every image before persisting anything, so a bad item
        // later in the list cannot leave orphan files behind.
        for (const item of list) {
          const mediaType = String(item?.mediaType ?? '')
          if (!IMAGE_TYPES.has(mediaType)) throw Object.assign(new Error(`不支持的图片格式：${mediaType || '未知'}`), { statusCode: 400 })
          const data = Buffer.from(String(item?.base64 ?? ''), 'base64')
          if (data.length === 0) throw Object.assign(new Error('图片内容为空'), { statusCode: 400 })
          const name = safeFileName(String(item?.name ?? 'report-image.jpg'))
          routes.push({ data, mediaType, name })
        }
        for (const route of routes) {
          const stored = await store.saveReportFile(payload.personId, route.name, route.data, isDateText(payload?.date) ? payload.date : localDate())
          reportPaths.push(stored.reportPath)
        }
        const extraction = await advisor.extractReport({ images: routes })
        const draft = await buildDraft({
          personId: payload.personId,
          date: payload.date,
          extraction,
          source: { type: 'image', fileName: list.length === 1 ? safeFileName(String(list[0]?.name ?? 'report')) : `${list.length} 张报告图片`, reportPath: reportPaths[0], reportPaths, mime: String(list[0]?.mediaType ?? '') },
          warnings,
        })
        return sendJson(res, 200, { ok: true, data: { draft } })
      }
      case 'record.confirm': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const indicators = Array.isArray(payload?.indicators) ? payload.indicators : []
        const { person, record } = await store.addRecord(payload.personId, {
          kind: 'checkup',
          date: payload.date,
          indicators,
          summary: payload.summary,
          notes: payload.notes,
          source: payload.source,
          rawText: payload.rawText,
        })
        const followups = await store.addSuggestedFollowups(person.id, suggestFollowups(record))
        let advice
        const warnings = []
        if (payload.generateAdvice !== false) {
          try {
            advice = await generateAndSave(person.id, record.id)
          } catch (error) {
            warnings.push(`AI 建议生成失败：${error instanceof Error ? error.message : String(error)}。可稍后在面板中点击「重新生成建议」。`)
          }
        }
        await nudgeInference(person.id)
        return sendJson(res, 200, { ok: true, data: { person, record, advice, warnings, followups } })
      }
      case 'record.add': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const { person, record } = await store.addRecord(payload.personId, {
          kind: payload.kind === 'daily' ? 'daily' : 'checkup',
          date: payload.date,
          indicators: payload.indicators,
          notes: payload.notes,
          source: payload.source ?? { type: 'manual' },
          summary: payload.summary,
        })
        const followups = await store.addSuggestedFollowups(person.id, suggestFollowups(record))
        let advice
        const warnings = []
        if (payload.generateAdvice !== false) {
          try {
            advice = await generateAndSave(person.id, record.id)
          } catch (error) {
            warnings.push(`AI 建议生成失败：${error instanceof Error ? error.message : String(error)}`)
          }
        }
        await nudgeInference(person.id)
        return sendJson(res, 200, { ok: true, data: { person, record, advice, warnings, followups } })
      }
      case 'record.delete': {
        if (typeof payload?.personId !== 'string' || typeof payload?.recordId !== 'string') {
          throw Object.assign(new Error('缺少参数'), { statusCode: 400 })
        }
        await store.deleteRecord(payload.personId, payload.recordId)
        if (deepAnalysis !== undefined && deepAnalysis !== null && typeof deepAnalysis.purgeForEvidence === 'function') {
          try { await deepAnalysis.purgeForEvidence(payload.personId, { recordId: payload.recordId }) } catch {}
        }
        await nudgeInference(payload.personId)
        return sendJson(res, 200, { ok: true, data: { deleted: true } })
      }
      case 'advice.generate': {
        if (typeof payload?.personId !== 'string' || typeof payload?.recordId !== 'string') {
          throw Object.assign(new Error('缺少参数'), { statusCode: 400 })
        }
        const advice = await generateAndSave(payload.personId, payload.recordId)
        return sendJson(res, 200, { ok: true, data: { advice } })
      }
      case 'advice.get': {
        if (typeof payload?.personId !== 'string' || typeof payload?.adviceId !== 'string') {
          throw Object.assign(new Error('缺少参数'), { statusCode: 400 })
        }
        const advice = await store.getAdvice(payload.personId, payload.adviceId)
        return sendJson(res, 200, { ok: true, data: { advice } })
      }
      case 'followup.list': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const person = await store.getPerson(payload.personId)
        if (person === undefined) throw Object.assign(new Error('成员不存在'), { statusCode: 404 })
        const followups = await store.listFollowups(payload.personId)
        return sendJson(res, 200, { ok: true, data: { followups, summary: followupSummary(followups) } })
      }
      case 'followup.create': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const followup = await store.addFollowup(payload.personId, payload)
        const followups = await store.listFollowups(payload.personId)
        return sendJson(res, 200, { ok: true, data: { followup, followups, summary: followupSummary(followups) } })
      }
      case 'followup.update': {
        if (typeof payload?.personId !== 'string' || typeof payload?.followupId !== 'string') {
          throw Object.assign(new Error('缺少参数'), { statusCode: 400 })
        }
        const patch = payload.patch !== null && typeof payload.patch === 'object'
          ? payload.patch
          : {
              ...(payload.title !== undefined ? { title: payload.title } : {}),
              ...(payload.dueDate !== undefined ? { dueDate: payload.dueDate } : {}),
              ...(payload.priority !== undefined ? { priority: payload.priority } : {}),
              ...(payload.status !== undefined ? { status: payload.status } : {}),
              ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
              ...(payload.indicatorName !== undefined ? { indicatorName: payload.indicatorName } : {}),
            }
        const followup = await store.updateFollowup(payload.personId, payload.followupId, patch)
        const followups = await store.listFollowups(payload.personId)
        return sendJson(res, 200, { ok: true, data: { followup, followups, summary: followupSummary(followups) } })
      }
      case 'followup.delete': {
        if (typeof payload?.personId !== 'string' || typeof payload?.followupId !== 'string') {
          throw Object.assign(new Error('缺少参数'), { statusCode: 400 })
        }
        await store.deleteFollowup(payload.personId, payload.followupId)
        const followups = await store.listFollowups(payload.personId)
        return sendJson(res, 200, { ok: true, data: { deleted: true, followups, summary: followupSummary(followups) } })
      }
      case 'indicators.compare': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const person = await store.getPerson(payload.personId)
        if (person === undefined) throw Object.assign(new Error('成员不存在'), { statusCode: 404 })
        const records = await store.listRecords(payload.personId)
        return sendJson(res, 200, { ok: true, data: { comparison: compareIndicators(records), today: localDate() } })
      }
      case 'summary.export': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const person = await store.getPerson(payload.personId)
        if (person === undefined) throw Object.assign(new Error('成员不存在'), { statusCode: 404 })
        const records = await store.listRecords(payload.personId)
        const followups = await store.listFollowups(payload.personId)
        const advice = await store.latestAdvice(payload.personId)
        let memoryEvents = []
        if (memory !== undefined) {
          try {
            const listed = await memory.list(payload.personId, { limit: 200 })
            memoryEvents = Array.isArray(listed?.events) ? listed.events : []
          } catch {}
        }
        let inferenceState = { alerts: [], hypotheses: [] }
        if (inference !== undefined) {
          try {
            const state = await inference.getState(payload.personId)
            inferenceState = { alerts: state?.alerts ?? [], hypotheses: state?.hypotheses ?? [] }
          } catch {}
        }
        let mealSummary = ''
        if (meals !== undefined) {
          try {
            const mealStats = await meals.summary(payload.personId, { days: 30, today: localDate() })
            mealSummary = mealVisitText(mealStats)
          } catch {
            mealSummary = ''
          }
        }
        const summary = buildVisitSummary({
          person,
          records,
          memoryEvents,
          inference: inferenceState,
          followups,
          advice,
          mealSummary,
          days: payload.days,
          today: localDate(),
        })
        return sendJson(res, 200, { ok: true, data: summary })
      }
      case 'meal.state': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        return sendJson(res, 200, { ok: true, data: await requireMeals().state(payload.personId, { today: payload.today }) })
      }
      case 'meal.profile.update': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const state = await requireMeals().updateProfile(payload.personId, {
          profile: payload.profile,
          retention: payload.retention,
          today: payload.today,
        })
        return sendJson(res, 200, { ok: true, data: state })
      }
      case 'meal.analyze': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const draft = await requireMeals().analyze(payload.personId, {
          image: payload.image,
          date: payload.date,
          mealType: payload.mealType,
          note: payload.note,
          today: payload.today,
        })
        return sendJson(res, 200, { ok: true, data: { draft } })
      }
      case 'meal.save': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        const result = await requireMeals().save(payload.personId, {
          draftId: payload.draftId,
          date: payload.date,
          mealType: payload.mealType,
          note: payload.note,
          items: payload.items,
          confidence: payload.confidence,
          uncertainties: payload.uncertainties,
          questions: payload.questions,
          generateAdvice: payload.generateAdvice,
          today: payload.today,
        })
        return sendJson(res, 200, { ok: true, data: result })
      }
      case 'meal.update': {
        if (typeof payload?.personId !== 'string' || typeof payload?.mealId !== 'string') {
          throw Object.assign(new Error('缺少成员或饮食记录 ID'), { statusCode: 400 })
        }
        const patch = payload.patch !== null && typeof payload.patch === 'object'
          ? payload.patch
          : {
              ...(payload.date !== undefined ? { date: payload.date } : {}),
              ...(payload.mealType !== undefined ? { mealType: payload.mealType } : {}),
              ...(payload.note !== undefined ? { note: payload.note } : {}),
              ...(payload.items !== undefined ? { items: payload.items } : {}),
            }
        const result = await requireMeals().update(payload.personId, payload.mealId, {
          ...patch,
          generateAdvice: payload.generateAdvice,
          today: payload.today ?? patch.today,
        })
        return sendJson(res, 200, { ok: true, data: result })
      }
      case 'meal.delete': {
        if (typeof payload?.personId !== 'string' || typeof payload?.mealId !== 'string') {
          throw Object.assign(new Error('缺少成员或饮食记录 ID'), { statusCode: 400 })
        }
        return sendJson(res, 200, { ok: true, data: await requireMeals().delete(payload.personId, payload.mealId) })
      }
      case 'meal.advice': {
        if (typeof payload?.personId !== 'string' || typeof payload?.mealId !== 'string') {
          throw Object.assign(new Error('缺少成员或饮食记录 ID'), { statusCode: 400 })
        }
        const advice = await requireMeals().advice(payload.personId, payload.mealId)
        const state = await requireMeals().state(payload.personId)
        return sendJson(res, 200, { ok: true, data: { advice, state } })
      }
      case 'meal.summary': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        return sendJson(res, 200, { ok: true, data: await requireMeals().summary(payload.personId, { days: payload.days, today: payload.today }) })
      }
      case 'meal.weeklyReview': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员 ID'), { statusCode: 400 })
        return sendJson(res, 200, { ok: true, data: await requireMeals().weeklyReview(payload.personId, { weekStart: payload.weekStart, today: payload.today }) })
      }
      case 'memory.state': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员参数'), { statusCode: 400 })
        return sendJson(res, 200, { ok: true, data: await memoryState(payload.personId) })
      }
      case 'memory.capture': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员参数'), { statusCode: 400 })
        const event = await memory.addEvent(payload.personId, {
          text: payload.text,
          date: payload.date,
          category: payload.category,
          sources: payload.sources,
        })
        await nudgeInference(payload.personId)
        return sendJson(res, 200, { ok: true, data: { event, state: await memoryState(payload.personId) } })
      }
      case 'memory.update': {
        if (typeof payload?.personId !== 'string' || typeof payload?.eventId !== 'string') {
          throw Object.assign(new Error('缺少成员或记忆 ID'), { statusCode: 400 })
        }
        const event = await memory.updateEvent(payload.personId, payload.eventId, payload.patch || {})
        await nudgeInference(payload.personId)
        return sendJson(res, 200, { ok: true, data: { event, state: await memoryState(payload.personId) } })
      }
      case 'memory.delete': {
        if (typeof payload?.personId !== 'string' || typeof payload?.eventId !== 'string') {
          throw Object.assign(new Error('缺少成员或记忆 ID'), { statusCode: 400 })
        }
        const result = await memory.deleteEvent(payload.personId, payload.eventId)
        if (deepAnalysis !== undefined && deepAnalysis !== null && typeof deepAnalysis.purgeForEvidence === 'function') {
          try { await deepAnalysis.purgeForEvidence(payload.personId, { eventId: payload.eventId }) } catch {}
        }
        await nudgeInference(payload.personId)
        return sendJson(res, 200, { ok: true, data: { deleted: result.deleted, state: await memoryState(payload.personId) } })
      }
      case 'memory.search': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员参数'), { statusCode: 400 })
        return sendJson(res, 200, { ok: true, data: await memory.search(payload.personId, payload) })
      }
      case 'memory.export': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员参数'), { statusCode: 400 })
        return sendJson(res, 200, { ok: true, data: await memory.export(payload.personId) })
      }
      case 'memory.import': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员参数'), { statusCode: 400 })
        const imported = await memory.importObservations(payload.personId, payload)
        await nudgeInference(payload.personId)
        return sendJson(res, 200, { ok: true, data: { ...imported, state: await memoryState(payload.personId) } })
      }
      case 'hypotheses.refresh': {
        if (typeof payload?.personId !== 'string') throw Object.assign(new Error('缺少成员参数'), { statusCode: 400 })
        if (inference !== undefined) await inference.refresh(payload.personId, { force: true })
        return sendJson(res, 200, { ok: true, data: await memoryState(payload.personId) })
      }
      case 'hypotheses.feedback': {
        const targetId = payload?.hypothesisId ?? payload?.clueId ?? payload?.key
        if (typeof payload?.personId !== 'string' || typeof targetId !== 'string' || typeof payload?.feedback !== 'string') {
          throw Object.assign(new Error('缺少参数'), { statusCode: 400 })
        }
        if (inference === undefined) throw Object.assign(new Error('当前插件未启用健康推断引擎'), { statusCode: 500 })
        const reason = typeof payload?.reason === 'string' ? payload.reason : undefined
        await inference.feedback(payload.personId, targetId, payload.feedback, reason !== undefined ? { reason } : {})
        return sendJson(res, 200, { ok: true, data: await memoryState(payload.personId) })
      }
      case 'deepAnalysis.state': {
        if (typeof payload?.personId !== 'string' || payload.personId.length === 0) {
          throw Object.assign(new Error('缺少成员参数'), { statusCode: 400 })
        }
        const manager = requireDeepAnalysis()
        return sendJson(res, 200, { ok: true, data: await manager.state(payload.personId) })
      }
      case 'deepAnalysis.start': {
        if (typeof payload?.personId !== 'string' || payload.personId.length === 0) {
          throw Object.assign(new Error('缺少成员参数'), { statusCode: 400 })
        }
        const manager = requireDeepAnalysis()
        const data = await manager.start(payload.personId, {
          ...(payload.target !== undefined ? { target: payload.target } : {}),
          ...(payload.focus !== undefined ? { focus: payload.focus } : {}),
          ...(payload.reason !== undefined ? { reason: payload.reason } : {}),
          force: payload.force === true,
        })
        return sendJson(res, 200, { ok: true, data })
      }
      case 'deepAnalysis.get': {
        if (typeof payload?.personId !== 'string' || payload.personId.length === 0 || typeof payload?.analysisId !== 'string' || payload.analysisId.length === 0) {
          throw Object.assign(new Error('缺少参数'), { statusCode: 400 })
        }
        const manager = requireDeepAnalysis()
        return sendJson(res, 200, { ok: true, data: await manager.get(payload.personId, payload.analysisId) })
      }
      case 'deepAnalysis.cancel': {
        if (typeof payload?.personId !== 'string' || payload.personId.length === 0 || typeof payload?.analysisId !== 'string' || payload.analysisId.length === 0) {
          throw Object.assign(new Error('缺少参数'), { statusCode: 400 })
        }
        const manager = requireDeepAnalysis()
        return sendJson(res, 200, { ok: true, data: await manager.cancel(payload.personId, payload.analysisId) })
      }
      case 'deepAnalysis.delete': {
        if (typeof payload?.personId !== 'string' || payload.personId.length === 0 || typeof payload?.analysisId !== 'string' || payload.analysisId.length === 0) {
          throw Object.assign(new Error('缺少参数'), { statusCode: 400 })
        }
        const manager = requireDeepAnalysis()
        return sendJson(res, 200, { ok: true, data: await manager.delete(payload.personId, payload.analysisId) })
      }
      default:
        throw Object.assign(new Error(`未知操作：${String(action)}`), { statusCode: 400 })
    }
  }

  /**
   * The registered route handler.
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  return async function handle(req, res) {
    try {
      if (!sameOrigin(req)) {
        return sendJson(res, 403, { ok: false, error: { message: '跨站请求被拒绝' } })
      }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const pathname = url.pathname.replace(/\/+$/, '') || '/'
      if (pathname === '/health-manager/api/upload' && req.method === 'POST') return await handleUpload(req, res)
      if (pathname === '/health-manager/api/memory/upload' && req.method === 'POST') return await handleMemoryUpload(req, res)
      if (pathname.startsWith('/health-manager/api/memory/file/') && req.method === 'GET') return await handleMemoryFile(req, res, pathname)
      if (pathname.startsWith('/health-manager/api/meal/photo/') && req.method === 'GET') return await handleMealPhoto(req, res, pathname)
      if (pathname.startsWith('/health-manager/api/file/') && req.method === 'GET') return await handleFile(req, res, pathname)
      if (pathname === '/health-manager/api' && req.method === 'POST') {
        const body = await readJsonBody(req)
        const action = String(body?.action ?? '')
        return await handleAction(action, body, res)
      }
      if (pathname === '/health-manager/api' && req.method === 'GET') {
        return sendJson(res, 200, { ok: true, data: { service: 'health-manager', dataDir: store.dataDir } })
      }
      return sendJson(res, 404, { ok: false, error: { message: '未知路径' } })
    } catch (error) {
      const statusCode = typeof error?.statusCode === 'number' ? error.statusCode : 500
      const message = error instanceof Error ? error.message : String(error)
      return sendJson(res, statusCode, { ok: false, error: { message } })
    }
  }
}
