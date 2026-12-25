/**
 * Model-assisted reading of memory attachments.
 *
 * The report pipeline turns PDF pages and photos into a strict indicator draft.
 * Memory attachments are freer: a doctor's note, a pill box photo, a lab slip
 * or a screenshot of a wearable app should become faithful, readable health
 * notes that keep dates, drug names, doses and numbers. The model only
 * transcribes/organizes the material; it must not diagnose or invent facts.
 */
import { pageBatches } from './llm.js'

const MATERIAL_SYSTEM = `你是健康记录整理助手。请把用户提供的材料忠实整理成可以直接存入个人健康记忆的简体中文文字。
要求：
- 保留原文出现的日期/时间、症状与感受、药名/剂量/频次/起止时间、医生或机构说过的话、检查项目与数值/单位/参考范围、异常提示、手环等设备数据；
- 尽量保持原文措辞，不推断、不诊断、不添加原文没有的结论或建议；
- 若材料包含多件事，用简短的分行/分点列出；药品名称和数字必须准确；
- 只输出整理后的文字，不要输出 Markdown 代码块、标题符号或额外解释；
- 如果材料与健康无关，也请用一两句话忠实概括其内容。`

const MEMORY_MATERIAL_USER = (fileName) => `请整理下面这份材料${fileName ? `（文件名：${fileName}）` : ''}，输出可存入健康记忆的文字。`

/** Trim BOM/whitespace and bound inline text. */
export function cleanMaterialText(value, limit = 16000) {
  return String(value ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .slice(0, limit)
}

/**
 * Read a PDF/image memory attachment through the configured multimodal model.
 * @param {object} options
 * @param {import('./llm.js').HealthAdvisor} options.advisor
 * @param {() => object | undefined} options.getAttachments
 * @param {Array<{data: Uint8Array, mediaType: string, name?: string}>} options.images
 * @param {string} [options.fileName]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<{text: string, imageCount: number}>}
 */
export async function describeMemoryMaterial({ advisor, getAttachments, images, fileName, signal, sessionId }) {
  const list = Array.isArray(images) ? images.filter((image) => image && image.data && image.data.length > 0) : []
  if (list.length === 0) return { text: '', imageCount: 0 }
  if (advisor === undefined || typeof advisor.complete !== 'function') throw new Error('当前 Harness 未提供模型服务，无法读取图片/PDF 材料')
  const route = await advisor.resolveModel()
  if (route.imageSupported === false) {
    throw new Error('当前默认模型不支持图片识别，请改用文字记录，或在模型设置中换用支持图片的模型')
  }
  const attachments = typeof getAttachments === 'function' ? getAttachments() : undefined
  if (attachments === undefined) throw new Error('当前 Harness 未提供图片存储服务，无法读取图片/PDF 材料')
  const refs = []
  for (const image of list) {
    const ref = await attachments.saveImage({
      data: image.data instanceof Uint8Array ? image.data : new Uint8Array(image.data),
      mediaType: image.mediaType || 'image/png',
      name: image.name || 'memory-material',
    })
    refs.push(ref)
  }
  // Page images are requested in bounded batches so long PDFs are transcribed
  // in full instead of overflowing the route's per-request image budget.
  const batches = pageBatches(list.length, undefined, 0)
  const parts = []
  for (let index = 0; index < batches.length; index += 1) {
    const { start, end } = batches[index]
    const batchNote = batches.length > 1
      ? `\n\n这是一份共 ${list.length} 页的材料，分 ${batches.length} 批整理；本批是第 ${index + 1} 批（第 ${start + 1}-${end} 页）。请只整理本批页面。`
      : ''
    const text = await advisor.complete({
      system: MATERIAL_SYSTEM,
      user: `${MEMORY_MATERIAL_USER(fileName)}${batchNote}`,
      images: refs.slice(start, end),
      maxTokens: 1800,
      signal,
      sessionId,
    })
    const cleaned = cleanMaterialText(text, 16000)
    if (cleaned.length > 0) parts.push(cleaned)
    if (signal?.aborted) break
  }
  return { text: cleanMaterialText(parts.join('\n\n'), 16000), imageCount: list.length }
}

export { MATERIAL_SYSTEM }
