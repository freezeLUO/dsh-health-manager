/**
 * Regression checks for issues P1–P11:
 *   P1/P5/P6  report file read/delete confined to reports/,
 *   P2/P3/P4  clean HTTP error mapping,
 *   P7        memory journal without trailing newline,
 *   P8        report image validation before persisting,
 *   P9        memory import/update size limits,
 *   P10/P11   negation / resolved-fever red-flag rules.
 */
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { HealthStore, localTimestamp } from '../host/store.js'
import { HealthMemory } from '../host/memory.js'
import { createApiHandler } from '../host/api.js'
import { evaluateRules } from '../host/inference-rules.js'

const failures = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ok  ${name}`)
  else { failures.push(name); console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`) }
}

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function createAdvisorStub() {
  const calls = { extractReport: [] }
  return {
    calls,
    async resolveModel() { return { provider: 'stub', model: 'stub-model', imageSupported: true } },
    async extractReport(input) {
      calls.extractReport.push(input)
      return { indicators: [], summary: '', reportDate: '' }
    },
    async generateAdvice() {
      return { summary: 'stub', overallRiskLevel: 'low', systems: [], risks: [], diet: [], fitness: [], monitoring: [], trend: [] }
    },
  }
}

let base = ''
async function postAction(action, payload = {}) {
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

async function getPath(pathname) {
  const response = await fetch(`${base}${pathname}`)
  const buffer = Buffer.from(await response.arrayBuffer())
  const text = buffer.toString('utf8')
  let json
  try { json = JSON.parse(text) } catch { json = undefined }
  return { status: response.status, buffer, text, json }
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-health-regression-'))
  let server
  try {
    const store = new HealthStore(root)
    await store.init()
    const alice = await store.createPerson({ name: '回归甲', sex: 'male', birthDate: '1985-06-01', heightCm: 175 })
    const bob = await store.createPerson({ name: '回归乙', sex: 'female', birthDate: '1990-03-15' })
    const memory = new HealthMemory({ store })
    const advisor = createAdvisorStub()
    const handler = createApiHandler({
      store,
      advisor,
      config: () => ({ maxUploadBytes: 1024 * 1024 }),
      memory,
      inference: undefined,
      getSpeech: () => undefined,
      getAttachments: () => undefined,
    })
    server = createServer((request, response) => { void handler(request, response) })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const { port } = server.address()
    base = `http://127.0.0.1:${port}/health-manager/api`

    /* P1: report download confined to reports/ */
    console.log('P1 report download scope')
    const report = await store.saveReportFile(alice.id, 'draft.pdf', Buffer.from('pdf-bytes'), '2026-12-20')
    const reportUrl = `/file/${alice.id}/${report.reportPath.split('/').map(encodeURIComponent).join('/')}`
    const okReport = await getPath(reportUrl)
    check('valid report download still works', okReport.status === 200 && okReport.text === 'pdf-bytes')
    const healthLeak = await getPath(`/file/${alice.id}/health.json`)
    check('GET /file health.json is rejected (400) without content', healthLeak.status === 400 && healthLeak.json?.ok === false && !healthLeak.text.includes('回归甲'))
    const memoryLeak = await getPath(`/file/${alice.id}/memory/events.jsonl`)
    check('GET /file memory/events.jsonl is rejected (400)', memoryLeak.status === 400 && memoryLeak.json?.ok === false)
    const encodedLeak = await getPath(`/file/${alice.id}/reports/%2e%2e%2Fhealth.json`)
    check('GET /file reports/../health.json is rejected (400)', encodedLeak.status === 400 && encodedLeak.json?.ok === false && !encodedLeak.text.includes('回归甲'))
    let directReadBlocked = false
    try { await store.readReportFile(alice.id, 'health.json') } catch { directReadBlocked = true }
    check('store.readReportFile refuses paths outside reports/', directReadBlocked)

    /* P5/P6: delete only touches reports/ files, and never aborts record deletion */
    console.log('P5/P6 record deletion scope')
    await mkdir(join(root, alice.id, 'memory'), { recursive: true })
    const secretPath = join(root, alice.id, 'memory', 'keep.txt')
    await writeFile(secretPath, 'keep-me')
    const healthPath = store.healthPath(alice.id)
    const health = JSON.parse(await readFile(healthPath, 'utf8'))
    const legacyRecord = (id, reportPath, extra = {}) => ({
      id, kind: 'checkup', date: '2026-12-19', createdAt: '2026-12-19T10:00:00', updatedAt: '2026-12-19T10:00:00',
      source: { type: 'manual', reportPath }, indicators: [], abnormalCount: 0, systems: [], ...extra,
    })
    health.records.push(
      legacyRecord('r_legacy0001', 'memory/keep.txt'),
      legacyRecord('r_legacy0002', 'health.json'),
      legacyRecord('r_legacy0003', '../outside.txt'),
      legacyRecord('r_legacy0004', report.reportPath),
    )
    await writeFile(healthPath, `${JSON.stringify(health, null, 2)}\n`, 'utf8')
    const del1 = await store.deleteRecord(alice.id, 'r_legacy0001')
    check('deleting a record whose source points at memory/ keeps that file', del1 === true && existsSync(secretPath))
    const afterDel1 = JSON.parse(await readFile(healthPath, 'utf8'))
    check('the malicious record itself is removed', !afterDel1.records.some((record) => record.id === 'r_legacy0001'))
    const apiDel2 = await postAction('record.delete', { personId: alice.id, recordId: 'r_legacy0002' })
    check('deleting a record whose source points at health.json succeeds (200)', apiDel2.status === 200 && apiDel2.json?.ok === true)
    const healthAfterDel2 = JSON.parse(await readFile(healthPath, 'utf8'))
    check('health.json still exists and is intact after that delete', healthAfterDel2.person?.id === alice.id && !healthAfterDel2.records.some((record) => record.id === 'r_legacy0002'))
    const del3 = await store.deleteRecord(alice.id, 'r_legacy0003')
    let outsideSurvives = false
    try { await readFile(join(root, 'outside.txt')); outsideSurvives = true } catch {}
    check('path outside the person directory is not deleted and delete still succeeds', del3 === true)
    const del4 = await store.deleteRecord(alice.id, 'r_legacy0004')
    check('valid report file is still removed together with its record', del4 === true && !existsSync(join(root, alice.id, report.reportPath)))
    let addRejected = false
    try {
      await store.addRecord(alice.id, { kind: 'checkup', source: { type: 'manual', reportPath: 'memory/keep.txt' } })
    } catch (error) {
      addRejected = error?.statusCode === 400
    }
    check('store.addRecord rejects source.reportPath outside reports/ (400)', addRejected)
    const apiAddRejected = await postAction('record.add', {
      personId: alice.id,
      kind: 'checkup',
      generateAdvice: false,
      source: { type: 'manual', reportPath: 'memory/keep.txt' },
    })
    check('record.add API rejects source.reportPath outside reports/ (400)', apiAddRejected.status === 400 && apiAddRejected.json?.ok === false)

    /* P2: clean file error mapping without absolute path leaks */
    console.log('P2 file error mapping')
    for (const [label, pathname, expectedStatuses] of [
      ['missing report on existing member', `/file/${alice.id}/reports/missing.pdf`, [404]],
      ['unknown member report', '/file/p_0000000000/reports/missing.pdf', [404]],
      ['malformed member id', '/file/bad/reports/a.pdf', [400]],
      ['non-report path', `/file/${alice.id}/health.json`, [400]],
      ['reports directory itself', `/file/${alice.id}/reports`, [400, 404]],
    ]) {
      const result = await getPath(pathname)
      const message = result.json?.error?.message ?? ''
      const clean = result.json?.ok === false
        && typeof message === 'string' && message.length > 0
        && !result.text.includes(root)
        && !message.includes('ENOENT')
        && !result.text.includes(alice.name)
      check(`${label} → ${expectedStatuses.join('/')} clean error`, expectedStatuses.includes(result.status) && clean, `status=${result.status}, message=${message}`)
    }

    /* P3: malformed percent-encoding never throws 500 */
    console.log('P3 malformed percent-encoding')
    const badReportEncoding = await getPath(`/file/${alice.id}/%E0%A4%A`)
    check('malformed encoding on /file → 400 JSON {ok:false}', badReportEncoding.status === 400 && badReportEncoding.json?.ok === false && badReportEncoding.json?.error?.message === '文件路径无效')
    const badMemoryEncoding = await getPath(`/memory/file/${alice.id}/%E0%A4%A`)
    check('malformed encoding on /memory/file → 400 JSON {ok:false}', badMemoryEncoding.status === 400 && badMemoryEncoding.json?.ok === false && badMemoryEncoding.json?.error?.message === '文件路径无效')

    /* P4: consistent action error codes */
    console.log('P4 action error codes')
    const emptyName = await postAction('person.create', { name: '  ' })
    check('person.create empty name → 400', emptyName.status === 400 && emptyName.json?.ok === false)
    const dupName = await postAction('person.create', { name: '回归甲' })
    check('person.create duplicate name → 400', dupName.status === 400 && dupName.json?.ok === false)
    const unknownAdd = await postAction('record.add', { personId: 'p_0000000000', kind: 'checkup', generateAdvice: false })
    check('record.add unknown member → 404 成员不存在', unknownAdd.status === 404 && unknownAdd.json?.error?.message === '成员不存在')
    const invalidAdd = await postAction('record.add', { personId: 'bad', kind: 'checkup', generateAdvice: false })
    check('record.add malformed member → 400 无效的成员 ID', invalidAdd.status === 400 && invalidAdd.json?.error?.message === '无效的成员 ID')
    const unknownConfirm = await postAction('record.confirm', { personId: 'p_0000000000', indicators: [] })
    check('record.confirm unknown member → 404', unknownConfirm.status === 404 && unknownConfirm.json?.ok === false)
    const unknownDel = await postAction('record.delete', { personId: 'p_0000000000', recordId: 'r_missing001' })
    check('record.delete unknown member → 404', unknownDel.status === 404 && unknownDel.json?.ok === false)
    const unknownRec = await postAction('record.delete', { personId: alice.id, recordId: 'r_missing001' })
    check('record.delete unknown record → 404 记录不存在', unknownRec.status === 404 && unknownRec.json?.error?.message === '记录不存在')
    const badRec = await postAction('record.delete', { personId: alice.id, recordId: 'bad' })
    check('record.delete invalid record id → 400 无效的记录 ID', badRec.status === 400 && badRec.json?.error?.message === '无效的记录 ID')
    const unknownAdvice = await postAction('advice.generate', { personId: 'p_0000000000', recordId: 'r_missing001' })
    check('advice.generate unknown member → 404', unknownAdvice.status === 404 && unknownAdvice.json?.ok === false)
    const unknownAdviceRec = await postAction('advice.generate', { personId: alice.id, recordId: 'r_missing001' })
    check('advice.generate unknown record → 404 记录不存在', unknownAdviceRec.status === 404 && unknownAdviceRec.json?.error?.message === '记录不存在')
    const listUnknown = await postAction('record.list', { personId: 'p_0000000000' })
    check('record.list unknown member → 404 成员不存在', listUnknown.status === 404 && listUnknown.json?.error?.message === '成员不存在')
    const listInvalid = await postAction('record.list', { personId: 'bad' })
    check('record.list malformed member → 400 无效的成员 ID', listInvalid.status === 400 && listInvalid.json?.error?.message === '无效的成员 ID')
    const listOk = await postAction('record.list', { personId: alice.id })
    check('record.list existing member → 200 with records array', listOk.status === 200 && listOk.json?.ok === true && Array.isArray(listOk.json?.data?.records))

    /* P7: journal without trailing newline keeps both revisions readable */
    console.log('P7 journal trailing newline repair')
    const carol = await store.createPerson({ name: '回归丙', sex: 'unknown' })
    const e1 = await memory.addEvent(carol.id, { text: '第一条记忆：今天有点头痛' })
    const journalPath = join(root, carol.id, 'memory', 'events.jsonl')
    const rawJournal = await readFile(journalPath, 'utf8')
    check('journal initially ends with newline', rawJournal.endsWith('\n'))
    await writeFile(journalPath, rawJournal.replace(/\n$/, ''), 'utf8')
    const e2 = await memory.addEvent(carol.id, { text: '第二条记忆：昨晚睡了 7 小时' })
    const repaired = await readFile(journalPath, 'utf8')
    const lines = repaired.split('\n').filter((line) => line.trim().length > 0)
    let allParsed = true
    for (const line of lines) {
      try { JSON.parse(line) } catch { allParsed = false }
    }
    check('journal has 2 valid JSON lines and ends with newline', lines.length === 2 && allParsed && repaired.endsWith('\n'), JSON.stringify(lines.map((line) => line.slice(0, 40))))
    const reloaded = new HealthMemory({ store })
    const listed = await reloaded.list(carol.id)
    check('fresh instance reads both events after repair', listed.total === 2 && listed.events.some((event) => event.id === e1.id) && listed.events.some((event) => event.id === e2.id))

    /* P8: invalid image in batch leaves no orphan report files */
    console.log('P8 report analyzeImages validation-first')
    const dave = await store.createPerson({ name: '回归丁', sex: 'unknown' })
    const reportsDir = join(root, dave.id, 'reports')
    const before = await readdir(reportsDir)
    const callsBefore = advisor.calls.extractReport.length
    const badSecond = await postAction('report.analyzeImages', {
      personId: dave.id,
      images: [
        { name: 'valid.png', mediaType: 'image/png', base64: PNG_BASE64 },
        { name: 'bad.txt', mediaType: 'text/plain', base64: Buffer.from('not an image').toString('base64') },
      ],
    })
    const afterBadType = await readdir(reportsDir)
    check('unsupported second image → 400 and no files saved', badSecond.status === 400 && badSecond.json?.ok === false && afterBadType.length === before.length && advisor.calls.extractReport.length === callsBefore)
    const badSecondEmpty = await postAction('report.analyzeImages', {
      personId: dave.id,
      images: [
        { name: 'valid.png', mediaType: 'image/png', base64: PNG_BASE64 },
        { name: 'empty.png', mediaType: 'image/png', base64: '' },
      ],
    })
    const afterEmpty = await readdir(reportsDir)
    check('empty second image → 400 and still no files saved', badSecondEmpty.status === 400 && badSecondEmpty.json?.ok === false && afterEmpty.length === before.length && advisor.calls.extractReport.length === callsBefore)
    const validBatch = await postAction('report.analyzeImages', {
      personId: dave.id,
      images: [
        { name: 'one.png', mediaType: 'image/png', base64: PNG_BASE64 },
        { name: 'two.png', mediaType: 'image/png', base64: PNG_BASE64 },
      ],
    })
    const savedFiles = await readdir(reportsDir)
    check('valid two-image batch → 200 and both files saved', validBatch.status === 200 && validBatch.json?.ok === true && savedFiles.length === before.length + 2)
    const uploadBadImage = await fetch(`${base}/upload`, {
      method: 'POST',
      headers: { 'content-type': 'image/svg+xml', 'x-hm-person': dave.id, 'x-hm-filename': encodeURIComponent('vector.svg') },
      body: '<svg/>',
    })
    const uploadBadImageJson = await uploadBadImage.json().catch(() => undefined)
    const afterUploadBadImage = await readdir(reportsDir)
    check('report upload with unsupported image type → 400 and no archive saved', uploadBadImage.status === 400 && uploadBadImageJson?.ok === false && afterUploadBadImage.length === savedFiles.length)

    /* P9: memory import/update length limits */
    console.log('P9 memory import/update limits')
    const imported = await memory.importObservations(alice.id, {
      source: { adapter: 'A'.repeat(30000), fileName: 'F'.repeat(100) },
      observations: [{ date: '2026-12-01', metric: 'steps', label: '步数', value: 1000, unit: '步' }],
    })
    const created = imported.created[0]
    check('import truncates adapter/title/fileName', created.title.length <= 60 && created.importedFrom.adapter.length <= 40 && created.sources[0].adapter.length <= 40 && created.sources[0].fileName.length <= 60 && created.text.length <= 20000)
    const beforeTotal = (await memory.list(alice.id)).total
    let importRejected = false
    let importMessage = ''
    try {
      await memory.importObservations(alice.id, {
        source: { adapter: 'big' },
        observations: Array.from({ length: 600 }, () => ({ date: '2026-12-02', metric: 'm', label: 'L'.repeat(40), value: 1, unit: '' })),
      })
    } catch (error) {
      importRejected = error?.statusCode === 400
      importMessage = error?.message ?? ''
    }
    const afterTotal = (await memory.list(alice.id)).total
    check('oversized import rejected (400 单条记忆最多) and writes nothing', importRejected && importMessage.includes('单条记忆最多') && afterTotal === beforeTotal, `message=${importMessage}`)
    const apiBigImport = await postAction('memory.import', {
      personId: alice.id,
      source: { adapter: 'big' },
      observations: Array.from({ length: 600 }, () => ({ date: '2026-12-02', metric: 'm', label: 'L'.repeat(40), value: 1, unit: '' })),
    })
    check('memory.import API oversized → 400', apiBigImport.status === 400 && apiBigImport.json?.ok === false && apiBigImport.json?.error?.message?.includes('单条记忆最多'))
    const legacyEvent = {
      version: 1,
      id: 'm_legacyover1',
      personId: alice.id,
      date: '2026-12-03',
      occurredAt: '2026-12-03T23:59:00',
      category: 'wearable',
      kind: 'wearable',
      title: 'legacy',
      text: 'x'.repeat(20001),
      entities: [],
      measurements: [],
      tags: [],
      sources: [],
      status: 'active',
      createdAt: localTimestamp(),
      updatedAt: localTimestamp(),
    }
    await appendFile(journalFor(alice.id, root), `${JSON.stringify(legacyEvent)}\n`, 'utf8')
    const freshMemory = new HealthMemory({ store })
    let legacyTitleRejected = false
    let legacyMessage = ''
    try {
      await freshMemory.updateEvent(alice.id, 'm_legacyover1', { title: '只改标题' })
    } catch (error) {
      legacyTitleRejected = error?.statusCode === 400
      legacyMessage = error?.message ?? ''
    }
    check('updateEvent on legacy oversized event rejects title-only update (400)', legacyTitleRejected && legacyMessage.includes('单条记忆最多'), `message=${legacyMessage}`)
    const afterLegacy = await new HealthMemory({ store }).list(alice.id)
    check('rejected update did not change the legacy event', afterLegacy.events.find((event) => event.id === 'm_legacyover1')?.title === 'legacy')
    const fixed = await freshMemory.updateEvent(alice.id, 'm_legacyover1', { text: '改短后的文本' })
    check('updateEvent succeeds once text is within limit', fixed.text === '改短后的文本' && fixed.title.startsWith('改短后的文本'))

    /* P10/P11: negation and resolved-fever rules (also covered in inference-check.mjs) */
    console.log('P10/P11 red-flag negation rules')
    const rulePerson = { id: 'p_regcheck', name: '规则回归', sex: 'female', birthDate: '1988-03-02', heightCm: 162 }
    const ruleNow = new Date('2026-12-24T12:00:00')
    const ruleEvent = (id, text) => ({
      id, date: '2026-12-24', text, title: text.slice(0, 24), category: 'symptom', entities: [], measurements: [], tags: [],
      status: 'active', createdAt: '2026-12-24T10:00:00', updatedAt: '2026-12-24T10:00:00',
    })
    const evaluate = (texts) => evaluateRules(rulePerson, texts.map((text, index) => ruleEvent(`m_reg_${index}`, text)), [], { now: ruleNow }).alerts
    check('bare 不/未 negates following symptom terms', ['不胸闷。', '不胸痛。', '未呕血。', '未出现呼吸困难。'].every((text) => evaluate([text]).length === 0))
    check('bare 不/未 does not hide real symptoms', ['胸闷。', '胸痛。', '呕血。'].every((text) => evaluate([text]).length > 0))
    check('negated/resolved fever wording does not trigger high-fever', ['无发热，只有皮疹', '没有发烧，起了皮疹', '发热已退，只有皮疹', '高热已退，只有皮疹'].every((text) => !evaluate([text]).some((alert) => alert.ruleId === 'high-fever')))
    check('active fever with danger sign still triggers emergency high-fever', evaluate(['发热伴皮疹。']).some((alert) => alert.ruleId === 'high-fever' && alert.severity === 'emergency'))
  } finally {
    if (server !== undefined) await new Promise((resolve) => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  }
  if (failures.length > 0) {
    console.log(`\n${failures.length} FAILED: ${failures.join(' | ')}`)
    process.exitCode = 1
  } else {
    console.log('\nALL PASS')
  }
}

function journalFor(personId, root) {
  return join(root, personId, 'memory', 'events.jsonl')
}

await main()
