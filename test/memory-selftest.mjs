/**
 * Self-test for host/memory.js (`node test/memory-selftest.mjs`).
 *
 * Uses only synthetic data in a fresh mkdtemp() directory and real
 * HealthStore/HealthMemory instances; never touches the real health data dir.
 * Prints `ok` / `FAIL` / `TODO` lines and exits non-zero on any failure.
 *
 * Known host bugs already reported to Lead are tracked in KNOWN_BUGS: while a
 * flag is true a failing check is printed as `TODO` (not counted as failure);
 * once Lead fixes the bug the check passes on its own and the flag can be
 * removed. Run with MEMORY_SELFTEST_STRICT=1 to treat every TODO as FAIL.
 *
 * 2026-12-24: the five issues originally reported (search filtered index cache,
 * same-day same-second ordering, stats after deletePerson, blank observation
 * values coerced to 0, store.isDateText accepting 2026-02-30) were fixed by
 * Lead; all flags below are now disabled and the suite runs strict.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { appendFile, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HealthStore, localDate, safeFileName } from '../host/store.js'
import {
  BLOBS_DIR,
  CATEGORIES,
  CATEGORY_LABELS,
  EVENTS_FILE,
  HealthMemory,
  MAX_TEXT,
  MEMORY_DIR,
  extractLocal,
} from '../host/memory.js'

const failures = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ok  ${name}`)
  else {
    failures.push(name)
    console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`)
  }
}

const eq = (left, right) => JSON.stringify(left) === JSON.stringify(right)
const hasAll = (values, expected) => expected.every((value) => values.includes(value))
const isTimestamp = (value) => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(value))
const sortedObject = (value) => Object.fromEntries(
  Object.entries(value ?? {}).sort(([left], [right]) => left.localeCompare(right)),
)

/** Run an async probe and return the thrown error (or null). */
async function failureOf(fn) {
  try {
    await fn()
    return null
  } catch (error) {
    return error
  }
}

/** True when fn rejects; optional statusCode / message substring assertions. */
async function rejects(fn, statusCode, messagePart = '') {
  const error = await failureOf(fn)
  if (error === null) return false
  if (statusCode !== undefined && error.statusCode !== statusCode) return false
  if (messagePart !== '' && !String(error.message).includes(messagePart)) return false
  return true
}

/**
 * Known host issues reported to Lead (see QA report). All five original issues
 * are fixed as of 2026-12-24; keep the map/helper for any future regression.
 *  - searchFilterCache: filtered search subsets reused another subset's BM25 index.
 *  - sameDayNewestFirst: events added in the same second on one day listed oldest first.
 *  - statsAfterDelete: stats had no requirePerson and returned stale cached counts after deletePerson.
 *  - importBlankZero: importObservations coerced ''/null observation values to 0.
 *  - invalidCalendarDate: store.isDateText accepted 2026-02-30 (Date.parse rollover).
 */
const KNOWN_BUGS = {}
const STRICT = process.env.MEMORY_SELFTEST_STRICT === '1'
let knownSkipped = 0

/**
 * Check flagged as a known host bug. Passes normally; fails as TODO while the
 * bug is still present (unless STRICT), and shows a reminder to drop the flag
 * once the check starts passing.
 */
function todo(key, name, ok, detail = '') {
  if (ok) {
    console.log(`  ok  ${name}${KNOWN_BUGS[key] ? `  [TODO ${key} 已通过，可从 KNOWN_BUGS 移除]` : ''}`)
    return true
  }
  if (KNOWN_BUGS[key] && !STRICT) {
    knownSkipped += 1
    console.log(` TODO ${name}  [known bug: ${key}]${detail ? ` — ${detail}` : ''}`)
    return false
  }
  failures.push(name)
  console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`)
  return false
}

/* ------------------------------------------------------------------ */
/* extractLocal                                                        */
/* ------------------------------------------------------------------ */

function testExtractLocal() {
  console.log('extractLocal: 分类 / 实体 / 标签')
  const hasEntity = (result, type, name) => result.entities.some((item) => item.type === type && item.name === name)
  const measurement = (result, metric) => result.measurements.find((item) => item.metric === metric)
  const hasMeasurement = (result, metric, value, unit) => {
    const item = measurement(result, metric)
    return item !== undefined && item.value === value && item.unit === unit
  }

  const headache = extractLocal('今天下午头痛，有点恶心')
  check('症状文本 → category=symptom', headache.category === 'symptom', `actual=${headache.category}`)
  check('症状文本 → 实体包含 symptom:头痛 / symptom:恶心', hasEntity(headache, 'symptom', '头痛') && hasEntity(headache, 'symptom', '恶心'))
  check('症状文本 → 实体仅症状（2 个）且 tags 含 头痛/恶心', headache.entities.length === 2 && headache.entities.every((item) => item.type === 'symptom') && headache.tags.length === 2 && hasAll(headache.tags, ['头痛', '恶心']))
  check('症状文本 → 不误报测量值', headache.measurements.length === 0)

  const medication = extractLocal('二甲双胍 500mg 早晚各一次')
  check('用药文本 → category=medication', medication.category === 'medication', `actual=${medication.category}`)
  check('用药文本 → 实体包含 drug:二甲双胍，tags 含药名', medication.entities.length === 1 && hasEntity(medication, 'drug', '二甲双胍') && medication.tags.includes('二甲双胍'), JSON.stringify(medication.entities))

  const clinician = extractLocal('医生说血压控制得不错')
  check('医生文本 → category=clinician', clinician.category === 'clinician', `actual=${clinician.category}`)
  check('医生文本 → 实体包含 clinician:医生', clinician.entities.length === 1 && hasEntity(clinician, 'clinician', '医生'), JSON.stringify(clinician.entities))
  check('医生文本没有数字 → 不误报血压测量值', clinician.measurements.length === 0)

  const wearable = extractLocal('手环显示昨晚睡眠 6.5 小时，步数 8200')
  check('手环文本 → category=wearable', wearable.category === 'wearable', `actual=${wearable.category}`)
  check('手环文本 → 实体包含 wearable:手环 / wearable:步数', hasEntity(wearable, 'wearable', '手环') && hasEntity(wearable, 'wearable', '步数'))
  check('手环文本 → 睡眠 6.5 小时', hasMeasurement(wearable, 'sleep_hours', 6.5, '小时') && measurement(wearable, 'sleep_hours')?.label === '睡眠时长', JSON.stringify(measurement(wearable, 'sleep_hours')))
  check('手环文本 → 步数 8200 步', hasMeasurement(wearable, 'steps', 8200, '步') && measurement(wearable, 'steps')?.label === '步数', JSON.stringify(measurement(wearable, 'steps')))
  check('手环文本 → tags 含 睡眠时长/步数', hasAll(wearable.tags, ['睡眠时长', '步数']))

  console.log('extractLocal: 测量值（数值 / 单位 / 标签）')
  const bp = extractLocal('血压 145/95')
  check('血压 145/95 → 收缩压 145 mmHg', hasMeasurement(bp, 'sbp', 145, 'mmHg') && measurement(bp, 'sbp')?.label === '收缩压')
  check('血压 145/95 → 舒张压 95 mmHg', hasMeasurement(bp, 'dbp', 95, 'mmHg') && measurement(bp, 'dbp')?.label === '舒张压')
  check('体温 38.2 → temperature_c 38.2 ℃', hasMeasurement(extractLocal('体温 38.2'), 'temperature_c', 38.2, '℃') && measurement(extractLocal('体温 38.2'), 'temperature_c')?.label === '体温')
  check('体重 78.5kg → weight_kg 78.5 kg', hasMeasurement(extractLocal('体重 78.5kg'), 'weight_kg', 78.5, 'kg') && measurement(extractLocal('体重 78.5kg'), 'weight_kg')?.label === '体重')
  check('体重 150 斤 → 75 kg', hasMeasurement(extractLocal('体重 150 斤'), 'weight_kg', 75, 'kg') && measurement(extractLocal('体重 150 斤'), 'weight_kg')?.label === '体重')
  check('心率 88 → heart_rate 88 次/分', hasMeasurement(extractLocal('心率 88'), 'heart_rate', 88, '次/分') && measurement(extractLocal('心率 88'), 'heart_rate')?.label === '心率')
  check('血氧 97% → spo2 97 %', hasMeasurement(extractLocal('血氧 97%'), 'spo2', 97, '%') && measurement(extractLocal('血氧 97%'), 'spo2')?.label === '血氧饱和度')
  check('睡眠 6.5 小时 → sleep_hours 6.5 小时', hasMeasurement(extractLocal('睡眠 6.5 小时'), 'sleep_hours', 6.5, '小时'))
  check('步数 8200 → steps 8200 步', hasMeasurement(extractLocal('步数 8200'), 'steps', 8200, '步'))
  check('血糖 6.4 mmol/L → fasting_glucose 6.4 mmol/L', hasMeasurement(extractLocal('空腹血糖 6.4 mmol/L'), 'fasting_glucose', 6.4, 'mmol/L'), JSON.stringify(extractLocal('空腹血糖 6.4 mmol/L').measurements))
  check('体重标签进入 tags', extractLocal('体重 78.5kg').tags.includes('体重'))

  const combo = extractLocal('体重78.5公斤，体温36.8℃，血压 130/85，心率 72，血氧饱和度 98%，睡了 7.5 小时，走了 9500 步')
  check('组合文本 → 8 个测量值全部提取', combo.measurements.length === 8
    && hasMeasurement(combo, 'weight_kg', 78.5, 'kg')
    && hasMeasurement(combo, 'temperature_c', 36.8, '℃')
    && hasMeasurement(combo, 'sbp', 130, 'mmHg')
    && hasMeasurement(combo, 'dbp', 85, 'mmHg')
    && hasMeasurement(combo, 'heart_rate', 72, '次/分')
    && hasMeasurement(combo, 'spo2', 98, '%')
    && hasMeasurement(combo, 'sleep_hours', 7.5, '小时')
    && hasMeasurement(combo, 'steps', 9500, '步'), combo.measurements.map((item) => `${item.metric}=${item.value}`).join(','))
}

/* ------------------------------------------------------------------ */
/* addEvent: main dataset for member 甲                                */
/* ------------------------------------------------------------------ */

async function testAddMainEvents(memory, alice) {
  console.log('addEvent: 主数据集（文本 / 日期 / 标题 / category / createdAt）')
  const specs = [
    ['e1', { text: '今天下午头痛，有点恶心', date: '2026-12-20' }, 'symptom'],
    ['e2', { text: '昨晚吃了布洛芬', date: '2026-12-19' }, 'medication'],
    ['e3', { text: '医生说要复查血常规', date: '2026-12-18' }, 'clinician'],
    ['e4', { text: '手环睡眠 6 小时', date: '2026-12-17' }, 'wearable'],
    ['e5', { text: '手环显示 HRV 45，SpO2 97%', date: '2026-12-16' }, 'wearable'],
    ['e6', { text: '体检报告：血压 145/95，体重 78.5kg', date: '2026-12-15' }, 'test'],
  ]
  const events = {}
  const today = localDate()
  for (const [key, input, category] of specs) {
    const event = await memory.addEvent(alice.id, input)
    events[key] = event
    check(`${key} addEvent → 自动分类 ${category}`, event.category === category, `actual=${event.category}`)
    check(`${key} addEvent → text/date/自动 title`, event.text === input.text && event.date === input.date && event.title === input.text, `title=${event.title}`)
    check(`${key} addEvent → personId/id/version/status/occurredAt`, event.personId === alice.id && /^m_[0-9a-f]{12}$/.test(event.id) && event.version === 1 && event.status === 'active' && event.occurredAt === `${input.date}T12:00:00`)
    check(`${key} addEvent → createdAt/updatedAt 为服务端本地时间戳`, isTimestamp(event.createdAt) && event.createdAt.slice(0, 10) === today && event.updatedAt === event.createdAt, `createdAt=${event.createdAt}`)
    check(`${key} addEvent → sources 默认为空数组`, Array.isArray(event.sources) && event.sources.length === 0)
  }
  check('6 个事件 id 互不重复', new Set(Object.values(events).map((event) => event.id)).size === 6)
  check('e1 保存后实体/tags 由文本抽取', eq(events.e1.entities, [{ type: 'symptom', name: '头痛' }, { type: 'symptom', name: '恶心' }]) && hasAll(events.e1.tags, ['头痛', '恶心']))
  check('e2 保存后实体含 drug:布洛芬', events.e2.entities.some((item) => item.type === 'drug' && item.name === '布洛芬'))
  check('e3 保存后实体含 clinician:医生 与 test:血常规', events.e3.entities.some((item) => item.type === 'clinician' && item.name === '医生') && events.e3.entities.some((item) => item.type === 'test' && item.name === '血常规'))
  check('e4 保存后测量值 sleep_hours=6', eq(events.e4.measurements, [{ metric: 'sleep_hours', label: '睡眠时长', value: 6, unit: '小时' }]))
  check('e5 保存后测量值 spo2=97', eq(events.e5.measurements, [{ metric: 'spo2', label: '血氧饱和度', value: 97, unit: '%' }]))
  check('e6 保存后测量值 sbp/dbp/weight_kg', events.e6.measurements.length === 3 && eq(events.e6.measurements.map((item) => [item.metric, item.value, item.unit]), [['sbp', 145, 'mmHg'], ['dbp', 95, 'mmHg'], ['weight_kg', 78.5, 'kg']]))
  return events
}

/* ------------------------------------------------------------------ */
/* blob / validateSources                                              */
/* ------------------------------------------------------------------ */

async function testBlob(memory, store, alice, bob) {
  console.log('blob: saveBlob / readBlob / 路径安全 / validateSources')
  const textBuf = Buffer.from('体检摘要：血压偏高，建议复查。', 'utf8')
  const expectedSha = createHash('sha256').update(textBuf).digest('hex')
  const txtBlob = await memory.saveBlob(bob.id, textBuf, '体检摘要.txt', 'text/plain')
  check('saveBlob → blobId = sha256 + 扩展名', txtBlob.blobId === `${expectedSha}.txt`, `blobId=${txtBlob.blobId}`)
  check('saveBlob → 返回 bytes / sha256 / kind', txtBlob.bytes === textBuf.length && txtBlob.sha256 === expectedSha && txtBlob.kind === 'file')
  check('saveBlob → 返回 mime / fileName', txtBlob.mime === 'text/plain' && txtBlob.fileName === '体检摘要.txt')
  check('saveBlob → 文件落在 <person>/memory/blobs 目录', existsSync(join(memory.blobsDir(bob.id), txtBlob.blobId)) && (await readdir(memory.blobsDir(bob.id))).includes(txtBlob.blobId) && memory.blobsDir(bob.id) === join(store.dataDir, bob.id, MEMORY_DIR, BLOBS_DIR))
  const txtRead = await memory.readBlob(bob.id, txtBlob.blobId)
  check('readBlob → 内容字节一致', Buffer.compare(txtRead.data, textBuf) === 0)
  check('readBlob → 按扩展名推断 MIME（text/plain; charset=utf-8）', txtRead.mime === 'text/plain; charset=utf-8', `mime=${txtRead.mime}`)

  const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03])
  const pngBlob = await memory.saveBlob(bob.id, pngBuf, 'screenshot', 'image/png')
  check('无扩展名文件名 → 按 mime 补 .png、kind=image', pngBlob.blobId === `${createHash('sha256').update(pngBuf).digest('hex')}.png` && pngBlob.kind === 'image' && pngBlob.mime === 'image/png', JSON.stringify(pngBlob))
  const pngRead = await memory.readBlob(bob.id, pngBlob.blobId)
  check('二进制 blob → 读回字节一致、MIME=image/png', Buffer.compare(pngRead.data, pngBuf) === 0 && pngRead.mime === 'image/png')

  console.log('blob: blobId 路径遍历 / 非法标识被拒')
  const badIds = ['../x', '..\\x', 'AB', 'A'.repeat(64), 'a'.repeat(63), `${'a'.repeat(64)}/../x`, `../${'a'.repeat(64)}.txt`, `${'a'.repeat(64)}.toolongext`, '']
  const rejectedBad = badIds.filter((bad) => {
    try {
      memory.blobPath(bob.id, bad)
      return false
    } catch {
      return true
    }
  })
  check('blobPath 拒绝全部路径遍历/非法标识', rejectedBad.length === badIds.length, `未被拒: ${badIds.filter((bad) => !rejectedBad.includes(bad)).map((bad) => JSON.stringify(bad)).join(', ')}`)
  check('readBlob 拒绝 ../x 与 AB', await rejects(() => memory.readBlob(bob.id, '../x')) && await rejects(() => memory.readBlob(bob.id, 'AB')))
  check('blobPath 合法标识落在 blobs 目录内', memory.blobPath(bob.id, txtBlob.blobId) === join(memory.blobsDir(bob.id), txtBlob.blobId))

  const evil = await memory.saveBlob(bob.id, Buffer.from('evil-content'), '../../evil.txt')
  const evilPath = join(store.dataDir, 'evil.txt')
  const evilPath2 = join(store.dataDir, bob.id, 'evil.txt')
  const evilPath3 = join(store.dataDir, bob.id, 'memory', 'evil.txt')
  check('saveBlob 清洗文件名中的目录分隔符', !evil.fileName.includes('/') && !evil.fileName.includes('\\') && !evil.fileName.startsWith('.') && evil.fileName === safeFileName('../../evil.txt'), `fileName=${evil.fileName}`)
  check('saveBlob 只写入 blobs 目录，不产生穿越文件', existsSync(join(memory.blobsDir(bob.id), evil.blobId)) && !existsSync(evilPath) && !existsSync(evilPath2) && !existsSync(evilPath3))
  check('saveBlob 对缺少 mime 的未知扩展名回退 octet-stream', (await memory.saveBlob(bob.id, Buffer.from('bin'), 'data.bin')).mime === 'application/octet-stream')

  console.log('blob: 重复内容不重复写文件')
  const filesBeforeDup = (await readdir(memory.blobsDir(bob.id))).sort()
  const dup1 = await memory.saveBlob(bob.id, textBuf, '体检摘要.txt', 'text/plain')
  const mtime1 = (await stat(memory.blobPath(bob.id, dup1.blobId))).mtimeMs
  await new Promise((resolve) => setTimeout(resolve, 40))
  const dup2 = await memory.saveBlob(bob.id, textBuf, '另一个名字.txt', 'text/plain')
  const mtime2 = (await stat(memory.blobPath(bob.id, dup2.blobId))).mtimeMs
  const filesAfterDup = (await readdir(memory.blobsDir(bob.id))).sort()
  check('重复 saveBlob 返回相同 blobId（内容寻址）', dup1.blobId === txtBlob.blobId && dup2.blobId === txtBlob.blobId)
  check('重复 saveBlob 不重复写文件（文件数/修改时间不变）', eq(filesBeforeDup, filesAfterDup) && mtime1 === mtime2, `files ${filesBeforeDup.length}->${filesAfterDup.length}, mtime ${mtime1}->${mtime2}`)

  console.log('blob: validateSources 只接受存在的 blob（且按成员隔离）')
  check('validateSources 显式拒绝非法 blobId：../x（400）', await rejects(() => memory.validateSources(bob.id, [{ blobId: '../x' }]), 400, '附件标识无效'))
  check('validateSources 显式拒绝非法 blobId：AB（400）', await rejects(() => memory.validateSources(bob.id, [{ blobId: 'AB' }]), 400, '附件标识无效'))
  check('validateSources 显式拒绝非法 blobId：扩展名过长 / 非字符串（400）', await rejects(() => memory.validateSources(bob.id, [{ blobId: 'a'.repeat(64) + '.toolongext' }]), 400, '附件标识无效') && await rejects(() => memory.validateSources(bob.id, [{ blobId: 123 }]), 400, '附件标识无效') && await rejects(() => memory.validateSources(bob.id, [{}]), 400, '附件标识无效'))
  const ignoredEntries = await memory.validateSources(bob.id, [null, 'x', undefined])
  check('validateSources 跳过非对象条目（null/字符串/undefined）', Array.isArray(ignoredEntries) && ignoredEntries.length === 0, `got ${JSON.stringify(ignoredEntries)}`)
  check('validateSources 拒绝不存在的合法格式 blob（400）', await rejects(() => memory.validateSources(bob.id, [{ blobId: 'f'.repeat(64) + '.pdf', fileName: '不存在.pdf' }]), 400, '不存在'))
  check('validateSources 拒绝不存在的无扩展名 blob（400）', await rejects(() => memory.validateSources(bob.id, [{ blobId: 'f'.repeat(64) }]), 400))
  const normalized = await memory.validateSources(bob.id, [{ blobId: txtBlob.blobId, kind: 'pdf', fileName: 'a/b:c.txt', mime: 'text/plain', bytes: 12345, transcript: '  语音转写内容  ' }])
  const normalizedSource = normalized[0]
  check('validateSources 接受存在的 blob 并规范化字段', normalized.length === 1 && normalizedSource.blobId === txtBlob.blobId && normalizedSource.kind === 'pdf' && normalizedSource.fileName === 'a_b_c.txt' && normalizedSource.mime === 'text/plain' && normalizedSource.bytes === 12345 && normalizedSource.sha256 === txtBlob.sha256 && normalizedSource.transcript === '语音转写内容', JSON.stringify(normalized))
  const defaults = await memory.validateSources(bob.id, [{ blobId: pngBlob.blobId }])
  check('validateSources 默认 kind=file、mime=octet-stream、sha256 取 blobId 前缀', defaults.length === 1 && defaults[0].kind === 'file' && defaults[0].mime === 'application/octet-stream' && defaults[0].sha256 === pngBlob.sha256 && defaults[0].bytes === undefined, JSON.stringify(defaults))

  const aliceBuf = Buffer.from('仅属于甲成员的附件内容', 'utf8')
  const aliceBlob = await memory.saveBlob(alice.id, aliceBuf, '甲成员附件.txt', 'text/plain')
  check('跨成员：validateSources 拒绝引用他人 blob（400）', await rejects(() => memory.validateSources(bob.id, [{ blobId: aliceBlob.blobId, fileName: '甲成员附件.txt' }]), 400, '不存在'))
  check('跨成员：readBlob 拒绝读取他人 blob', await rejects(() => memory.readBlob(bob.id, aliceBlob.blobId)))
  check('跨成员：readBlob 拒绝他人非法标识', await rejects(() => memory.readBlob(bob.id, '../x')))
  return { txtBlob, pngBlob, aliceBlob }
}

/* ------------------------------------------------------------------ */
/* addEvent: edge cases on member 乙                                   */
/* ------------------------------------------------------------------ */

async function testAddEventEdges(memory, bob, blobs) {
  console.log('addEvent: 标题/分类覆盖、来源、空内容、日期回退、超限、source 校验、blob 复用')
  const first = await memory.addEvent(bob.id, {
    text: '今天下午头痛，有点恶心',
    date: '2026-12-20',
    title: '乙成员下午的不适',
    category: 'symptom',
  })
  check('显式 title 覆盖自动标题', first.title === '乙成员下午的不适' && first.text === '今天下午头痛，有点恶心' && first.category === 'symptom' && first.date === '2026-12-20')
  check('显式字段不改写抽取结果（实体/tags 仍来自文本）', first.entities.some((item) => item.type === 'symptom' && item.name === '头痛') && first.tags.includes('头痛') && first.tags.includes('恶心'))
  check('addEvent 返回 personId/id/status/version', first.personId === bob.id && /^m_[0-9a-f]{12}$/.test(first.id) && first.status === 'active' && first.version === 1)

  // "zebra" is an English token that appears only in this member's event, so
  // cross-member search checks are not affected by single-character n-grams.
  const longTitle = await memory.addEvent(bob.id, { text: 'zebra 显式长标题测试', title: 'T'.repeat(80), date: '2026-12-18' })
  check('显式 title 截断到 60 字', longTitle.title === 'T'.repeat(60) && longTitle.title.length === 60)
  const multi = await memory.addEvent(bob.id, { text: '第一行作为标题\n第二行正文内容', date: '2026-12-18' })
  check('自动 title 取首个非空行', multi.title === '第一行作为标题' && multi.text === '第一行作为标题\n第二行正文内容')
  const longLine = await memory.addEvent(bob.id, { text: '长'.repeat(50) + '\n第二行', date: '2026-12-18' })
  check('自动 title 截断到 32 字', longLine.title === '长'.repeat(32) && longLine.title.length === 32)
  const crlf = await memory.addEvent(bob.id, { text: '  第一行  \r\n第二行  ', date: '2026-12-18' })
  check('文本清理：CRLF 归一化并去掉首尾空白', crlf.text === '第一行  \n第二行' && crlf.title === '第一行', `text=${JSON.stringify(crlf.text)}, title=${JSON.stringify(crlf.title)}`)

  const alias = await memory.addEvent(bob.id, { note: '用 note 字段记录的用药：吃了布洛芬', category: 'mood', date: '2026-12-18', occurredAt: '2026-12-18T08:30:00' })
  check('note 作为 text 别名', alias.text === '用 note 字段记录的用药：吃了布洛芬' && alias.date === '2026-12-18')
  check('显式 category 覆盖自动分类（mood）且不改写抽取实体', alias.category === 'mood' && alias.entities.some((item) => item.type === 'drug' && item.name === '布洛芬'))
  check('显式 occurredAt 保留', alias.occurredAt === '2026-12-18T08:30:00')

  const forged = await memory.addEvent(bob.id, { text: 'recordedAt 字段由系统自动填入', date: '2026-12-18', createdAt: '2000-01-01T00:00:00' })
  check('createdAt 由服务端生成而非客户端传入', isTimestamp(forged.createdAt) && forged.createdAt !== '2000-01-01T00:00:00' && forged.createdAt.slice(0, 10) === localDate(), `createdAt=${forged.createdAt}`)

  const today = localDate()
  for (const bad of ['2026-13-40', '2026/12/20', '2026-2-3', 'not-a-date', '']) {
    const event = await memory.addEvent(bob.id, { text: `非法日期回退：${bad || '空'}`, date: bad })
    check(`非法日期回退今天：${JSON.stringify(bad)}`, event.date === today, `actual=${event.date}`)
  }
  const defaultDate = await memory.addEvent(bob.id, { text: '未传日期默认今天' })
  check('未传日期默认今天且 occurredAt=当天中午', defaultDate.date === today && defaultDate.occurredAt === `${today}T12:00:00`)
  const feb30 = await memory.addEvent(bob.id, { text: '非法日历日期测试', date: '2026-02-30' })
  todo('invalidCalendarDate', '非法日历日期 2026-02-30 回退今天（isDateText 不应滚动到 3 月）', feb30.date === today, `actual=${feb30.date}（host/store.js isDateText 接受了 2026-02-30）`)

  console.log('addEvent: 仅 sources / 同一 blob 复用')
  const sourceOnly = await memory.addEvent(bob.id, {
    date: '2026-12-16',
    sources: [{ blobId: blobs.txtBlob.blobId, kind: 'voice', fileName: '体检摘要.txt', mime: 'text/plain', bytes: blobs.txtBlob.bytes, transcript: '语音转写补充' }],
  })
  check('仅 sources 无文本可保存（text=""）', sourceOnly.text === '' && sourceOnly.date === '2026-12-16' && sourceOnly.sources.length === 1)
  check('仅 sources 的 title 回退为附件名', sourceOnly.title === '体检摘要.txt', `title=${sourceOnly.title}`)
  check('仅 sources 默认 category=other，无实体/测量值/标签', sourceOnly.category === 'other' && sourceOnly.entities.length === 0 && sourceOnly.measurements.length === 0 && sourceOnly.tags.length === 0)
  check('sources 规范化保留 blobId/sha256/kind/transcript', sourceOnly.sources[0].blobId === blobs.txtBlob.blobId && sourceOnly.sources[0].sha256 === blobs.txtBlob.sha256 && sourceOnly.sources[0].kind === 'voice' && sourceOnly.sources[0].transcript === '语音转写补充')

  const reuse = await memory.addEvent(bob.id, {
    text: '复用同一个附件：体检摘要复看',
    date: '2026-12-16',
    sources: [{ blobId: blobs.txtBlob.blobId, kind: 'file', fileName: '体检摘要.txt', mime: 'text/plain', bytes: blobs.txtBlob.bytes }],
  })
  check('同一 blob 可被多条事件复用', reuse.sources.length === 1 && reuse.sources[0].blobId === blobs.txtBlob.blobId && sourceOnly.sources[0].blobId === reuse.sources[0].blobId)
  check('复用 blob 不新增 blob 文件', (await readdir(memory.blobsDir(bob.id))).filter((name) => name === blobs.txtBlob.blobId).length === 1)

  console.log('addEvent: 空内容 / 超限 / source 校验')
  const beforeEmpty = (await memory.list(bob.id)).total
  check('空文本且无来源被拒（400）', await rejects(() => memory.addEvent(bob.id, { text: '   \n\t ' }), 400, '请写点什么'))
  check('{} 被拒（400）', await rejects(() => memory.addEvent(bob.id, {}), 400))
  check('仅空 sources 数组被拒（400）', await rejects(() => memory.addEvent(bob.id, { text: '', sources: [] }), 400))
  check('空内容被拒后未新增事件', (await memory.list(bob.id)).total === beforeEmpty)

  const beforeLong = (await memory.list(bob.id)).total
  check('文本超限（MAX_TEXT+1）被拒（400）', await rejects(() => memory.addEvent(bob.id, { text: 'x'.repeat(MAX_TEXT + 1) }), 400, '最多'))
  check('超限被拒后未新增事件', (await memory.list(bob.id)).total === beforeLong)
  const boundary = await memory.addEvent(bob.id, { text: 'y'.repeat(MAX_TEXT), date: '2026-12-14' })
  check('恰好 MAX_TEXT 字可保存', boundary.text.length === MAX_TEXT && boundary.title.length === 32, `len=${boundary.text.length}, titleLen=${boundary.title.length}`)

  const beforeInvalidSource = (await memory.list(bob.id)).total
  check('addEvent 引用任意 blobId（../x、AB）被拒（400）', await rejects(() => memory.addEvent(bob.id, { text: '带非法附件标识的记录', date: '2026-12-13', sources: [{ blobId: '../x' }, { blobId: 'AB' }] }), 400, '附件标识无效'))
  check('非法 blobId 被拒后未新增事件', (await memory.list(bob.id)).total === beforeInvalidSource)

  const beforeMissing = (await memory.list(bob.id)).total
  const missingBlobId = 'f'.repeat(64) + '.pdf'
  check('不存在的 blob 被拒（400）', await rejects(() => memory.addEvent(bob.id, { text: '带不存在附件的记录', sources: [{ blobId: missingBlobId, fileName: '不存在.pdf' }] }), 400, '不存在'))
  check('不存在 blob 被拒后未新增事件', (await memory.list(bob.id)).total === beforeMissing)
  check('仅非法 blobId 且无文本被拒（400，附件标识无效）', await rejects(() => memory.addEvent(bob.id, { sources: [{ blobId: '../x' }] }), 400, '附件标识无效'))
  check('仅非法 blobId 且无文本被拒后未新增事件', (await memory.list(bob.id)).total === beforeMissing)

  return { first, alias, longTitle, longLine, multi, crlf, sourceOnly, reuse }
}

/* ------------------------------------------------------------------ */
/* list / search                                                       */
/* ------------------------------------------------------------------ */

async function testListAndSearch(memory, store, alice, bob, events, bobEvents) {
  console.log('list: 最新在前 / limit / total')
  const list = await memory.list(alice.id)
  check('list total=6 且返回全部事件', list.total === 6 && list.events.length === 6)
  check('list 最新在前（按日期倒序）', eq(list.events.map((event) => event.id), [events.e1.id, events.e2.id, events.e3.id, events.e4.id, events.e5.id, events.e6.id]), `dates=${list.events.map((event) => event.date).join(',')}`)
  check('list 事件归属当前成员', list.events.every((event) => event.personId === alice.id))
  const limited = await memory.list(alice.id, { limit: 2 })
  check('list limit=2：只返回 2 条但 total 仍为 6', limited.total === 6 && limited.events.length === 2 && eq(limited.events.map((event) => event.id), [events.e1.id, events.e2.id]))

  console.log('search: 中文 BM25 / 多词 / 英文大小写 / 分类与日期过滤')
  // Fresh instance per query so these functional checks do not depend on the
  // per-instance index cache (cache reuse is exercised in testSearchIndexCache).
  const query = (input, personId = alice.id) => new HealthMemory({ store }).search(personId, input)
  const labelOf = (id) => Object.keys(events).find((key) => events[key].id === id) ?? id
  const ranked = async (name, input, expectedIds) => {
    const result = await query(input)
    const ids = result.events.map((event) => event.id)
    const fieldsOk = result.events.every((event) => typeof event.score === 'number'
      && typeof event.relevance === 'number'
      && Number.isFinite(event.score)
      && Number.isFinite(event.relevance)
      && event.score > 0
      && event.relevance >= event.score)
    check(name, eq(ids, expectedIds) && result.total === ids.length && fieldsOk, `total=${result.total}, got=[${ids.map(labelOf).join(',')}], want=[${expectedIds.map(labelOf).join(',')}]`)
    return result
  }

  const headache = await ranked('搜索「头痛」→ e1（score/relevance 为数字）', { query: '  头痛  ' }, [events.e1.id])
  check('search 回显清理后的 query', headache.query === '头痛')
  await ranked('搜索「今天下午头痛」→ e1', { query: '今天下午头痛' }, [events.e1.id])
  await ranked('搜索「布洛芬」→ e2', { query: '布洛芬' }, [events.e2.id])
  await ranked('搜索「昨晚吃了布洛芬」→ e2', { query: '昨晚吃了布洛芬' }, [events.e2.id])
  await ranked('搜索「医生」→ e3', { query: '医生' }, [events.e3.id])
  await ranked('中文口语问句「医生说过什么」→ e3', { query: '医生说过什么' }, [events.e3.id])
  await ranked('中文多词「头痛 恶心」→ e1', { query: '头痛 恶心' }, [events.e1.id])
  await ranked('中文多词「医生 复查」→ e3', { query: '医生 复查' }, [events.e3.id])
  await ranked('搜索「睡眠」→ e4', { query: '睡眠' }, [events.e4.id])
  await ranked('搜索「体检」→ e6', { query: '体检' }, [events.e6.id])
  const lowerHrv = await ranked('英文小写「hrv」→ e5', { query: 'hrv' }, [events.e5.id])
  const upperHrv = await ranked('英文大写「HRV」→ e5（大小写不敏感）', { query: 'HRV' }, [events.e5.id])
  check('hrv / HRV 结果与得分一致', eq(lowerHrv.events.map((event) => [event.id, event.score]), upperHrv.events.map((event) => [event.id, event.score])))
  const lowerSpo2 = await ranked('英文小写「spo2」→ e5', { query: 'spo2' }, [events.e5.id])
  const upperSpo2 = await ranked('英文大写「SPO2」→ e5（大小写不敏感）', { query: 'SPO2' }, [events.e5.id])
  check('spo2 / SPO2 结果与得分一致', eq(lowerSpo2.events.map((event) => [event.id, event.score]), upperSpo2.events.map((event) => [event.id, event.score])))

  const none = await query({ query: '骨折' })
  const noneEn = await query({ query: 'zzzz' })
  check('搜索无结果时 total=0 且 events=[]', none.total === 0 && none.events.length === 0 && noneEn.total === 0 && noneEn.events.length === 0, `骨折=${none.total}, zzzz=${noneEn.total}`)

  console.log('search: 分类过滤 / 日期过滤 / limit')
  const byCategory = async (name, input, expectedIds) => {
    const result = await query(input)
    const ids = result.events.map((event) => event.id)
    check(name, result.total === ids.length && eq(ids, expectedIds), `total=${result.total}, got=[${ids.map(labelOf).join(',')}], want=[${expectedIds.map(labelOf).join(',')}]`)
    return result
  }
  await byCategory('仅分类 medication（空 query）→ e2', { category: 'medication' }, [events.e2.id])
  await byCategory('仅分类 wearable（空 query）→ e4,e5', { category: 'wearable' }, [events.e4.id, events.e5.id])
  await byCategory('仅分类 test（空 query）→ e6', { category: 'test' }, [events.e6.id])
  await ranked('query「头痛」+ category=medication → 0 条', { query: '头痛', category: 'medication' }, [])
  await ranked('query「睡眠」+ category=wearable → e4', { query: '睡眠', category: 'wearable' }, [events.e4.id])
  await ranked('query「布洛芬」+ category=medication → e2', { query: '布洛芬', category: 'medication' }, [events.e2.id])

  await byCategory('日期过滤 from=12-18 to=12-20 → e1,e2,e3', { from: '2026-12-18', to: '2026-12-20' }, [events.e1.id, events.e2.id, events.e3.id])
  await byCategory('日期过滤 from=12-16 → e1..e5', { from: '2026-12-16' }, [events.e1.id, events.e2.id, events.e3.id, events.e4.id, events.e5.id])
  await byCategory('日期过滤 to=12-16 → e5,e6', { to: '2026-12-16' }, [events.e5.id, events.e6.id])
  await ranked('query「医生」+ from=12-19 → 0 条（日期排除）', { query: '医生', from: '2026-12-19' }, [])
  await ranked('query「医生」+ to=12-18 → e3', { query: '医生', to: '2026-12-18' }, [events.e3.id])
  await ranked('query「头痛」+ 单日 12-20 → e1', { query: '头痛', from: '2026-12-20', to: '2026-12-20' }, [events.e1.id])
  await ranked('query「医生」+ 单日 12-18 → e3', { query: '医生', from: '2026-12-18', to: '2026-12-18' }, [events.e3.id])
  await ranked('query「睡眠」+ wearable + 单日 12-17 → e4', { query: '睡眠', category: 'wearable', from: '2026-12-17', to: '2026-12-17' }, [events.e4.id])
  await ranked('query「睡眠」+ wearable + 单日 12-16 → 0 条', { query: '睡眠', category: 'wearable', from: '2026-12-16', to: '2026-12-16' }, [])
  await ranked('非法 category/from/to 被忽略 → 按原 query 命中 e1', { query: '头痛', category: 'bogus', from: 'bad', to: 'bad' }, [events.e1.id])

  const limitedAll = await query({ limit: 2 })
  check('search 空 query + limit=2：total=6、只返回 e1,e2', limitedAll.total === 6 && eq(limitedAll.events.map((event) => event.id), [events.e1.id, events.e2.id]))
  const limitedQuery = await query({ query: '手环', limit: 1 })
  check('search 带 query + limit=1：total=2、只返回 1 条且带 score/relevance', limitedQuery.total === 2 && limitedQuery.events.length === 1 && typeof limitedQuery.events[0]?.score === 'number' && typeof limitedQuery.events[0]?.relevance === 'number' && limitedQuery.events[0].score > 0)

  console.log('search: 不跨成员')
  const bobHeadache = await query({ query: '头痛' }, bob.id)
  check('B 搜索「头痛」只命中 B 自己的事件', bobHeadache.total === 1 && bobHeadache.events[0]?.id === bobEvents.first.id && bobHeadache.events[0]?.id !== events.e1.id, `total=${bobHeadache.total}`)
  const bobDoctor = await query({ query: '医生' }, bob.id)
  check('A 有「医生」记录而 B 搜索「医生」为 0', bobDoctor.total === 0, `B total=${bobDoctor.total}, hits=${bobDoctor.events.map((event) => `${event.id}:${event.title}`).join(' | ')}`)
  const aliceIbuprofen = await query({ query: '布洛芬' })
  check('A 搜索「布洛芬」只命中 A 的 e2', aliceIbuprofen.total === 1 && aliceIbuprofen.events[0]?.id === events.e2.id)
}

async function testSearchIndexCache(store, alice, events) {
  console.log('search: 索引缓存与筛选子集（BUG-1 回归）')
  // Two filtered searches whose result subsets both have 2 events. A cache
  // keyed only by subset length would reuse the first subset's index and miss.
  const firstInstance = new HealthMemory({ store })
  const first = await firstInstance.search(alice.id, { query: '睡眠', category: 'wearable' })
  const second = await firstInstance.search(alice.id, { query: '头痛', from: '2026-12-19' })
  const firstDetail = `first=${first.total}[${first.events.map((event) => event.title).join('|')}], second=${second.total}[${second.events.map((event) => event.title).join('|')}] (期望 second=1[今天下午头痛，有点恶心])`
  todo('searchFilterCache', '筛选子集大小相同也不串用另一子集的索引（先 wearable 后日期）', first.total === 1 && first.events[0]?.id === events.e4.id && second.total === 1 && second.events[0]?.id === events.e1.id, firstDetail)

  const secondInstance = new HealthMemory({ store })
  const third = await secondInstance.search(alice.id, { query: '头痛', from: '2026-12-19' })
  const fourth = await secondInstance.search(alice.id, { query: '睡眠', category: 'wearable' })
  const secondDetail = `third=${third.total}[${third.events.map((event) => event.title).join('|')}], fourth=${fourth.total}[${fourth.events.map((event) => event.title).join('|')}] (期望 fourth=1[手环睡眠 6 小时])`
  todo('searchFilterCache', '筛选子集大小相同也不串用另一子集的索引（先日期后 wearable）', third.total === 1 && third.events[0]?.id === events.e1.id && fourth.total === 1 && fourth.events[0]?.id === events.e4.id, secondDetail)

  const sameInstance = new HealthMemory({ store })
  const x = await sameInstance.search(alice.id, { query: '头痛' })
  const y = await sameInstance.search(alice.id, { query: '布洛芬' })
  check('同一实例连续不筛选搜索命中正确（正常索引复用）', x.total === 1 && x.events[0]?.id === events.e1.id && y.total === 1 && y.events[0]?.id === events.e2.id)
}

/* ------------------------------------------------------------------ */
/* same-day ordering                                                   */
/* ------------------------------------------------------------------ */

async function testSameDayOrdering(memory, store, bob) {
  console.log('list: 同一天内连续新增时最新在前（BUG-2 回归）')
  const first = await memory.addEvent(bob.id, { text: '同秒排序第一条', date: '2026-12-11' })
  const second = await memory.addEvent(bob.id, { text: '同秒排序第二条', date: '2026-12-11' })
  const third = await memory.addEvent(bob.id, { text: '同秒排序第三条', date: '2026-12-11' })
  const list = await new HealthMemory({ store }).list(bob.id)
  const sameDay = list.events.filter((event) => event.date === '2026-12-11')
  check('同一天连续新增的 3 条事件最新在前（createdAt 相同也不倒序）', eq(sameDay.map((event) => event.id), [third.id, second.id, first.id]), `order=${sameDay.map((event) => event.title).join(' → ')}; createdAt=${sameDay.map((event) => event.createdAt).join(',')}`)
  const topOfDay = sameDay[0]
  check('同日多条时 list 的 date 仍严格倒序', list.events.every((event, index) => index === 0 || String(list.events[index - 1].date) >= String(event.date)) && topOfDay?.id === third.id)
}

/* ------------------------------------------------------------------ */
/* updateEvent                                                         */
/* ------------------------------------------------------------------ */

async function testUpdateEvent(memory, store, alice, events) {
  console.log('updateEvent: 重算抽取/标题、日期、空内容、不存在/已删除、搜索索引更新')
  const e1 = events.e1
  const beforeUpdate = await memory.search(alice.id, { query: '头痛' })
  check('（前置）update 前同实例搜索命中旧文本', beforeUpdate.total === 1 && beforeUpdate.events[0]?.id === e1.id)

  const updated = await memory.updateEvent(alice.id, e1.id, { text: '体检报告：血压 145/95，体温 38.2' })
  check('updateEvent 返回同一事件且文本更新', updated.id === e1.id && updated.text === '体检报告：血压 145/95，体温 38.2' && updated.personId === alice.id)
  check('改 text 后 title 按新文本重算', updated.title === '体检报告：血压 145/95，体温 38.2', `title=${updated.title}`)
  check('改 text 后 entities 重算（旧症状消失）', updated.entities.length === 2 && updated.entities.some((item) => item.type === 'test' && item.name === '体检') && updated.entities.some((item) => item.type === 'test' && item.name === '报告') && !updated.entities.some((item) => item.type === 'symptom'), JSON.stringify(updated.entities))
  check('改 text 且未显式传 category 时按新文本自动重算分类（symptom → test）', updated.category === 'test', `category=${updated.category}`)
  const measured = Object.fromEntries(updated.measurements.map((item) => [item.metric, item]))
  check('改 text 后 measurements 重算（血压 145/95 + 体温 38.2）', updated.measurements.length === 3 && measured.sbp?.value === 145 && measured.dbp?.value === 95 && measured.temperature_c?.value === 38.2 && measured.temperature_c?.unit === '℃', JSON.stringify(updated.measurements))
  check('改 text 后 tags 重算（旧标签消失）', eq(updated.tags, ['收缩压', '舒张压', '体温']), `tags=${updated.tags.join(',')}`)
  check('update 保留 id/createdAt/version 并刷新 updatedAt', updated.id === e1.id && updated.createdAt === e1.createdAt && updated.version === 1 && isTimestamp(updated.updatedAt) && updated.updatedAt >= e1.updatedAt)

  const retitled = await memory.updateEvent(alice.id, e1.id, { title: '复查血压记录', category: 'test' })
  check('updateEvent 更新 title/category 且不改动文本与抽取', retitled.title === '复查血压记录' && retitled.category === 'test' && retitled.text === updated.text && eq(retitled.tags, ['收缩压', '舒张压', '体温']) && retitled.entities.length === 2)

  const redated = await memory.updateEvent(alice.id, e1.id, { date: '2026-12-21' })
  check('updateEvent 更新 date 并同步 occurredAt', redated.date === '2026-12-21' && redated.occurredAt === '2026-12-21T12:00:00' && redated.title === '复查血压记录')
  const listAfterDate = await memory.list(alice.id)
  check('改日期后 list 最新在前（e1 置顶）', listAfterDate.events[0]?.id === e1.id && listAfterDate.events[0]?.date === '2026-12-21')

  const ignored = await memory.updateEvent(alice.id, e1.id, { date: '2026-13-40', category: 'not-a-category', title: '   ' })
  check('updateEvent 忽略非法 date/category/空 title', ignored.date === '2026-12-21' && ignored.category === 'test' && ignored.title === '复查血压记录')

  const oldHit = await memory.search(alice.id, { query: '头痛' })
  const oldSymptom = await memory.search(alice.id, { query: '恶心' })
  check('update 后旧关键词不再命中（同实例索引已失效）', oldHit.total === 0 && oldSymptom.total === 0, `头痛=${oldHit.total}, 恶心=${oldSymptom.total}`)
  const newHit = await memory.search(alice.id, { query: '38.2' })
  check('update 后新关键词命中（同实例，带 score/relevance）', newHit.total === 1 && newHit.events[0]?.id === e1.id && typeof newHit.events[0]?.score === 'number' && typeof newHit.events[0]?.relevance === 'number', `total=${newHit.total}`)

  const fresh = new HealthMemory({ store })
  const freshOld = await fresh.search(alice.id, { query: '头痛' })
  const freshNew = await fresh.search(alice.id, { query: '38.2' })
  const freshDoc = await fresh.search(alice.id, { query: '医生' })
  check('update 后新实例搜索与 journal 一致', freshOld.total === 0 && freshNew.total === 1 && freshNew.events[0]?.id === e1.id && freshDoc.total === 1 && freshDoc.events[0]?.id === events.e3.id, `头痛=${freshOld.total}, 38.2=${freshNew.total}, 医生=${freshDoc.total}`)
  const dateHit = await new HealthMemory({ store }).search(alice.id, { query: '38.2', from: '2026-12-21' })
  const dateMiss = await new HealthMemory({ store }).search(alice.id, { query: '38.2', to: '2026-12-20' })
  check('改日期后按日期过滤搜索正确', dateHit.total === 1 && dateHit.events[0]?.id === e1.id && dateMiss.total === 0, `from=12-21 → ${dateHit.total}, to=12-20 → ${dateMiss.total}`)

  console.log('updateEvent: 空内容 / 不存在 / 已删除')
  const emptyTarget = await memory.addEvent(alice.id, { text: '用于测试空内容拒绝的记录', date: '2026-12-14' })
  const journalBefore = (await readFile(memory.eventsPath(alice.id), 'utf8')).trim().split('\n').length
  check('空内容 update 被拒（400）', await rejects(() => memory.updateEvent(alice.id, emptyTarget.id, { text: '   \n\t ' }), 400, '不能为空'))
  const currentTarget = (await memory.list(alice.id)).events.find((event) => event.id === emptyTarget.id)
  const journalAfter = (await readFile(memory.eventsPath(alice.id), 'utf8')).trim().split('\n').length
  check('空内容被拒后事件内容/updatedAt/journal 均未变', currentTarget?.text === emptyTarget.text && currentTarget?.title === emptyTarget.title && currentTarget?.updatedAt === emptyTarget.updatedAt && journalAfter === journalBefore, `text=${currentTarget?.text}, lines ${journalBefore}->${journalAfter}`)

  check('updateEvent 不存在的事件 → 404', await rejects(() => memory.updateEvent(alice.id, 'm_000000000000', { text: '不存在' }), 404, '不存在或已删除'))
  const deletedTarget = await memory.addEvent(alice.id, { text: '删除后不可更新', date: '2026-12-13' })
  await memory.deleteEvent(alice.id, deletedTarget.id)
  check('updateEvent 已删除事件 → 404', await rejects(() => memory.updateEvent(alice.id, deletedTarget.id, { text: '尝试复活' }), 404, '不存在或已删除'))
  const afterAttempt = await memory.list(alice.id)
  check('删除后 update 不会复活事件', !afterAttempt.events.some((event) => event.id === deletedTarget.id) && (await new HealthMemory({ store }).search(alice.id, { query: '不可更新' })).total === 0)

  await memory.deleteEvent(alice.id, emptyTarget.id)
  const afterCleanup = await memory.list(alice.id)
  check('清理后 A 活动事件回到 6 条且顺序正确', afterCleanup.total === 6 && eq(afterCleanup.events.map((event) => event.id), [e1.id, events.e2.id, events.e3.id, events.e4.id, events.e5.id, events.e6.id]), `total=${afterCleanup.total}, ids=${afterCleanup.events.map((event) => event.id).join(',')}`)
}

/* ------------------------------------------------------------------ */
/* deleteEvent                                                         */
/* ------------------------------------------------------------------ */

async function testDeleteEvent(memory, store, alice, events) {
  console.log('deleteEvent: 软删除 / 墓碑 / 搜索 / 重启后不可见')
  const target = await memory.addEvent(alice.id, { text: '待删除记录：牙痛，吃了布洛芬', date: '2026-12-12' })
  const listBefore = await memory.list(alice.id)
  const searchBefore = await memory.search(alice.id, { query: '牙痛' })
  check('（前置）新增可检索事件后 list=7、牙痛命中 1 条', listBefore.total === 7 && searchBefore.total === 1 && searchBefore.events[0]?.id === target.id, `list=${listBefore.total}, search=${searchBefore.total}`)

  const deleted = await memory.deleteEvent(alice.id, target.id)
  check('deleteEvent 返回 {id, deleted:true}', deleted?.id === target.id && deleted?.deleted === true)
  const listAfter = await memory.list(alice.id)
  check('删除后 list 不再返回且 total=6', listAfter.total === 6 && !listAfter.events.some((event) => event.id === target.id))
  const searchAfter = await memory.search(alice.id, { query: '牙痛' })
  const searchTitle = await memory.search(alice.id, { query: '待删除' })
  check('删除后 search 不再返回被删事件（牙痛/待删除 → 0）', searchAfter.total === 0 && searchAfter.events.length === 0 && searchTitle.total === 0, `牙痛=${searchAfter.total}, 待删除=${searchTitle.total}`)
  const ibuprofen = await memory.search(alice.id, { query: '布洛芬' })
  check('删除一条布洛芬记录后仍命中另一条相关记录（e2）', ibuprofen.total === 1 && ibuprofen.events[0]?.id === events.e2.id, `total=${ibuprofen.total}`)

  check('重复删除同一事件 → 404', await rejects(() => memory.deleteEvent(alice.id, target.id), 404, '不存在或已删除'))
  check('删除不存在的事件 → 404', await rejects(() => memory.deleteEvent(alice.id, 'm_000000000000'), 404, '不存在或已删除'))

  const raw = await readFile(memory.eventsPath(alice.id), 'utf8')
  const lines = raw.trim().split('\n').map((line) => JSON.parse(line))
  const revisions = lines.filter((record) => record.id === target.id)
  const original = revisions[0]
  const tombstone = revisions.at(-1)
  check('journal 保留历史：同一 id 至少 2 条修订（active → deleted）', revisions.length >= 2 && original?.status === 'active' && original?.text === '待删除记录：牙痛，吃了布洛芬', `revisions=${revisions.length}`)
  check('journal 末条为 deleted 墓碑并带 deletedAt，保留原文/标题/日期', tombstone?.status === 'deleted' && isTimestamp(tombstone?.deletedAt) && tombstone?.text === original?.text && tombstone?.title === original?.title && tombstone?.date === '2026-12-12')
  check('events.jsonl 未物理删除（历史行与 tombstone 仍在）', raw.includes('待删除记录：牙痛，吃了布洛芬') && raw.includes('"status":"deleted"'))
  check('events 文件路径位于 <person>/memory/events.jsonl', memory.eventsPath(alice.id) === join(memory.memoryDir(alice.id), EVENTS_FILE) && memory.memoryDir(alice.id) === join(store.dataDir, alice.id, MEMORY_DIR))

  const restarted = new HealthMemory({ store })
  const reList = await restarted.list(alice.id)
  const reSearch = await restarted.search(alice.id, { query: '牙痛' })
  const reIbuprofen = await restarted.search(alice.id, { query: '布洛芬' })
  check('重启后（新 HealthMemory 实例）删除的事件仍不可见', reList.total === 6 && !reList.events.some((event) => event.id === target.id) && reSearch.total === 0)
  check('重启后相关搜索与排序仍正确', reIbuprofen.total === 1 && reIbuprofen.events[0]?.id === events.e2.id && eq(reList.events.map((event) => event.id), listAfter.events.map((event) => event.id)))
  check('重启后再次删除仍返回 404', await rejects(() => restarted.deleteEvent(alice.id, target.id), 404, '不存在或已删除'))
}

/* ------------------------------------------------------------------ */
/* persistence                                                         */
/* ------------------------------------------------------------------ */

async function testPersistence(memory, store, alice, events) {
  console.log('持久化: 新实例加载事件 / 重建索引 / 排序一致')
  const before = await memory.list(alice.id)
  const fresh = new HealthMemory({ store })
  const after = await fresh.list(alice.id)
  check('新 HealthMemory 实例加载之前事件（total/ids/顺序一致）', after.total === before.total && after.events.length === 6 && eq(after.events.map((event) => event.id), before.events.map((event) => event.id)))
  const firstEvent = after.events[0]
  check('加载后字段完整（title/text/category/date/tags/measurements/createdAt）', firstEvent?.id === events.e1.id
    && firstEvent?.title === '复查血压记录'
    && firstEvent?.text === '体检报告：血压 145/95，体温 38.2'
    && firstEvent?.category === 'test'
    && firstEvent?.date === '2026-12-21'
    && eq(firstEvent?.tags, ['收缩压', '舒张压', '体温'])
    && firstEvent?.measurements.length === 3
    && isTimestamp(firstEvent?.createdAt)
    && Array.isArray(firstEvent?.sources) && firstEvent.sources.length === 0, JSON.stringify({ title: firstEvent?.title, tags: firstEvent?.tags }))

  const oldOrder = await memory.search(alice.id, { query: '手环' })
  const rebuiltOrder = await new HealthMemory({ store }).search(alice.id, { query: '手环' })
  check('重启后索引重建：「手环」命中 e4/e5 且带 score/relevance', rebuiltOrder.total === 2 && rebuiltOrder.events.length === 2 && rebuiltOrder.events.every((event) => [events.e4.id, events.e5.id].includes(event.id)) && rebuiltOrder.events.every((event) => typeof event.score === 'number' && typeof event.relevance === 'number' && event.score > 0), `total=${rebuiltOrder.total}, ids=${rebuiltOrder.events.map((event) => event.id).join(',')}`)
  check('重启前后同一查询的排序与得分一致', eq(rebuiltOrder.events.map((event) => event.id), oldOrder.events.map((event) => event.id)) && eq(rebuiltOrder.events.map((event) => event.score), oldOrder.events.map((event) => event.score)))
  check('新实例按日期倒序与旧实例一致', eq(after.events.map((event) => event.date), ['2026-12-21', '2026-12-19', '2026-12-18', '2026-12-17', '2026-12-16', '2026-12-15']))
}

/* ------------------------------------------------------------------ */
/* export                                                              */
/* ------------------------------------------------------------------ */

async function testExport(memory, store, alice, events) {
  console.log('export: Markdown / JSON 数量一致、含成员/日期/标题/正文/标签、不含已删除')
  const exporter = new HealthMemory({ store })
  const exported = await exporter.export(alice.id)
  const listed = await exporter.list(alice.id)
  check('export 返回 personId/exportedAt/events/markdown', exported.personId === alice.id && isTimestamp(exported.exportedAt) && Array.isArray(exported.events) && typeof exported.markdown === 'string')
  check('export events 数量与 list 一致且顺序一致', exported.events.length === 6 && listed.total === 6 && eq(exported.events.map((event) => event.id), listed.events.map((event) => event.id)))
  check('export events 全部属于当前成员且为 active', exported.events.every((event) => event.personId === alice.id && event.status === 'active'))

  const md = exported.markdown
  check('Markdown 含成员名与导出头', md.startsWith('# 健康记忆导出') && md.includes('成员：测试成员甲') && md.includes('导出时间：'))
  const expected = {
    e1: { date: '2026-12-21', category: 'test', title: '复查血压记录', text: '体检报告：血压 145/95，体温 38.2', tags: '标签：收缩压、舒张压、体温' },
    e2: { date: '2026-12-19', category: 'medication', title: '昨晚吃了布洛芬', text: '昨晚吃了布洛芬', tags: '标签：布洛芬' },
    e3: { date: '2026-12-18', category: 'clinician', title: '医生说要复查血常规', text: '医生说要复查血常规', tags: '' },
    e4: { date: '2026-12-17', category: 'wearable', title: '手环睡眠 6 小时', text: '手环睡眠 6 小时', tags: '标签：睡眠时长' },
    e5: { date: '2026-12-16', category: 'wearable', title: '手环显示 HRV 45，SpO2 97%', text: '手环显示 HRV 45，SpO2 97%', tags: '标签：血氧饱和度' },
    e6: { date: '2026-12-15', category: 'test', title: '体检报告：血压 145/95，体重 78.5kg', text: '体检报告：血压 145/95，体重 78.5kg', tags: '标签：收缩压、舒张压、体重' },
  }
  for (const key of Object.keys(expected)) {
    const spec = expected[key]
    const heading = `## ${spec.date} · ${CATEGORY_LABELS[spec.category]} · ${spec.title}`
    const eventOk = exported.events.some((event) => event.id === events[key].id && event.text === spec.text && event.title === spec.title && event.category === spec.category && event.date === spec.date)
    check(`Markdown 含 ${key} 的日期/分类/标题/正文${spec.tags ? '/标签' : ''}`, eventOk && md.includes(heading) && md.includes(spec.text) && (spec.tags === '' || md.includes(spec.tags)), `heading=${heading}`)
  }
  const positions = exported.events.map((event) => md.indexOf(`## ${event.date} · ${CATEGORY_LABELS[event.category]} · ${event.title}`))
  check('Markdown 按最新在前输出（标题顺序递增）', positions.every((value, index) => value >= 0 && (index === 0 || value > positions[index - 1])), `positions=${positions.join(',')}`)

  check('export 不含任何已删除事件（待删除/牙痛/空内容测试/删除后不可更新）', !md.includes('待删除记录') && !md.includes('牙痛') && !md.includes('用于测试空内容拒绝的记录') && !md.includes('删除后不可更新') && !exported.events.some((event) => ['待删除记录：牙痛，吃了布洛芬', '用于测试空内容拒绝的记录', '删除后不可更新'].some((text) => event.text.includes(text))), '导出中出现了已删除内容')
  check('JSON 导出（可序列化且字段保留）', (() => { try { const parsed = JSON.parse(JSON.stringify(exported)); return parsed.events.length === 6 && parsed.events[0].text === expected.e1.text && Array.isArray(parsed.events[0].tags) } catch { return false } })())
  check('export 不存在的成员 → 404', await rejects(() => exporter.export('p_0000000000'), 404, '成员不存在'))
}

/* ------------------------------------------------------------------ */
/* stats (members 甲 / 乙)                                             */
/* ------------------------------------------------------------------ */

async function testStats(memory, store, alice, bob, events) {
  console.log('stats: total / byCategory / lastEventDate / blobCount')
  const stats = await new HealthMemory({ store }).stats(alice.id)
  const listA = await new HealthMemory({ store }).list(alice.id)
  check('A stats.total=6 且与 list.total 一致', stats.total === 6 && stats.total === listA.total, `total=${stats.total}, list=${listA.total}`)
  check('A stats.byCategory 正确（test2/medication1/clinician1/wearable2）', eq(sortedObject(stats.byCategory), sortedObject({ test: 2, medication: 1, clinician: 1, wearable: 2 })), JSON.stringify(stats.byCategory))
  check('A stats.lastEventDate=2026-12-21（最新事件日期）', stats.lastEventDate === '2026-12-21' && listA.events[0]?.id === events.e1.id && listA.events[0]?.date === '2026-12-21')
  check('A stats.lastEventAt 为最新事件 createdAt 且为时间戳', isTimestamp(stats.lastEventAt) && stats.lastEventAt === listA.events[0]?.createdAt, `lastEventAt=${stats.lastEventAt}`)
  const aBlobFiles = await readdir(memory.blobsDir(alice.id))
  check('A stats.blobCount 与 blobs 文件数一致（1）', stats.blobCount === 1 && stats.blobCount === aBlobFiles.length, `blobCount=${stats.blobCount}, files=${aBlobFiles.length}`)

  const statsB = await new HealthMemory({ store }).stats(bob.id)
  const listB = await new HealthMemory({ store }).list(bob.id)
  const expectedByCategory = {}
  for (const event of listB.events) expectedByCategory[event.category] = (expectedByCategory[event.category] || 0) + 1
  check('B stats.total 与 B list.total 一致且独立于 A', statsB.total === listB.total && statsB.total === listB.events.length && statsB.total > 6 && statsB.total !== stats.total, `B total=${statsB.total}, A total=${stats.total}`)
  check('B stats.byCategory 与 B 事件分类统计一致', eq(sortedObject(statsB.byCategory), sortedObject(expectedByCategory)), JSON.stringify(statsB.byCategory))
  check('B stats.lastEventDate/lastEventAt 对应 B 最新事件', statsB.lastEventDate === listB.events[0]?.date && isTimestamp(statsB.lastEventAt) && statsB.lastEventAt === listB.events[0]?.createdAt, `lastEventDate=${statsB.lastEventDate}`)
  const bBlobFiles = await readdir(memory.blobsDir(bob.id))
  check('B stats.blobCount 与 B blobs 文件数一致', statsB.blobCount === bBlobFiles.length, `blobCount=${statsB.blobCount}, files=${bBlobFiles.length}`)
}

/* ------------------------------------------------------------------ */
/* importObservations                                                  */
/* ------------------------------------------------------------------ */

async function testImportObservations(memory, store, carol) {
  console.log('importObservations: 外部/手环观测按日聚合为 wearable 事件')
  const observations = [
    { date: '2026-12-20', metric: 'steps', label: '步数', value: 8000, unit: '步' },
    { date: '2026-12-20', metric: 'sleep_hours', label: '睡眠时长', value: 7.5, unit: '小时' },
    { date: '2026-12-20', metric: 'resting_hr', label: '静息心率', value: 62, unit: '次/分' },
    { date: '2026-12-21', metric: 'steps', label: '步数', value: 9500, unit: '步' },
  ]
  const imported = await memory.importObservations(carol.id, { source: { adapter: 'test-wearable', fileName: 'band-export.json' }, observations })
  const byDate = new Map(imported.created.map((event) => [event.date, event]))
  const day20 = byDate.get('2026-12-20')
  const day21 = byDate.get('2026-12-21')
  check('返回 {created, count}：2 个日期聚合为 2 条事件', imported.count === 2 && imported.created.length === 2 && byDate.size === 2, `count=${imported.count}`)
  check('按日期聚合：12-20 含 3 个测量值、12-21 含 1 个', day20?.measurements.length === 3 && day21?.measurements.length === 1)
  check('12-20 measurements 与观测一致', eq(day20?.measurements, [
    { metric: 'steps', label: '步数', value: 8000, unit: '步' },
    { metric: 'sleep_hours', label: '睡眠时长', value: 7.5, unit: '小时' },
    { metric: 'resting_hr', label: '静息心率', value: 62, unit: '次/分' },
  ]))
  check('12-21 measurements 与观测一致', eq(day21?.measurements, [{ metric: 'steps', label: '步数', value: 9500, unit: '步' }]))
  check('生成事件为 wearable（category/kind），不做本地实体抽取', [day20, day21].every((event) => event?.category === 'wearable' && event?.kind === 'wearable' && event?.entities.length === 0 && event?.personId === carol.id && event?.status === 'active' && event?.version === 1))
  check('文本含适配器名与观测内容', day20?.text === '外部健康数据导入（test-wearable）：步数 8000 步、睡眠时长 7.5 小时、静息心率 62 次/分。' && day21?.text === '外部健康数据导入（test-wearable）：步数 9500 步。', `text=${day20?.text}`)
  check('标题含适配器名与日期', day20?.title === 'test-wearable 导入 · 2026-12-20' && day21?.title === 'test-wearable 导入 · 2026-12-21', `title=${day20?.title}`)
  check('tags 为测量项标签', eq(day20?.tags, ['步数', '睡眠时长', '静息心率']) && eq(day21?.tags, ['步数']))
  check('date / occurredAt / importedFrom / sources / createdAt 正确', day20?.date === '2026-12-20' && day20?.occurredAt === '2026-12-20T23:59:00' && day21?.occurredAt === '2026-12-21T23:59:00'
    && day20?.importedFrom?.adapter === 'test-wearable' && isTimestamp(day20?.importedFrom?.importedAt)
    && day20?.sources.length === 1 && day20.sources[0]?.kind === 'wearable' && day20.sources[0]?.fileName === 'band-export.json' && day20.sources[0]?.adapter === 'test-wearable'
    && isTimestamp(day20?.createdAt) && day20?.updatedAt === day20.createdAt)

  const list = await memory.list(carol.id)
  check('导入后 list 两条、按日期最新在前', list.total === 2 && eq(list.events.map((event) => event.date), ['2026-12-21', '2026-12-20']) && list.events.every((event) => event.personId === carol.id))
  const bySteps = await new HealthMemory({ store }).search(carol.id, { query: '步数' })
  check('导入事件可搜索：「步数」命中 2 条且有 score/relevance', bySteps.total === 2 && bySteps.events.length === 2 && bySteps.events.every((event) => typeof event.score === 'number' && typeof event.relevance === 'number' && event.score > 0), `total=${bySteps.total}`)
  const byAdapter = await new HealthMemory({ store }).search(carol.id, { query: 'test-wearable' })
  check('导入事件可按适配器名搜索', byAdapter.total === 2 && byAdapter.events.every((event) => event.text.includes('test-wearable')), `total=${byAdapter.total}`)
  const byHr = await new HealthMemory({ store }).search(carol.id, { query: '静息心率' })
  check('导入事件可按指标标签搜索（静息心率 → 12-20）', byHr.total === 1 && byHr.events[0]?.date === '2026-12-20', `total=${byHr.total}`)
  const wearableOnly = await new HealthMemory({ store }).search(carol.id, { category: 'wearable' })
  check('导入事件可按 category=wearable 过滤', wearableOnly.total === 2, `total=${wearableOnly.total}`)

  const statsC = await new HealthMemory({ store }).stats(carol.id)
  check('C stats：total=2 / byCategory={wearable:2} / lastEventDate=2026-12-21 / blobCount=0', statsC.total === 2 && eq(sortedObject(statsC.byCategory), { wearable: 2 }) && statsC.lastEventDate === '2026-12-21' && statsC.lastEventAt === day21.createdAt && statsC.blobCount === 0, JSON.stringify(statsC))

  console.log('importObservations: 空/非法输入报错，非法导入不落库')
  const beforeInvalidTotal = (await memory.list(carol.id)).total
  check('observations=[] 报错 400', await rejects(() => memory.importObservations(carol.id, { source: { adapter: 'test-wearable' }, observations: [] }), 400, '没有收到可导入'))
  check('缺少 observations 报错 400', await rejects(() => memory.importObservations(carol.id, { source: { adapter: 'test-wearable' } }), 400, '没有收到可导入'))
  check('observations 非数组报错 400', await rejects(() => memory.importObservations(carol.id, { source: { adapter: 'x' }, observations: 'oops' }), 400, '没有收到可导入'))
  check('全部观测缺 metric 或 value 非数字报错 400', await rejects(() => memory.importObservations(carol.id, { source: { adapter: 'x' }, observations: [{ date: '2026-12-20', label: '空' }, { date: '2026-12-20', metric: 'steps', value: 'abc' }] }), 400, '格式不正确'))
  check('非法导入不新增事件', (await memory.list(carol.id)).total === beforeInvalidTotal, `before=${beforeInvalidTotal}, after=${(await memory.list(carol.id)).total}`)

  let blankOutcome = null
  try {
    blankOutcome = await memory.importObservations(carol.id, {
      source: { adapter: 'blank-wearable' },
      observations: [
        { date: '2026-12-22', metric: 'steps', label: '步数', value: '' },
        { date: '2026-12-22', metric: 'heart_rate', label: '心率', value: null },
      ],
    })
  } catch (error) {
    blankOutcome = { error }
  }
  const blankOk = blankOutcome.error?.statusCode === 400 || (blankOutcome.created?.length > 0 && blankOutcome.created.every((event) => event.measurements.every((item) => item.value !== 0 && item.value !== null)))
  todo('importBlankZero', '空字符串/null 观测值不会被强转为 0 导入（应跳过或 400）', blankOk, blankOutcome.error ? `status=${blankOutcome.error.statusCode}` : `created=${blankOutcome.count}, measurements=${JSON.stringify(blankOutcome.created?.[0]?.measurements)}`)
}

/* ------------------------------------------------------------------ */
/* multi-member isolation + deletePerson                               */
/* ------------------------------------------------------------------ */

async function testMultiMember(memory, store, alice, bob, bobEvents, events, blobs) {
  console.log('多成员隔离: list / search / export / stats；删除成员后的读取行为')
  const listA = await new HealthMemory({ store }).list(alice.id)
  const listB = await new HealthMemory({ store }).list(bob.id)
  const idsA = new Set(listA.events.map((event) => event.id))
  const idsB = new Set(listB.events.map((event) => event.id))
  check('A/B 事件集合互不相交且各自归属正确成员', listA.events.every((event) => event.personId === alice.id && !idsB.has(event.id)) && listB.events.every((event) => event.personId === bob.id && !idsA.has(event.id)) && [...idsA].every((id) => !idsB.has(id)))
  check('A/B list.total 各自独立（A=6、B>6）', listA.total === 6 && listB.total === listB.events.length && listB.total > 6, `A=${listA.total}, B=${listB.total}`)

  const aIbuprofen = await new HealthMemory({ store }).search(alice.id, { query: '布洛芬' })
  const bIbuprofen = await new HealthMemory({ store }).search(bob.id, { query: '布洛芬' })
  check('同一关键词「布洛芬」：A 只命中 e2，B 只命中 alias 事件', aIbuprofen.total === 1 && aIbuprofen.events[0]?.id === events.e2.id && bIbuprofen.total === 1 && bIbuprofen.events[0]?.id === bobEvents.alias.id, `A=${aIbuprofen.total}[${aIbuprofen.events.map((event) => event.title).join('|')}], B=${bIbuprofen.total}[${bIbuprofen.events.map((event) => event.title).join('|')}]`)
  const aDoctor = await new HealthMemory({ store }).search(alice.id, { query: '医生' })
  const bDoctor = await new HealthMemory({ store }).search(bob.id, { query: '医生' })
  check('A 有「医生」记录而 B 搜索「医生」为 0', aDoctor.total === 1 && aDoctor.events[0]?.id === events.e3.id && bDoctor.total === 0, `A=${aDoctor.total}[${aDoctor.events.map((event) => event.title).join('|')}], B=${bDoctor.total}[${bDoctor.events.map((event) => `${event.id}:${event.title}`).join('|')}]`)
  const bOnly = await new HealthMemory({ store }).search(bob.id, { query: 'zebra' })
  const aOnly = await new HealthMemory({ store }).search(alice.id, { query: 'zebra' })
  check('B 独有英文词「zebra」：B 命中 longTitle，A 为 0', bOnly.total === 1 && bOnly.events[0]?.id === bobEvents.longTitle.id && aOnly.total === 0, `A=${aOnly.total}[${aOnly.events.map((event) => `${event.id}:${event.title}`).join('|')}], B=${bOnly.total}[${bOnly.events.map((event) => event.title).join('|')}]`)
  const aHeadache = await new HealthMemory({ store }).search(alice.id, { query: '头痛' })
  const bHeadache = await new HealthMemory({ store }).search(bob.id, { query: '头痛' })
  check('e1 更新后 A 搜索「头痛」为 0；B 仍有原文所以仅命中 B 的 first', aHeadache.total === 0 && bHeadache.total === 1 && bHeadache.events[0]?.id === bobEvents.first.id, `A=${aHeadache.total}, B=${bHeadache.total}`)
  const a38 = await new HealthMemory({ store }).search(alice.id, { query: '38.2' })
  const b38 = await new HealthMemory({ store }).search(bob.id, { query: '38.2' })
  check('A 独有测量值「38.2」：A 命中 e1，B 为 0', a38.total === 1 && a38.events[0]?.id === events.e1.id && b38.total === 0, `A=${a38.total}, B=${b38.total}`)

  const expA = await new HealthMemory({ store }).export(alice.id)
  const expB = await new HealthMemory({ store }).export(bob.id)
  check('A 导出仅含 A（成员名/标题/正文不含 B）', expA.events.length === 6 && expA.events.every((event) => event.personId === alice.id) && expA.markdown.includes('成员：测试成员甲') && !expA.markdown.includes('测试成员乙') && !expA.markdown.includes(bobEvents.first.title) && !expA.markdown.includes('zebra'))
  check('B 导出仅含 B（成员名/标题/正文不含 A）', expB.events.length === listB.total && expB.events.every((event) => event.personId === bob.id) && expB.markdown.includes('成员：测试成员乙') && !expB.markdown.includes('测试成员甲') && !expB.markdown.includes('复查血压记录') && expB.markdown.includes(bobEvents.first.title))

  check('跨成员附件：B 的 validateSources 仍拒绝 A 的 blob', await rejects(() => memory.validateSources(bob.id, [{ blobId: blobs.aliceBlob.blobId }]), 400, '不存在'))

  console.log('多成员隔离: store.deletePerson 后 memory 的读取行为')
  check('（前置）B 目录和 blob 存在', existsSync(join(store.dataDir, bob.id)) && (await readdir(memory.blobsDir(bob.id))).length > 0)
  await store.deletePerson(bob.id)
  check('store.deletePerson 删除 B 目录（含 memory）', !existsSync(join(store.dataDir, bob.id)) && (await store.getPerson(bob.id)) === undefined)
  check('删除 B 后：list → 404 成员不存在', await rejects(() => memory.list(bob.id), 404, '成员不存在'))
  check('删除 B 后：search → 404 成员不存在', await rejects(() => memory.search(bob.id, { query: '布洛芬' }), 404, '成员不存在'))
  check('删除 B 后：export → 404 成员不存在', await rejects(() => memory.export(bob.id), 404, '成员不存在'))
  check('删除 B 后：addEvent/updateEvent/deleteEvent → 404 成员不存在', await rejects(() => memory.addEvent(bob.id, { text: '幽灵记录' }), 404, '成员不存在') && await rejects(() => memory.updateEvent(bob.id, 'm_000000000000', { text: 'x' }), 404, '成员不存在') && await rejects(() => memory.deleteEvent(bob.id, 'm_000000000000'), 404, '成员不存在'))
  check('删除 B 后：importObservations/saveBlob/readBlob → 404 成员不存在', await rejects(() => memory.importObservations(bob.id, { source: { adapter: 'x' }, observations: [{ date: '2026-12-20', metric: 'steps', value: 1 }] }), 404, '成员不存在') && await rejects(() => memory.saveBlob(bob.id, Buffer.from('x'), 'x.txt', 'text/plain'), 404, '成员不存在') && await rejects(() => memory.readBlob(bob.id, blobs.txtBlob.blobId), 404, '成员不存在'))

  let staleStats = null
  let staleError = null
  try {
    staleStats = await memory.stats(bob.id)
  } catch (error) {
    staleError = error
  }
  const staleOk = staleError ? staleError.statusCode === 404 : staleStats?.total === 0
  todo('statsAfterDelete', '删除成员后旧实例 stats 不返回过期数据（应 404 或 total=0）', staleOk, staleError ? `error status=${staleError.statusCode}` : `实际 total=${staleStats?.total}（删除前已缓存 ${listB.total} 条，且未抛 404）`)
  let freshStats = null
  let freshError = null
  try {
    freshStats = await new HealthMemory({ store }).stats(bob.id)
  } catch (error) {
    freshError = error
  }
  const freshOk = freshError ? freshError.statusCode === 404 : freshStats?.total === 0
  check('删除成员后新实例 stats 为 404 或空统计（不崩溃）', freshOk, freshError ? `error status=${freshError.statusCode}` : `total=${freshStats?.total}`)

  const afterListA = await memory.list(alice.id)
  const afterSearchA = await memory.search(alice.id, { query: '布洛芬' })
  const afterStatsA = await memory.stats(alice.id)
  check('删除 B 不影响 A：list=6 / search「布洛芬」→ e2 / stats=6 且最新日期 2026-12-21', afterListA.total === 6 && afterSearchA.total === 1 && afterSearchA.events[0]?.id === events.e2.id && afterStatsA.total === 6 && afterStatsA.lastEventDate === '2026-12-21', `list=${afterListA.total}, search=${afterSearchA.total}, stats=${afterStatsA.total}`)
  check('删除 B 后 A 仍可新增事件（新实例可读）', await (async () => {
    const added = await memory.addEvent(alice.id, { text: '删除 B 后 A 新增的记录', date: '2026-12-22' })
    const freshList = await new HealthMemory({ store }).list(alice.id)
    const ok = added.personId === alice.id && freshList.total === 7 && freshList.events[0]?.id === added.id
    await memory.deleteEvent(alice.id, added.id)
    return ok
  })())
}

/* ------------------------------------------------------------------ */
/* robustness                                                          */
/* ------------------------------------------------------------------ */

async function testRobustness(memory, store, alice, events) {
  console.log('健壮性: journal 损坏行容错；新实例不受旧实例返回值污染')
  const before = await memory.list(alice.id)
  await appendFile(memory.eventsPath(alice.id), '{"id":"broken-line", not-json\n\n', 'utf8')
  const recovered = new HealthMemory({ store })
  const recoveredList = await recovered.list(alice.id)
  const recoveredSearch = await recovered.search(alice.id, { query: '布洛芬' })
  const recoveredStats = await recovered.stats(alice.id)
  check('journal 尾部损坏行被忽略，有效事件仍全部加载', recoveredList.total === before.total && eq(recoveredList.events.map((event) => event.id), before.events.map((event) => event.id)), `before=${before.total}, after=${recoveredList.total}`)
  check('损坏行不影响索引重建与统计', recoveredSearch.total === 1 && recoveredSearch.events[0]?.id === events.e2.id && typeof recoveredSearch.events[0]?.score === 'number' && recoveredStats.total === 6 && recoveredStats.lastEventDate === '2026-12-21', `search=${recoveredSearch.total}, stats=${recoveredStats.total}`)

  const polluted = await new HealthMemory({ store }).list(alice.id)
  polluted.events[0].title = '被外部篡改的标题'
  polluted.events[0].tags.push('污染标签')
  const clean = (await new HealthMemory({ store }).list(alice.id)).events[0]
  check('修改一个实例返回的事件对象不污染新实例（journal 为事实源）', clean.title === '复查血压记录' && clean.tags.length === 3 && !clean.tags.includes('污染标签'), `title=${clean.title}, tags=${clean.tags.join(',')}`)
}

/* ------------------------------------------------------------------ */
/* main                                                                */
/* ------------------------------------------------------------------ */

let root
try {
  if (!eq([...CATEGORIES].sort(), Object.keys(CATEGORY_LABELS).sort())) throw new Error('CATEGORIES / CATEGORY_LABELS mismatch')
  root = await mkdtemp(join(tmpdir(), 'dsh-health-memory-test-'))
  const store = new HealthStore(root)
  await store.init()
  const alice = await store.createPerson({ name: '测试成员甲', sex: 'male', birthDate: '1985-06-01', heightCm: 175 })
  const bob = await store.createPerson({ name: '测试成员乙', sex: 'female', birthDate: '1990-03-15' })
  const carol = await store.createPerson({ name: '测试成员丙', sex: 'unknown' })
  const memory = new HealthMemory({ store })

  testExtractLocal()
  const blobs = await testBlob(memory, store, alice, bob)
  const events = await testAddMainEvents(memory, alice)
  const bobEvents = await testAddEventEdges(memory, bob, blobs)
  await testListAndSearch(memory, store, alice, bob, events, bobEvents)
  await testSearchIndexCache(store, alice, events)
  await testSameDayOrdering(memory, store, bob)
  await testUpdateEvent(memory, store, alice, events)
  await testDeleteEvent(memory, store, alice, events)
  await testPersistence(memory, store, alice, events)
  await testExport(memory, store, alice, events)
  await testStats(memory, store, alice, bob, events)
  await testImportObservations(memory, store, carol)
  await testMultiMember(memory, store, alice, bob, bobEvents, events, blobs)
  await testRobustness(memory, store, alice, events)
} catch (error) {
  failures.push('unexpected error')
  console.error(error)
} finally {
  if (root !== undefined) await rm(root, { recursive: true, force: true })
}

if (knownSkipped > 0) console.log(`TODO skipped (known host issues reported to Lead): ${knownSkipped}  [KNOWN_BUGS flags: ${Object.entries(KNOWN_BUGS).filter(([, active]) => active).map(([key]) => key).join(', ')}]`)
console.log(failures.length === 0 ? 'ALL PASS' : `FAILURES: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
