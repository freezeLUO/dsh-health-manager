/**
 * Tiny valid multi-page PDF fixture for tests. One Helvetica text line per
 * page; uses nothing but the PDF base-14 font, so every PDF renderer can read it.
 */
export function buildTestPdf(pageCount) {
  const objects = new Map()
  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>')
  const kids = []
  for (let index = 0; index < pageCount; index += 1) {
    const pageId = 4 + index * 2
    const contentId = pageId + 1
    kids.push(`${pageId} 0 R`)
    const content = `BT /F1 20 Tf 24 100 Td (Health Manager PDF test page ${index + 1}) Tj ET`
    objects.set(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`)
    objects.set(contentId, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  }
  objects.set(2, `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pageCount} >>`)
  objects.set(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const maxId = 3 + pageCount * 2
  let pdf = '%PDF-1.4\n'
  const offsets = new Array(maxId + 1).fill(0)
  for (let id = 1; id <= maxId; id += 1) {
    offsets[id] = Buffer.byteLength(pdf, 'latin1')
    pdf += `${id} 0 obj\n${objects.get(id)}\nendobj\n`
  }
  const xrefOffset = Buffer.byteLength(pdf, 'latin1')
  pdf += `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`
  for (let id = 1; id <= maxId; id += 1) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}
