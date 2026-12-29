import { mu, type StructPage } from './mu'

/** Plain text, page by page, with a divider between pages. */
export async function toText(bytes: Uint8Array): Promise<{ text: string; empty: boolean }> {
  const pages = await mu.text(bytes)
  const text = pages.map((t, i) => (pages.length > 1 ? `--- Page ${i + 1} ---\n` : '') + t.replace(/[ \t]+\n/g, '\n').trim()).join('\n\n') + '\n'
  return { text, empty: !pages.join('').replace(/\s+/g, '') }
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] || 11 }

/**
 * An editable Word file: paragraphs rebuilt from lines, headings found from larger type,
 * bold and italic kept, pictures placed where they were, one section per page.
 */
export async function toDocx(bytes: Uint8Array, title: string): Promise<{ bytes: Uint8Array; empty: boolean }> {
  const { Document, Packer, Paragraph, TextRun, ImageRun, HeadingLevel, PageBreak, AlignmentType } = await import('docx')
  const pages: StructPage[] = await mu.structure(bytes)
  const sizes: number[] = []
  for (const p of pages) for (const b of p.blocks) if (b.type === 'text') for (const l of b.lines) for (const s of l.spans) for (let k = 0; k < s.text.length; k++) sizes.push(s.size)
  const body = median(sizes)
  const children: any[] = []
  let any = false
  pages.forEach((pg, pi) => {
    // reading order: top to bottom, then left to right for blocks side by side
    const blocks = [...pg.blocks].sort((a, b) => (Math.abs(a.bbox[1] - b.bbox[1]) < 6 ? a.bbox[0] - b.bbox[0] : a.bbox[1] - b.bbox[1]))
    for (const b of blocks) {
      if (b.type === 'image') {
        const w = b.bbox[2] - b.bbox[0], h = b.bbox[3] - b.bbox[1]
        const k = Math.min(1, 450 / w) // keep within the page's text width
        children.push(new Paragraph({
          alignment: Math.abs((b.bbox[0] + b.bbox[2]) / 2 - pg.W / 2) < pg.W * 0.1 ? AlignmentType.CENTER : AlignmentType.LEFT,
          children: [new ImageRun({ type: b.kind, data: b.data, transformation: { width: Math.round(w * k * 96 / 72), height: Math.round(h * k * 96 / 72) } } as any)]
        }))
        any = true
        continue
      }
      // split a block into paragraphs where the gap between lines is large
      const paras: typeof b.lines[] = []
      let cur: typeof b.lines = []
      b.lines.forEach((l, i) => {
        const prev = b.lines[i - 1]
        if (prev) {
          const gap = l.bbox[1] - prev.bbox[3], lh = prev.bbox[3] - prev.bbox[1]
          if (gap > lh * 0.9 || l.bbox[1] < prev.bbox[1] - 2) { paras.push(cur); cur = [] }
        }
        cur.push(l)
      })
      if (cur.length) paras.push(cur)
      for (const lines of paras) {
        const spans = lines.flatMap((l, i) => {
          const sp = l.spans.map(s => ({ ...s }))
          const last = sp[sp.length - 1]
          if (i < lines.length - 1 && last) {
            if (/[a-z]-$/.test(last.text)) last.text = last.text.slice(0, -1) // rejoin hyphenated words
            else if (!/\s$/.test(last.text)) last.text += ' '
          }
          return sp
        })
        const text = spans.map(s => s.text).join('').trim()
        if (!text) continue
        any = true
        const big = Math.max(...spans.map(s => s.size))
        const allBold = spans.every(s => s.bold || !s.text.trim())
        const heading = text.length < 160 && lines.length <= 3 && (big >= body * 1.6 ? HeadingLevel.HEADING_1 : big >= body * 1.25 || (allBold && big >= body * 1.1) ? HeadingLevel.HEADING_2 : null)
        const centred = Math.abs((b.bbox[0] + b.bbox[2]) / 2 - pg.W / 2) < pg.W * 0.06 && b.bbox[2] - b.bbox[0] < pg.W * 0.7
        children.push(new Paragraph({
          heading: heading || undefined,
          alignment: centred ? AlignmentType.CENTER : undefined,
          spacing: { after: 120 },
          children: spans.filter(s => s.text).map(s => new TextRun({ text: s.text, bold: heading ? undefined : s.bold, italics: s.italic, size: heading ? undefined : Math.round(Math.max(8, Math.min(28, s.size)) * 2) }))
        }))
      }
    }
    if (pi < pages.length - 1) children.push(new Paragraph({ children: [new PageBreak()] }))
  })
  const doc = new Document({
    title, creator: 'papertrail',
    styles: { default: { document: { run: { font: 'Calibri', size: Math.round(Math.max(9, Math.min(14, body)) * 2) } } } },
    sections: [{ children }]
  })
  const blob = await Packer.toBlob(doc)
  return { bytes: new Uint8Array(await blob.arrayBuffer()), empty: !any }
}
