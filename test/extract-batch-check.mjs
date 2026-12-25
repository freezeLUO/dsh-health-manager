/** Local self-test for all-page PDF extraction batching (`node test/extract-batch-check.mjs`). */
import { EXTRACT_IMAGES_PER_BATCH, HealthAdvisor, mergeExtractions, pageBatches } from '../host/llm.js'
import { describeMemoryMaterial } from '../host/memory-ai.js'

const failures = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ok  ${name}`)
  else { failures.push(name); console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`) }
}

function testPageBatches() {
  console.log('pageBatches')
  check('a 20-page PDF is one full batch', JSON.stringify(pageBatches(20)) === JSON.stringify([{ start: 0, end: 20 }]))
  check('a 21-page PDF adds a second batch overlapping the last page', JSON.stringify(pageBatches(21)) === JSON.stringify([{ start: 0, end: 20 }, { start: 19, end: 21 }]))
  const batches = pageBatches(45)
  check('45 pages become 3 batches', batches.length === 3 && batches.every((batch) => batch.end - batch.start <= EXTRACT_IMAGES_PER_BATCH), JSON.stringify(batches))
  check('batches cover every page with one-page overlap', batches[0].start === 0 && batches.at(-1).end === 45 && batches.every((batch, index) => index === 0 || batch.start === batches[index - 1].end - 1), JSON.stringify(batches))
  check('zero pages has no batches', pageBatches(0).length === 0)
  check('custom batch size and overlap are respected', JSON.stringify(pageBatches(7, 3, 0)) === JSON.stringify([{ start: 0, end: 3 }, { start: 3, end: 6 }, { start: 6, end: 7 }]))
}

function testMergeExtractions() {
  console.log('mergeExtractions')
  const merged = mergeExtractions([
    {
      reportDate: '2026-11-24',
      institution: '测试医院',
      indicators: [
        { name: '体重', value: '70', unit: 'kg' },
        { name: '身高', value: '175', unit: 'cm' },
      ],
      summary: '第一批摘要',
    },
    {
      reportDate: '2099-01-01',
      institution: '另一家医院',
      indicators: [
        { name: '体重', value: 70, unit: ' kg ' },
        { name: '收缩压', value: '120', unit: 'mmHg' },
      ],
      summary: '第一批摘要',
    },
    { reportDate: '', indicators: [{ name: '收缩压', value: '120', unit: 'mmHg' }], summary: '第二批摘要' },
  ])
  check('duplicate boundary indicators collapse to one row', merged.indicators.length === 3, JSON.stringify(merged.indicators))
  check('first valid date wins', merged.reportDate === '2026-11-24')
  check('first non-empty institution wins', merged.institution === '测试医院')
  check('unique summaries are combined', merged.summary === '第一批摘要\n第二批摘要', merged.summary)
  check('empty input yields an empty report', JSON.stringify(mergeExtractions([])) === JSON.stringify({ reportDate: undefined, institution: undefined, indicators: [], summary: '' }))
}

async function testExtractReportBatching() {
  console.log('extractReport batches')
  const calls = []
  const savedNames = []
  const advisor = new HealthAdvisor({
    getLlm: () => ({ resolveModelInfo: async () => ({ inputModalities: ['text', 'image'] }) }),
    getDefaultModel: () => ({ currentSelection: () => ({ provider: 'stub', model: 'vision' }) }),
    getAttachments: () => ({
      async saveImage(input) {
        savedNames.push(input.name)
        return { id: `att-${savedNames.length}`, name: input.name, mediaType: input.mediaType }
      },
    }),
    timeoutMs: () => 5000,
    modelOverride: () => ({}),
  })
  advisor.complete = async ({ images, user }) => {
    const refs = Array.isArray(images) ? images : []
    const pages = refs.map((ref) => Number(/\d+/.exec(ref.name)?.[0] ?? 0))
    calls.push({ pages, user })
    if (pages.length === 0) {
      return JSON.stringify({ reportDate: '', institution: '', indicators: [], summary: 'text summary' })
    }
    const indicators = [{ name: '共享指标', value: '1', unit: '' }]
    for (const page of pages) indicators.push({ name: `指标${page}`, value: String(page), unit: '项' })
    return JSON.stringify({ reportDate: '2026-11-24', institution: '测试医院', indicators, summary: `批次摘要 ${pages[0]}-${pages.at(-1)}` })
  }
  const images = Array.from({ length: 25 }, (_, index) => ({
    data: Buffer.from([index]),
    mediaType: 'image/png',
    name: `第 ${index + 1} 页`,
  }))

  const result = await advisor.extractReport({ images })
  check('25 pages are saved once each', savedNames.length === 25 && new Set(savedNames).size === 25)
  check('25 pages become two requests: 20 pages then 6 overlapping pages', calls.length === 2 && calls[0].pages.length === 20 && calls[1].pages.length === 6 && calls[0].pages.at(-1) === 20 && calls[1].pages[0] === 20 && calls[1].pages.at(-1) === 25, JSON.stringify(calls.map((call) => call.pages.length)))
  check('the second request explains the batch and page range', calls[1].user.includes('第 2 批') && calls[1].user.includes('第 20-25 页'), calls[1].user)
  check('merged indicators include every page once', result.indicators.length === 26 && new Set(result.indicators.map((item) => item.name)).size === 26, String(result.indicators.length))
  check('merged result keeps the first date and institution', result.reportDate === '2026-11-24' && result.institution === '测试医院')
  check('merged summary includes both batches', result.summary.includes('批次摘要 1-20') && result.summary.includes('批次摘要 20-25'), result.summary)

  calls.length = 0
  await advisor.extractReport({ images: images.slice(0, 20) })
  check('exactly 20 pages fit one request', calls.length === 1 && calls[0].pages.length === 20)

  calls.length = 0
  const textResult = await advisor.extractReport({ text: '这是一份粘贴进来并超过四十个字符的体检报告文字内容，用于测试文本报告仍然走单次识别请求。' })
  check('text reports still use one request without images', calls.length === 1 && calls[0].pages.length === 0 && textResult.summary === 'text summary')
}

async function testMemoryMaterialBatching() {
  console.log('memory material batches')
  const calls = []
  const advisor = {
    async resolveModel() { return { imageSupported: true } },
    async complete(input) {
      calls.push({ user: input.user, pages: input.images.map((ref) => ref.name) })
      return `整理-${input.images[0].name}-${input.images.at(-1).name}`
    },
  }
  const attachments = {
    async saveImage(input) { return { id: `m-${input.name}`, name: input.name, mediaType: input.mediaType } },
  }
  const images = Array.from({ length: 25 }, (_, index) => ({ data: Buffer.from([index]), mediaType: 'image/png', name: `页${index + 1}` }))
  const result = await describeMemoryMaterial({ advisor, getAttachments: () => attachments, images, fileName: '体检.pdf' })
  check('25 memory pages are transcribed in two requests', calls.length === 2 && calls[0].pages.length === 20 && calls[1].pages.length === 5, JSON.stringify(calls.map((call) => call.pages.length)))
  check('every memory page is covered', new Set(calls.flatMap((call) => call.pages)).size === 25)
  check('the second memory prompt names its page range', calls[1].user.includes('第 2 批') && calls[1].user.includes('第 21-25 页'), calls[1].user)
  check('transcripts from both batches are combined', result.text.includes('整理-页1-页20') && result.text.includes('整理-页21-页25') && result.imageCount === 25, result.text)

  calls.length = 0
  await describeMemoryMaterial({ advisor, getAttachments: () => attachments, images: images.slice(0, 20), fileName: '体检.pdf' })
  check('20 memory pages fit one request', calls.length === 1 && calls[0].pages.length === 20)
}

testPageBatches()
testMergeExtractions()
await testExtractReportBatching()
await testMemoryMaterialBatching()

if (failures.length > 0) {
  console.error(`\n${failures.length} FAILED:\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log('ALL PASS')
