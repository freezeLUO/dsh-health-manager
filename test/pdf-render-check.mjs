/** Local self-test for the built-in PDF renderer (`node test/pdf-render-check.mjs`). */
import { inflateSync } from 'node:zlib'
import { encodePng, renderPdfPages } from '../host/pdf-images.js'
import { buildTestPdf } from './pdf-fixture.mjs'

const failures = []
const check = (name, ok) => {
  if (ok) console.log(`  ok  ${name}`)
  else { failures.push(name); console.log(`FAIL  ${name}`) }
}

/** Parse PNG chunks, validating the signature and every chunk CRC. */
function pngChunks(buffer) {
  check('png signature', buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let value = n
    for (let k = 0; k < 8; k += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    crcTable[n] = value >>> 0
  }
  const crc32 = (bytes) => {
    let value = 0xffffffff
    for (const byte of bytes) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8)
    return (value ^ 0xffffffff) >>> 0
  }
  const chunks = []
  let offset = 8
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    const expected = buffer.readUInt32BE(offset + 8 + length)
    check(`chunk ${type} crc`, crc32(buffer.subarray(offset + 4, offset + 8 + length)) === expected)
    chunks.push({ type, data })
    offset += 12 + length
  }
  check('png ends with IEND', offset === buffer.length && chunks.at(-1)?.type === 'IEND')
  return chunks
}

function parsePng(buffer) {
  const chunks = pngChunks(buffer)
  const header = chunks.find((chunk) => chunk.type === 'IHDR')?.data
  check('png has IHDR', header !== undefined && header.length === 13)
  if (header === undefined) return undefined
  return {
    width: header.readUInt32BE(0),
    height: header.readUInt32BE(4),
    bitDepth: header[8],
    colorType: header[9],
    idat: Buffer.concat(chunks.filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data)),
  }
}

function testPngEncoder() {
  console.log('built-in PNG encoder')
  const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 10, 20, 30, 0, 40, 50, 60, 70, 255, 255, 255, 255])
  const png = encodePng(rgba, 2, 2)
  const parsed = parsePng(png)
  check('png dimensions 2x2', parsed?.width === 2 && parsed?.height === 2)
  check('png is 8-bit RGBA', parsed?.bitDepth === 8 && parsed?.colorType === 6)
  const raw = inflateSync(parsed.idat)
  check('png scanline filter bytes are zero', raw[0] === 0 && raw[9] === 0)
  check('png pixels round-trip', raw.subarray(1, 9).equals(Buffer.from(rgba.subarray(0, 8))) && raw.subarray(10, 18).equals(Buffer.from(rgba.subarray(8, 16))))
  let invalidRejected = false
  try { encodePng(rgba, 0, 2) } catch { invalidRejected = true }
  check('invalid image size is rejected', invalidRejected)
  let shortRejected = false
  try { encodePng(new Uint8Array(4), 2, 2) } catch { shortRejected = true }
  check('short pixel buffer is rejected', shortRejected)
}

async function testRenderer() {
  console.log('bundled PDFium renderer')
  const pdf = buildTestPdf(2)
  const result = await renderPdfPages(pdf)
  check('renders two pages', result.pages === 2 && result.images.length === 2)
  check('is not truncated', result.truncated === false)
  check('reports the bundled renderer', result.renderer === 'pdfium')
  check('first page is named in order', result.images[0].name === '第 1 页' && result.images[1].name === '第 2 页')
  const first = parsePng(result.images[0].data)
  check('page is PNG', result.images[0].mediaType === 'image/png')
  check('page bitmap has expected A4-ish aspect (300x200pt @120dpi)', first.width >= 480 && first.width <= 520 && first.height >= 320 && first.height <= 350)
  const raw = inflateSync(first.idat)
  let dark = 0
  for (let index = 1; index < raw.length; index += 4) {
    if (raw[index] < 128) dark += 1
  }
  check('rendered page contains dark ink pixels', dark > 500)
  const second = parsePng(result.images[1].data)
  check('second page renders at the same size', second.width === first.width && second.height === first.height)

  const limited = await renderPdfPages(buildTestPdf(3), { maxPages: 1 })
  check('maxPages limits rendered pages', limited.pages === 1 && limited.images.length === 1)
  check('maxPages reports truncation', limited.truncated === true)

  const exact = await renderPdfPages(buildTestPdf(2), { maxPages: 2 })
  check('exact page count is not marked truncated', exact.truncated === false)

  const long = await renderPdfPages(buildTestPdf(22))
  check('renders every page by default (beyond the old 6-page cap)', long.pages === 22 && long.images.length === 22)
  check('a long PDF is not marked truncated', long.truncated === false)
  check('last page is still rendered and named in order', long.images[21].name === '第 22 页' && long.images[21].data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')

  let message = ''
  try {
    await renderPdfPages(Buffer.from('this is not a pdf'))
  } catch (error) {
    message = error instanceof Error ? error.message : String(error)
  }
  check('invalid PDF is rejected', message.length > 0)
  check('invalid PDF message is friendly', message.includes('无法自动读取') && message.includes('上传报告截图'))
  check('message never mentions system renderer tools', !/pdftoppm|ghostscript|poppler|\bgs\b/i.test(message))
}

testPngEncoder()
await testRenderer()

if (failures.length > 0) {
  console.error(`\n${failures.length} FAILED:\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log('ALL PASS')
