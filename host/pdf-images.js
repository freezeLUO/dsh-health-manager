/**
 * Render PDF pages to PNG images so the multimodal model can read them
 * directly. This module performs no text extraction or OCR: it only rasterizes
 * pages.
 *
 * The renderer ships with the plugin: `@hyzyla/pdfium` is PDFium (the engine
 * behind Chromium's PDF viewer) compiled to WebAssembly. Uploading a PDF works
 * out of the box — no Poppler, Ghostscript or other system tool is required.
 */
import { deflateSync } from 'node:zlib'

const DPI = 120
/** Keep one page bitmap within a sane size even for unusually large pages. */
const MAX_EDGE_PX = 2400

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32 of one PNG chunk (type + data). */
function crc32(bytes) {
  let checksum = 0xffffffff
  for (let index = 0; index < bytes.length; index += 1) {
    checksum = CRC_TABLE[(checksum ^ bytes[index]) & 0xff] ^ (checksum >>> 8)
  }
  return (checksum ^ 0xffffffff) >>> 0
}

/** One length + type + data + CRC PNG chunk. */
function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii')
  const chunk = Buffer.allocUnsafe(12 + data.length)
  chunk.writeUInt32BE(data.length, 0)
  typeBytes.copy(chunk, 4)
  data.copy(chunk, 8)
  chunk.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 8 + data.length)
  return chunk
}

/**
 * Encode raw 8-bit RGBA pixels as a PNG (unfiltered scanlines). `data` is the
 * RGBA bitmap PDFium hands to the render callback.
 * @param {Uint8Array} data
 * @param {number} width
 * @param {number} height
 * @returns {Buffer}
 */
export function encodePng(data, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('图片尺寸无效')
  }
  const stride = width * 4
  if (data.length < stride * height) throw new Error('图片像素数据不完整')
  const raw = Buffer.allocUnsafe((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1)
    raw[rowStart] = 0 // filter type: None
    Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, rowStart + 1)
  }
  const header = Buffer.allocUnsafe(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // color type: RGBA
  header[10] = 0 // compression: deflate
  header[11] = 0 // filter method
  header[12] = 0 // interlace: none
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

/**
 * Render a PDF with the bundled PDFium WebAssembly engine. Every page is
 * rendered unless the caller passes an explicit `maxPages` cap.
 * @param {Buffer|Uint8Array} bytes
 * @param {{maxPages: number, dpi: number, signal?: AbortSignal}} options
 */
async function renderWithPdfium(bytes, { maxPages, dpi, signal }) {
  let PDFiumLibrary
  try {
    ({ PDFiumLibrary } = await import('@hyzyla/pdfium'))
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    console.warn(`[health-manager] 无法加载内置 PDF 渲染组件：${detail}`)
    throw Object.assign(new Error('PDF 识别组件加载失败，请重启 Harness 后再试，或改为上传报告截图 / 粘贴报告文字。'), { code: 'engine-unavailable' })
  }
  let library
  try {
    library = await PDFiumLibrary.init()
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    console.warn(`[health-manager] 内置 PDF 渲染组件初始化失败：${detail}`)
    throw Object.assign(new Error('PDF 识别组件初始化失败，请重启 Harness 后再试，或改为上传报告截图 / 粘贴报告文字。'), { code: 'engine-unavailable' })
  }
  let document
  try {
    document = await library.loadDocument(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
    const total = document.getPageCount()
    if (!Number.isFinite(total) || total <= 0) throw new Error('PDF 中没有可读取的页面')
    const count = Math.min(total, maxPages)
    const images = []
    for (let index = 0; index < count; index += 1) {
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('PDF 渲染已取消')
      const page = document.getPage(index)
      try {
        const size = page.getOriginalSize()
        const longest = Math.max(size.originalWidth, size.originalHeight)
        // PDFium renders at 72 DPI for scale 1.
        const scale = longest > 0 ? Math.min(dpi / 72, MAX_EDGE_PX / longest) : dpi / 72
        const rendered = await page.render({
          scale,
          render: async ({ data, width, height }) => new Uint8Array(encodePng(data, width, height)),
        })
        images.push({ data: Buffer.from(rendered.data), mediaType: 'image/png', name: `第 ${images.length + 1} 页` })
      } finally {
        page.close()
      }
    }
    return { images, pages: images.length, truncated: total > images.length, renderer: 'pdfium' }
  } finally {
    try {
      document?.destroy()
    } finally {
      library.destroy()
    }
  }
}

/**
 * Render all pages of a PDF (or the first `maxPages` when explicitly capped)
 * to ordered PNG page images.
 * @param {Buffer|Uint8Array} bytes
 * @param {{maxPages?: number, dpi?: number, signal?: AbortSignal}} [options]
 * @returns {Promise<{images: {data: Buffer, mediaType: 'image/png', name: string}[], pages: number, truncated: boolean, renderer: string}>}
 */
export async function renderPdfPages(bytes, options = {}) {
  const maxPages = options.maxPages === undefined ? Infinity : Math.max(1, Math.floor(options.maxPages))
  const dpi = Math.min(200, Math.max(96, options.dpi ?? DPI))
  try {
    return await renderWithPdfium(bytes, { maxPages, dpi, signal: options.signal })
  } catch (error) {
    if (error?.code === 'engine-unavailable') throw error
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error)
    console.warn(`[health-manager] PDF 渲染失败：${detail}`)
    throw new Error('这份 PDF 无法自动读取（可能已加密或损坏），请改为上传报告截图或粘贴报告文字。')
  }
}
