/**
 * Per-person long-term health memory.
 *
 * Each person keeps an append-only journal next to the existing health.json:
 *
 *   <dataDir>/<personId>/memory/events.jsonl   source of truth (one JSON per line)
 *   <dataDir>/<personId>/memory/blobs/         original files, images and audio
 *
 * Indexes are rebuilt from the journal on demand; they are never the source
 * of truth. Only Node builtins are used so the plugin keeps its no-native,
 * no-build installation model.
 */
import { createHash, randomUUID } from 'node:crypto'
import { appendFile, mkdir, open, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { isDateText, localDate, localTimestamp, safeFileName } from './store.js'

const MEMORY_DIR = 'memory'
const EVENTS_FILE = 'events.jsonl'
const BLOBS_DIR = 'blobs'
const MAX_TEXT = 20000
const BLOB_ID_PATTERN = /^[0-9a-f]{64}(?:\.[a-z0-9]{1,8})?$/
const CATEGORY_LABELS = {
  symptom: '症状/不适',
  medication: '用药',
  clinician: '医生/就诊',
  test: '检查/指标',
  wearable: '手环/设备',
  lifestyle: '生活/习惯',
  mood: '情绪/睡眠',
  other: '其他',
}
const CATEGORIES = new Set(Object.keys(CATEGORY_LABELS))

const MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
}

/** Short random identifier for one memory event. */
function memoryId() {
  return `m_${randomUUID().replace(/-/g, '').slice(0, 12)}`
}

/** Normalize free-form note text. */
function cleanText(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim()
}

/** First meaningful line used as the timeline title. */
function titleOf(text, category, fallback) {
  const line = String(text || '').split('\n').map((item) => item.trim()).find((item) => item.length > 0)
  if (line && line.length > 0) return line.slice(0, 32)
  return fallback || CATEGORY_LABELS[category] || '健康记录'
}

const SYMPTOM_WORDS = [
  '头痛', '头疼', '偏头痛', '头晕', '眩晕', '乏力', '疲劳', '困倦', '失眠', '睡不着', '早醒', '多梦',
  '发烧', '发热', '低烧', '高热', '咳嗽', '咳痰', '咽痛', '喉咙痛', '鼻塞', '流涕', '打喷嚏',
  '胸闷', '胸痛', '心慌', '心悸', '气短', '呼吸困难', '喘不上气',
  '恶心', '呕吐', '反酸', '烧心', '腹痛', '肚子痛', '胃痛', '腹胀', '腹泻', '拉肚子', '便秘',
  '皮疹', '瘙痒', '发痒', '红肿', '水肿', '麻木', '抽筋', '关节痛', '腰酸', '腰痛', '背痛', '肌肉酸痛',
  '牙痛', '眼花', '视力模糊', '耳鸣', '盗汗', '怕冷', '食欲不振', '没胃口', '消瘦', '体重下降',
]
const DRUG_WORDS = [
  '布洛芬', '对乙酰氨基酚', '阿司匹林', '二甲双胍', '阿托伐他汀', '瑞舒伐他汀', '氨氯地平', '硝苯地平',
  '厄贝沙坦', '缬沙坦', '美托洛尔', '左甲状腺素', '优甲乐', '奥美拉唑', '头孢', '阿莫西林', '阿奇霉素',
  '左氧氟沙星', '氯雷他定', '西替利嗪', '蒙脱石散', '益生菌', '维生素D', '维生素B12', '叶酸', '钙片',
  '铁剂', '琥珀酸亚铁', '复方丹参滴丸', '速效救心丸', '褪黑素', '安眠药', '降压药', '降糖药', '他汀',
]
const CLINICIAN_WORDS = ['医生', '大夫', '医院', '门诊', '急诊', '复诊', '就诊', '看病', '主任', '专家', '药师']
const TEST_WORDS = ['体检', '化验', '检查', '血常规', '尿常规', '肝功能', '肾功能', '血脂', '血糖', '糖化血红蛋白', '心电图', 'B超', '彩超', 'CT', '核磁', '胸片', '报告', '指标']
const WEARABLE_WORDS = ['手环', '手表', '步数', '静息心率', 'HRV', '血氧', '睡眠时长', '运动时长', '卡路里', '跑步', '走路', '健身']
const MEDICATION_PATTERN = /(吃了|服用|服药|用药|药片|胶囊|注射液|输液|打针|开了|吃药|剂量|mg|毫克|每日|一天[两三四五12345]次)/i
const CLINICIAN_PATTERN = /(医生|大夫|医院|门诊|急诊|复诊|就诊|看病|主任|专家|药师|诊断)/i
const WEARABLE_PATTERN = /(手环|手表|步数|静息心率|HRV|血氧|睡眠时长|运动时长|卡路里|跑步|走路|健身)/i
const SYMPTOM_PATTERN = /(痛|疼|晕|不舒服|难受|发[烧热]|咳嗽|恶心|呕吐|腹泻|便秘|失眠|睡不着|乏力|疲劳|心慌|胸闷|气短|过敏|痒|肿|麻木|焦虑|情绪|胃|肚子|食欲|盗汗|麻木)/i
const TEST_PATTERN = /(体检|化验|检查|血常规|尿常规|肝功能|肾功能|血脂|血糖|糖化|心电图|B超|彩超|CT|核磁|胸片|报告|指标)/i
const MOOD_PATTERN = /(情绪|焦虑|抑郁|心情|压力|难过|开心|烦躁|紧张|失眠|睡眠|早醒|多梦)/i

/** Lightweight, deterministic extraction used on every saved note. */
export function extractLocal(text) {
  const source = String(text || '')
  const entities = []
  const seen = new Set()
  const addEntity = (type, name) => {
    const key = `${type}:${name}`
    if (seen.has(key)) return
    seen.add(key)
    entities.push({ type, name })
  }
  for (const word of SYMPTOM_WORDS) if (source.includes(word)) addEntity('symptom', word)
  for (const word of DRUG_WORDS) if (source.includes(word)) addEntity('drug', word)
  for (const word of CLINICIAN_WORDS) if (source.includes(word)) addEntity('clinician', word)
  for (const word of TEST_WORDS) if (source.includes(word)) addEntity('test', word)
  for (const word of WEARABLE_WORDS) if (source.includes(word)) addEntity('wearable', word)

  const measurements = []
  const addMeasurement = (metric, label, value, unit) => {
    const number = Number(value)
    if (!Number.isFinite(number)) return
    if (measurements.some((item) => item.metric === metric)) return
    measurements.push({ metric, label, value: number, unit })
  }
  const bp = /(?:血压|收缩压|舒张压)[^0-9]{0,8}(\d{2,3})\s*[\/／]\s*(\d{2,3})/.exec(source)
  if (bp) {
    addMeasurement('sbp', '收缩压', bp[1], 'mmHg')
    addMeasurement('dbp', '舒张压', bp[2], 'mmHg')
  } else {
    const sbp = /收缩压[^0-9]{0,6}(\d{2,3})/.exec(source)
    const dbp = /舒张压[^0-9]{0,6}(\d{2,3})/.exec(source)
    if (sbp) addMeasurement('sbp', '收缩压', sbp[1], 'mmHg')
    if (dbp) addMeasurement('dbp', '舒张压', dbp[1], 'mmHg')
  }
  const weight = /体重[^0-9]{0,6}(\d{2,3}(?:\.\d+)?)\s*(kg|公斤|斤)?/i.exec(source)
  if (weight) {
    const value = Number(weight[1])
    const unit = weight[2] === '斤' ? '斤' : 'kg'
    addMeasurement('weight_kg', '体重', unit === '斤' ? value / 2 : value, 'kg')
  }
  const temperature = /(?:体温|发烧|发热|高烧)[^0-9]{0,6}(\d{2}(?:\.\d+)?)\s*(?:℃|°C|度)?/.exec(source)
  if (temperature) addMeasurement('temperature_c', '体温', temperature[1], '℃')
  const heartRate = /(?:心率|脉搏|心跳)[^0-9]{0,6}(\d{2,3})/.exec(source)
  if (heartRate) addMeasurement('heart_rate', '心率', heartRate[1], '次/分')
  const spo2 = /(?:血氧|SpO2|氧饱和度)[^0-9]{0,6}(\d{2,3})\s*%?/.exec(source)
  if (spo2) addMeasurement('spo2', '血氧饱和度', spo2[1], '%')
  const glucose = /(?:空腹血糖|血糖)[^0-9]{0,6}(\d+(?:\.\d+)?)\s*(mmol\/L)?/i.exec(source)
  if (glucose) addMeasurement('fasting_glucose', '血糖', glucose[1], 'mmol/L')
  const sleep = /(?:睡眠|睡了|睡觉)[^0-9]{0,6}(\d+(?:\.\d+)?)\s*(?:小时|个小时|h)/i.exec(source)
  if (sleep) addMeasurement('sleep_hours', '睡眠时长', sleep[1], '小时')
  const steps = /(?:步数|走了|走了大约)[^0-9]{0,6}(\d{3,6})\s*步?/.exec(source)
  if (steps) addMeasurement('steps', '步数', steps[1], '步')

  let category = 'other'
  const explicit = /^(症状|用药|医生|检查|手环|生活|情绪|其他)[：:]/m.exec(source)
  if (explicit) {
    const map = { 症状: 'symptom', 用药: 'medication', 医生: 'clinician', 检查: 'test', 手环: 'wearable', 生活: 'lifestyle', 情绪: 'mood', 其他: 'other' }
    category = map[explicit[1]]
  } else if (entities.some((item) => item.type === 'drug') || MEDICATION_PATTERN.test(source)) {
    category = 'medication'
  } else if (CLINICIAN_PATTERN.test(source)) {
    category = 'clinician'
  } else if (WEARABLE_PATTERN.test(source)) {
    category = 'wearable'
  } else if (SYMPTOM_PATTERN.test(source) || entities.some((item) => item.type === 'symptom')) {
    category = 'symptom'
  } else if (TEST_PATTERN.test(source) || entities.some((item) => item.type === 'test')) {
    category = 'test'
  } else if (MOOD_PATTERN.test(source)) {
    category = 'mood'
  }

  const tags = Array.from(new Set([
    ...entities.filter((item) => item.type === 'symptom' || item.type === 'drug').map((item) => item.name),
    ...measurements.map((item) => item.label),
  ]))
  return { category: CATEGORIES.has(category) ? category : 'other', entities: entities.slice(0, 40), measurements, tags: tags.slice(0, 20) }
}

/** Tokenize Chinese and Latin text for a small BM25 index. */
function tokenize(value) {
  const text = String(value || '').toLowerCase()
  const tokens = []
  for (const word of text.match(/[a-z0-9]+(?:\.[0-9]+)?/g) || []) {
    if (word.length >= 2) tokens.push(word)
  }
  for (const run of text.match(/[\u3400-\u9fff]+/g) || []) {
    for (let size = 1; size <= 3; size += 1) {
      for (let index = 0; index + size <= run.length; index += 1) tokens.push(run.slice(index, index + size))
    }
  }
  return tokens
}

/** Reusable text for indexing and snippets. */
function searchableText(event) {
  return [
    event.title || '',
    event.text || '',
    ...(event.entities || []).map((item) => item.name),
    ...(event.measurements || []).map((item) => `${item.label} ${item.value} ${item.unit || ''}`),
    ...(event.tags || []),
    ...(event.sources || []).map((item) => item.fileName || ''),
  ].join('\n')
}

/** Build a tiny in-memory BM25 index for one person's events. */
function buildIndex(events) {
  const docs = []
  const df = new Map()
  let totalLength = 0
  for (const event of events) {
    const tokens = tokenize(searchableText(event))
    const tf = new Map()
    for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1)
    for (const token of tf.keys()) df.set(token, (df.get(token) || 0) + 1)
    docs.push({ id: event.id, length: tokens.length, tf })
    totalLength += tokens.length
  }
  return { docs, df, averageLength: docs.length > 0 ? totalLength / docs.length : 0, total: docs.length }
}

/** Score one query against the BM25 index. */
function scoreIndex(index, query) {
  const terms = Array.from(new Set(tokenize(query)))
  if (terms.length === 0) return new Map()
  const k1 = 1.2
  const b = 0.75
  const scores = new Map()
  for (const term of terms) {
    const frequency = index.df.get(term) || 0
    if (frequency === 0) continue
    const idf = Math.log(1 + (index.total - frequency + 0.5) / (frequency + 0.5))
    for (const doc of index.docs) {
      const tf = doc.tf.get(term) || 0
      if (tf === 0) continue
      const denominator = tf + k1 * (1 - b + b * (doc.length / (index.averageLength || 1)))
      scores.set(doc.id, (scores.get(doc.id) || 0) + idf * (tf * (k1 + 1)) / denominator)
    }
  }
  return scores
}

/** Atomic JSON replace helper. */
async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await rename(temporary, path)
}

/** Read a JSON file, undefined when missing or malformed. */
async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return undefined
  }
}

/** Serialize writes per instance. */
class Mutex {
  constructor() {
    this.tail = Promise.resolve()
  }

  run(task) {
    const next = this.tail.then(task, task)
    this.tail = next.catch(() => {})
    return next
  }
}

export class HealthMemory {
  /**
   * @param {object} options
   * @param {import('./store.js').HealthStore} options.store
   */
  constructor({ store }) {
    this.store = store
    this.mutex = new Mutex()
    /** @type {Map<string, Map<string, object>>} */
    this.cache = new Map()
    /** @type {Map<string, {builtAt:number, index:object}>} */
    this.indexCache = new Map()
  }

  /** Directory holding one person's memory journal and blobs. */
  memoryDir(personId) {
    return join(this.store.personDir(personId), MEMORY_DIR)
  }

  /** Absolute journal path. */
  eventsPath(personId) {
    return join(this.memoryDir(personId), EVENTS_FILE)
  }

  /** Absolute blobs directory. */
  blobsDir(personId) {
    return join(this.memoryDir(personId), BLOBS_DIR)
  }

  /** Resolve a blob path, refusing traversal. */
  blobPath(personId, blobId) {
    if (!BLOB_ID_PATTERN.test(String(blobId))) throw new Error('无效的文件标识')
    const base = this.blobsDir(personId)
    const target = resolve(base, String(blobId))
    if (target !== base && !target.startsWith(`${base}${sep}`)) throw new Error('非法的文件路径')
    return target
  }

  /** Read and merge every revision of a person's journal. */
  async loadEvents(personId) {
    if (this.cache.has(personId)) return this.cache.get(personId)
    const byId = new Map()
    try {
      const raw = await readFile(this.eventsPath(personId), 'utf8')
      for (const line of raw.split(/\r?\n/)) {
        if (line.trim().length === 0) continue
        try {
          const record = JSON.parse(line)
          if (record && typeof record.id === 'string') byId.set(record.id, record)
        } catch {
          // Ignore a damaged line; later valid lines still load.
        }
      }
    } catch {
      // No memory yet for this person.
    }
    this.cache.set(personId, byId)
    return byId
  }

  /** Append one revision line and update the in-memory cache. */
  async appendRevision(personId, event) {
    await mkdir(this.memoryDir(personId), { recursive: true })
    const path = this.eventsPath(personId)
    // Never glue a new revision onto a journal whose last line lacks a
    // trailing newline (for example after a manual edit or crash).
    let prefix = ''
    try {
      const info = await stat(path)
      if (info.size > 0) {
        const handle = await open(path, 'r')
        try {
          const buffer = Buffer.alloc(1)
          await handle.read(buffer, 0, 1, info.size - 1)
          if (buffer[0] !== 0x0a) prefix = '\n'
        } finally {
          await handle.close()
        }
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    await appendFile(path, `${prefix}${JSON.stringify(event)}\n`, 'utf8')
    const events = await this.loadEvents(personId)
    events.set(event.id, event)
    this.indexCache.delete(personId)
  }

  /** Active events sorted newest first. */
  async activeEvents(personId) {
    const entries = Array.from((await this.loadEvents(personId)).values())
      .map((event, order) => ({ event, order }))
      .filter(({ event }) => event.status !== 'deleted')
    entries.sort((left, right) => {
      const first = left.event
      const second = right.event
      const byDate = String(second.date || '').localeCompare(String(first.date || ''))
      if (byDate !== 0) return byDate
      const byCreated = String(second.createdAt || '').localeCompare(String(first.createdAt || ''))
      if (byCreated !== 0) return byCreated
      const byUpdated = String(second.updatedAt || '').localeCompare(String(first.updatedAt || ''))
      if (byUpdated !== 0) return byUpdated
      // Same-second inserts keep Map insertion order; prefer the later line.
      return right.order - left.order
    })
    return entries.map(({ event }) => event)
  }

  /** Verify a person exists and return the profile, or throw. */
  async requirePerson(personId) {
    const person = await this.store.getPerson(personId)
    if (person === undefined) throw Object.assign(new Error('成员不存在'), { statusCode: 404 })
    return person
  }

  /** Normalize uploaded source metadata and verify each referenced blob exists. */
  async validateSources(personId, sources) {
    const result = []
    for (const raw of Array.isArray(sources) ? sources : []) {
      if (!raw || typeof raw !== 'object') continue
      if (typeof raw.blobId !== 'string' || !BLOB_ID_PATTERN.test(raw.blobId)) {
        throw Object.assign(new Error('附件标识无效，请重新上传附件'), { statusCode: 400 })
      }
      const path = this.blobPath(personId, raw.blobId)
      if (!existsSync(path)) throw Object.assign(new Error(`附件「${raw.fileName || raw.blobId}」不存在，请重新上传`), { statusCode: 400 })
      const kind = ['file', 'image', 'pdf', 'voice', 'text', 'wearable'].includes(raw.kind) ? raw.kind : 'file'
      const source = {
        blobId: raw.blobId,
        kind,
        fileName: safeFileName(raw.fileName || '附件'),
        mime: typeof raw.mime === 'string' ? raw.mime.slice(0, 100) : 'application/octet-stream',
        bytes: Number.isFinite(Number(raw.bytes)) ? Number(raw.bytes) : undefined,
        sha256: raw.blobId.split('.')[0],
      }
      if (typeof raw.transcript === 'string' && raw.transcript.trim().length > 0) source.transcript = raw.transcript.trim().slice(0, 20000)
      result.push(source)
    }
    return result.slice(0, 12)
  }

  /** Store an original file in the person's memory blobs directory. */
  async saveBlob(personId, buffer, fileName, mime) {
    await this.requirePerson(personId)
    const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
    const safe = safeFileName(fileName || 'attachment')
    let extension = extname(safe).toLowerCase()
    if (!/^\.[a-z0-9]{1,8}$/.test(extension)) extension = ''
    if (extension === '' && typeof mime === 'string') {
      const found = Object.entries(MIME_BY_EXT).find(([, type]) => type.split(';')[0] === mime.split(';')[0])
      if (found) extension = found[0]
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const blobId = `${sha256}${extension}`
    const dir = this.blobsDir(personId)
    await mkdir(dir, { recursive: true })
    const path = join(dir, blobId)
    if (!existsSync(path)) await writeFile(path, bytes)
    return {
      blobId,
      kind: extension === '.pdf' ? 'pdf' : (mime || '').startsWith('audio/') ? 'voice' : (mime || '').startsWith('image/') ? 'image' : 'file',
      fileName: safe,
      mime: typeof mime === 'string' && mime.length > 0 ? mime : (MIME_BY_EXT[extension] || 'application/octet-stream'),
      bytes: bytes.length,
      sha256,
    }
  }

  /** Read one stored blob with a best-effort MIME type. */
  async readBlob(personId, blobId) {
    await this.requirePerson(personId)
    const path = this.blobPath(personId, blobId)
    const data = await readFile(path)
    const extension = extname(blobId).toLowerCase()
    return { data, mime: MIME_BY_EXT[extension] || 'application/octet-stream' }
  }

  /** Save a new memory event and return it. */
  async addEvent(personId, input) {
    return await this.mutex.run(async () => {
      await this.requirePerson(personId)
      const text = cleanText(input?.text ?? input?.note ?? '')
      const sources = await this.validateSources(personId, input?.sources)
      if (text.length === 0 && sources.length === 0) throw Object.assign(new Error('请写点什么，或添加一段语音/文件'), { statusCode: 400 })
      if (text.length > MAX_TEXT) throw Object.assign(new Error(`单条记忆最多 ${MAX_TEXT} 字，请拆分记录`), { statusCode: 400 })
      const local = extractLocal(text)
      const category = CATEGORIES.has(input?.category) ? input.category : local.category
      const date = isDateText(input?.date) ? input.date : localDate()
      const now = localTimestamp()
      const event = {
        version: 1,
        id: memoryId(),
        personId,
        date,
        occurredAt: typeof input?.occurredAt === 'string' && input.occurredAt.length > 0 ? input.occurredAt.slice(0, 40) : `${date}T12:00:00`,
        category,
        title: typeof input?.title === 'string' && input.title.trim().length > 0 ? input.title.trim().slice(0, 60) : titleOf(text, category, sources[0]?.fileName),
        text,
        entities: local.entities,
        measurements: local.measurements,
        tags: local.tags,
        sources,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      }
      if (input?.kind === 'wearable') event.kind = 'wearable'
      if (input?.importedFrom && typeof input.importedFrom === 'object') event.importedFrom = input.importedFrom
      await this.appendRevision(personId, event)
      return event
    })
  }

  /** Update text/date/category/title on one event. */
  async updateEvent(personId, eventId, patch) {
    return await this.mutex.run(async () => {
      await this.requirePerson(personId)
      const events = await this.loadEvents(personId)
      const current = events.get(String(eventId))
      if (!current || current.status === 'deleted') throw Object.assign(new Error('这条记忆不存在或已删除'), { statusCode: 404 })
      const next = { ...current, updatedAt: localTimestamp() }
      if (typeof patch?.text === 'string') {
        const text = cleanText(patch.text)
        if (text.length > MAX_TEXT) throw Object.assign(new Error(`单条记忆最多 ${MAX_TEXT} 字，请拆分记录`), { statusCode: 400 })
        next.text = text
        const local = extractLocal(text)
        next.entities = local.entities
        next.measurements = local.measurements
        next.tags = local.tags
        if (!CATEGORIES.has(patch?.category)) next.category = local.category
        if (next.text.length === 0 && (next.sources || []).length === 0) throw Object.assign(new Error('记忆内容不能为空'), { statusCode: 400 })
        next.title = titleOf(next.text, next.category, next.sources?.[0]?.fileName)
      }
      if (isDateText(patch?.date)) {
        next.date = patch.date
        next.occurredAt = `${patch.date}T12:00:00`
      }
      if (CATEGORIES.has(patch?.category)) next.category = patch.category
      if (typeof patch?.title === 'string' && patch.title.trim().length > 0) next.title = patch.title.trim().slice(0, 60)
      if (typeof next.text === 'string' && next.text.length > MAX_TEXT) {
        throw Object.assign(new Error(`单条记忆最多 ${MAX_TEXT} 字，请拆分记录`), { statusCode: 400 })
      }
      await this.appendRevision(personId, next)
      return next
    })
  }

  /** Soft-delete one event by appending a tombstone revision. */
  async deleteEvent(personId, eventId) {
    return await this.mutex.run(async () => {
      await this.requirePerson(personId)
      const events = await this.loadEvents(personId)
      const current = events.get(String(eventId))
      if (!current || current.status === 'deleted') throw Object.assign(new Error('这条记忆不存在或已删除'), { statusCode: 404 })
      const next = { ...current, status: 'deleted', deletedAt: localTimestamp(), updatedAt: localTimestamp() }
      await this.appendRevision(personId, next)
      return { id: String(eventId), deleted: true }
    })
  }

  /** Build or reuse the BM25 index for active events. */
  async ensureIndex(personId, events) {
    const cached = this.indexCache.get(personId)
    if (cached && cached.count === events.length) return cached.index
    const index = buildIndex(events)
    this.indexCache.set(personId, { count: events.length, index })
    return index
  }

  /**
   * Search one person's active events.
   * @returns {Promise<{total:number, events:object[]}>}
   */
  async search(personId, input = {}) {
    await this.requirePerson(personId)
    const from = isDateText(input?.from) ? input.from : ''
    const to = isDateText(input?.to) ? input.to : ''
    const category = CATEGORIES.has(input?.category) ? input.category : ''
    const limit = Math.min(200, Math.max(1, Number.isInteger(input?.limit) ? input.limit : 50))
    const allEvents = await this.activeEvents(personId)
    let events = allEvents
    if (from) events = events.filter((event) => String(event.date) >= from)
    if (to) events = events.filter((event) => String(event.date) <= to)
    if (category) events = events.filter((event) => event.category === category)
    const query = cleanText(input?.query ?? '')
    if (query.length === 0) return { total: events.length, events: events.slice(0, limit), query: '' }
    // The index always covers the whole person; filters narrow the scoring
    // afterwards. Caching an index of a filtered subset would silently drop
    // matches on the next query that happens to have the same subset size.
    const index = await this.ensureIndex(personId, allEvents)
    const scores = scoreIndex(index, query)
    const scored = events
      .map((event) => ({ event, score: scores.get(event.id) || 0 }))
      .filter((entry) => entry.score > 0)
    scored.sort((left, right) => right.score - left.score || String(right.event.date).localeCompare(String(left.event.date)))
    const today = Date.now()
    const result = scored.slice(0, limit).map(({ event, score }) => {
      const ageDays = Math.max(0, (today - Date.parse(`${event.date}T12:00:00`)) / 86400000)
      return { ...event, score: Math.round(score * 1000) / 1000, relevance: Math.round((score + 0.05 * Math.exp(-ageDays / 90)) * 1000) / 1000 }
    })
    return { total: scored.length, events: result, query }
  }

  /** Latest events for the timeline, optionally filtered. */
  async list(personId, input = {}) {
    await this.requirePerson(personId)
    const limit = Math.min(500, Math.max(1, Number.isInteger(input?.limit) ? input.limit : 200))
    return { total: (await this.activeEvents(personId)).length, events: (await this.activeEvents(personId)).slice(0, limit) }
  }

  /** Aggregate counters for the memory panel. */
  async stats(personId) {
    await this.requirePerson(personId)
    const events = await this.activeEvents(personId)
    const byCategory = {}
    for (const event of events) byCategory[event.category] = (byCategory[event.category] || 0) + 1
    let blobCount = 0
    try { blobCount = (await readdir(this.blobsDir(personId))).length } catch {}
    return { total: events.length, byCategory, blobCount, lastEventAt: events[0]?.createdAt, lastEventDate: events[0]?.date }
  }

  /** Export one person's memory as JSON + readable Markdown. */
  async export(personId) {
    await this.requirePerson(personId)
    const events = await this.activeEvents(personId)
    const lines = [`# 健康记忆导出`, '', `成员：${(await this.requirePerson(personId)).name}`, `导出时间：${localTimestamp()}`, '']
    for (const event of events) {
      lines.push(`## ${event.date} · ${CATEGORY_LABELS[event.category] || event.category} · ${event.title}`)
      if (event.text) lines.push('', event.text)
      if ((event.tags || []).length > 0) lines.push('', `标签：${event.tags.join('、')}`)
      if ((event.sources || []).length > 0) lines.push('', `附件：${event.sources.map((item) => `${item.fileName}（${item.kind}）`).join('、')}`)
      lines.push('')
    }
    return { personId, exportedAt: localTimestamp(), events, markdown: lines.join('\n') }
  }

  /**
   * Stable interface for future wearable / external-health-data adapters.
   *
   * Adapters normalize their export into dated observations and call this
   * method; no wearable parser or OAuth flow is included yet.
   */
  async importObservations(personId, input) {
    return await this.mutex.run(async () => {
      await this.requirePerson(personId)
      const observations = Array.isArray(input?.observations) ? input.observations : []
      if (observations.length === 0) throw Object.assign(new Error('没有收到可导入的观测数据'), { statusCode: 400 })
      const adapter = cleanText(input?.source?.adapter ?? input?.source?.name ?? 'external').slice(0, 40) || 'external'
      const grouped = new Map()
      for (const item of observations.slice(0, 5000)) {
        if (!item || typeof item !== 'object') continue
        const date = isDateText(item.date) ? item.date : localDate()
        const metric = cleanText(item.metric).slice(0, 40)
        const label = cleanText(item.label || item.metric).slice(0, 40)
        if (item.value === null || item.value === undefined || typeof item.value === 'boolean') continue
        const rawValue = typeof item.value === 'string' ? item.value.trim() : item.value
        if (rawValue === '') continue
        const value = Number(rawValue)
        if (!metric || !Number.isFinite(value)) continue
        const unit = cleanText(item.unit).slice(0, 16)
        if (!grouped.has(date)) grouped.set(date, [])
        grouped.get(date).push({ metric, label, value, unit })
      }
      if (grouped.size === 0) throw Object.assign(new Error('观测数据格式不正确'), { statusCode: 400 })
      const prepared = []
      for (const [date, measurements] of Array.from(grouped.entries()).sort((left, right) => left[0].localeCompare(right[0]))) {
        const text = `外部健康数据导入（${adapter}）：${measurements.map((item) => `${item.label} ${item.value}${item.unit ? ` ${item.unit}` : ''}`).join('、')}。`
        if (text.length > MAX_TEXT) {
          throw Object.assign(new Error(`单条记忆最多 ${MAX_TEXT} 字，请拆分记录`), { statusCode: 400 })
        }
        const event = {
          version: 1,
          id: memoryId(),
          personId,
          date,
          occurredAt: `${date}T23:59:00`,
          category: 'wearable',
          kind: 'wearable',
          title: `${adapter} 导入 · ${date}`.slice(0, 60),
          text,
          entities: [],
          measurements,
          tags: measurements.map((item) => item.label).slice(0, 20),
          sources: [{ kind: 'wearable', fileName: cleanText(input?.source?.fileName || `${adapter} 导入`).slice(0, 60), adapter }],
          importedFrom: { adapter, importedAt: localTimestamp() },
          status: 'active',
          createdAt: localTimestamp(),
          updatedAt: localTimestamp(),
        }
        prepared.push(event)
      }
      const created = []
      for (const event of prepared) {
        await this.appendRevision(personId, event)
        created.push(event)
      }
      return { created, count: created.length }
    })
  }
}

export { CATEGORY_LABELS, CATEGORIES, MEMORY_DIR, EVENTS_FILE, BLOBS_DIR, MAX_TEXT }
