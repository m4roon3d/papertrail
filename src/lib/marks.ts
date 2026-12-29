import {
  PDFDocument, PDFFont, PDFHexString, PDFName, PDFPage, PDFString, StandardFonts, BlendMode, LineCapStyle, LineJoinStyle, rgb,
  concatTransformationMatrix, popGraphicsState, pushGraphicsState, moveTo, lineTo, stroke, setLineWidth, setStrokingRgbColor,
  setLineCap, setLineJoin, appendBezierCurve, degrees
} from 'pdf-lib'

/**
 * Marks live in "view points": the page as you see it (its rotation applied), in PDF points, y going down.
 * That keeps the editor simple, and baking maps them back into the page's own coordinates.
 */
export type Color = [number, number, number]
export interface Box { x: number; y: number; w: number; h: number }

export type Mark =
  | { id: string; t: 'hl' | 'ul' | 'st'; rects: Box[]; color: Color }
  | { id: string; t: 'ink'; pts: [number, number][]; color: Color; width: number }
  | { id: string; t: 'text'; x: number; y: number; w: number; h: number; text: string; color: Color; size: number }
  | { id: string; t: 'note'; x: number; y: number; text: string; color: Color }
  | { id: string; t: 'img'; x: number; y: number; w: number; h: number; png: Uint8Array; kind: 'png' | 'jpg'; url: string }
  | { id: string; t: 'stamp'; x: number; y: number; w: number; h: number; label: string; sub: string; color: Color }
  | { id: string; t: 'box' | 'oval'; x: number; y: number; w: number; h: number; color: Color; width: number }
  | { id: string; t: 'line' | 'arrow'; x1: number; y1: number; x2: number; y2: number; color: Color; width: number }
  | { id: string; t: 'redact' | 'white'; x: number; y: number; w: number; h: number }

export type MarkType = Mark['t']

export const LINE_H = 1.25
export const BASE = 0.9

/** Box around any mark, for selection and hit tests. */
export function bounds(m: Mark): Box {
  switch (m.t) {
    case 'hl': case 'ul': case 'st': {
      const x = Math.min(...m.rects.map(r => r.x)), y = Math.min(...m.rects.map(r => r.y))
      return { x, y, w: Math.max(...m.rects.map(r => r.x + r.w)) - x, h: Math.max(...m.rects.map(r => r.y + r.h)) - y }
    }
    case 'ink': {
      const xs = m.pts.map(p => p[0]), ys = m.pts.map(p => p[1])
      const x = Math.min(...xs) - m.width, y = Math.min(...ys) - m.width
      return { x, y, w: Math.max(...xs) + m.width - x, h: Math.max(...ys) + m.width - y }
    }
    case 'note': return { x: m.x, y: m.y, w: 22, h: 22 }
    case 'line': case 'arrow': {
      const x = Math.min(m.x1, m.x2), y = Math.min(m.y1, m.y2)
      return { x, y, w: Math.abs(m.x2 - m.x1), h: Math.abs(m.y2 - m.y1) }
    }
    default: return { x: m.x, y: m.y, w: m.w, h: m.h }
  }
}

export function moveMark(m: Mark, dx: number, dy: number): Mark {
  switch (m.t) {
    case 'hl': case 'ul': case 'st': return { ...m, rects: m.rects.map(r => ({ ...r, x: r.x + dx, y: r.y + dy })) }
    case 'ink': return { ...m, pts: m.pts.map(([x, y]) => [x + dx, y + dy] as [number, number]) }
    case 'line': case 'arrow': return { ...m, x1: m.x1 + dx, y1: m.y1 + dy, x2: m.x2 + dx, y2: m.y2 + dy }
    default: return { ...m, x: m.x + dx, y: m.y + dy } as Mark
  }
}

/** Marks that can be resized from their corner keep their aspect when they are pictures or stamps. */
export function resizable(m: Mark) { return m.t === 'img' || m.t === 'stamp' || m.t === 'box' || m.t === 'oval' || m.t === 'redact' || m.t === 'white' || m.t === 'text' }

export function resizeMark(m: Mark, w: number, h: number): Mark {
  if (!('w' in m)) return m
  w = Math.max(8, w); h = Math.max(8, h)
  if (m.t === 'img' || m.t === 'stamp') { const k = w / m.w; return { ...m, w, h: m.h * k } }
  if (m.t === 'text') { const k = w / m.w; return { ...m, w, h: m.h * k, size: m.size * k } }
  return { ...m, w, h }
}

/** Matrix that maps view points (y up, origin at the view's bottom-left) to the page's own coordinates. */
export function viewMatrix(page: PDFPage): { m: [number, number, number, number, number, number]; W: number; H: number; rot: number } {
  const b = page.getCropBox()
  const x0 = b.x, y0 = b.y, x1 = b.x + b.width, y1 = b.y + b.height
  const rot = ((page.getRotation().angle % 360) + 360) % 360
  const sw = rot === 90 || rot === 270
  const W = sw ? b.height : b.width, H = sw ? b.width : b.height
  const m: [number, number, number, number, number, number] =
    rot === 90 ? [0, 1, -1, 0, x1, y0]
      : rot === 180 ? [-1, 0, 0, -1, x1, y1]
        : rot === 270 ? [0, -1, 1, 0, x0, y1]
          : [1, 0, 0, 1, x0, y0]
  return { m, W, H, rot }
}

const apply = (m: number[], x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]

/** Keep the page's own drawing from leaking state into ours. */
export function isolate(doc: PDFDocument, page: PDFPage) {
  const ctx = doc.context
  page.node.normalize()
  page.node.wrapContentStreams(ctx.register(ctx.stream('q\n')), ctx.register(ctx.stream('\nQ\n')))
}

/** Run drawing in view space. Inside fn, y grows upward from the bottom of the view, height H. */
export function inView(doc: PDFDocument, page: PDFPage, fn: (W: number, H: number) => void) {
  const { m, W, H } = viewMatrix(page)
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m))
  fn(W, H)
  page.pushOperators(popGraphicsState())
}

const col = (c: Color) => rgb(c[0], c[1], c[2])

export function canEncode(font: PDFFont, text: string) {
  try { font.encodeText(text); return true } catch { return false }
}

/** Text the standard fonts can't write (Hindi, Kannada, emoji...) is drawn as a sharp picture instead. */
export async function textImage(lines: string[], size: number, color: Color, bold = false): Promise<{ png: Uint8Array; w: number; h: number }> {
  const k = 4
  const c = document.createElement('canvas')
  const ctx = c.getContext('2d')!
  const font = `${bold ? 'bold ' : ''}${size * k}px Helvetica, Arial, "Noto Sans", sans-serif`
  ctx.font = font
  const w = Math.max(1, ...lines.map(l => ctx.measureText(l).width)) / k
  const h = size * LINE_H * lines.length
  c.width = Math.ceil(w * k) + 4; c.height = Math.ceil(h * k) + 4
  ctx.font = font
  ctx.fillStyle = `rgb(${color.map(v => Math.round(v * 255)).join(',')})`
  lines.forEach((l, i) => ctx.fillText(l, 0, (size * BASE + i * size * LINE_H) * k))
  const blob: Blob = await new Promise(r => c.toBlob(b => r(b!), 'image/png'))
  c.width = c.height = 0
  return { png: new Uint8Array(await blob.arrayBuffer()), w: w + 1, h }
}

/** Draw text lines whose top-left is (x, top) in view-down coordinates. */
async function drawLines(doc: PDFDocument, page: PDFPage, H: number, font: PDFFont, lines: string[], x: number, top: number, size: number, color: Color, opacity = 1) {
  if (lines.every(l => canEncode(font, l))) {
    lines.forEach((l, i) => page.drawText(l, { x, y: H - (top + size * BASE + i * size * LINE_H), size, font, color: col(color), opacity }))
    return
  }
  const im = await textImage(lines, size, color, font.name.includes('Bold'))
  const emb = await doc.embedPng(im.png)
  page.drawImage(emb, { x, y: H - top - im.h, width: im.w, height: im.h, opacity })
}

function strokePath(page: PDFPage, pts: [number, number][], H: number, width: number, color: Color) {
  if (!pts.length) return
  const ops = [setLineWidth(width), setStrokingRgbColor(...color), setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round), moveTo(pts[0][0], H - pts[0][1])]
  if (pts.length === 1) ops.push(lineTo(pts[0][0] + 0.01, H - pts[0][1]))
  // smooth with midpoints so handwriting looks natural
  for (let i = 1; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1]
    const mx = (ax + bx) / 2, my = (ay + by) / 2
    const [px, py] = i === 1 ? pts[0] : [(pts[i - 1][0] + ax) / 2, (pts[i - 1][1] + ay) / 2]
    ops.push(appendBezierCurve(px + (ax - px) * 2 / 3, H - (py + (ay - py) * 2 / 3), mx + (ax - mx) * 2 / 3, H - (my + (ay - my) * 2 / 3), mx, H - my))
  }
  if (pts.length > 1) { const l = pts[pts.length - 1]; ops.push(lineTo(l[0], H - l[1])) }
  ops.push(stroke())
  page.pushOperators(pushGraphicsState(), ...ops, popGraphicsState())
}

export function stampPath(w: number, h: number) {
  const r = Math.min(8, h / 4)
  return `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`
}

/** Geometry shared by the editor preview and the baked stamp. */
export function stampLayout(m: { w: number; h: number; sub: string }) {
  const pad = m.h * 0.12
  const labelSize = m.sub ? m.h * 0.42 : m.h * 0.55
  const subSize = m.h * 0.2
  const labelTop = m.sub ? pad + m.h * 0.04 : (m.h - labelSize) / 2 - labelSize * 0.05
  const subTop = labelTop + labelSize * 1.08
  return { labelSize, subSize, labelTop, subTop, border: Math.max(1.5, m.h * 0.05) }
}

export function noteAppearance(doc: PDFDocument, color: Color) {
  const c = color.map(v => v.toFixed(3)).join(' ')
  const content = `q ${c} rg 0.35 0.3 0.25 RG 1 w 1 1 18 18 re B 0.35 0.3 0.25 rg 4 13 12 1.4 re f 4 9.5 12 1.4 re f 4 6 8 1.4 re f Q`
  return doc.context.register(doc.context.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 20, 20] }))
}

/** Draw marks into the first (only) page of a one-page PDF and return the new bytes. Redactions are applied before this. */
export async function drawMarks(bytes: Uint8Array, marks: Mark[]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const page = doc.getPage(0)
  const visible = marks.filter(m => m.t !== 'redact' && m.t !== 'note')
  const fonts: Partial<Record<string, PDFFont>> = {}
  const font = async (n: StandardFonts) => (fonts[n] ??= await doc.embedFont(n))
  if (visible.length) {
    isolate(doc, page)
    const { m: M, H } = viewMatrix(page)
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...M))
    for (const m of visible) {
      switch (m.t) {
        case 'white':
          page.drawRectangle({ x: m.x, y: H - m.y - m.h, width: m.w, height: m.h, color: rgb(1, 1, 1) })
          break
        case 'hl':
          for (const r of m.rects) page.drawRectangle({ x: r.x, y: H - r.y - r.h, width: r.w, height: r.h, color: col(m.color), opacity: 0.45, blendMode: BlendMode.Multiply })
          break
        case 'ul': case 'st':
          for (const r of m.rects) {
            const y = m.t === 'ul' ? r.y + r.h * 0.96 : r.y + r.h * 0.55
            const t = Math.max(0.8, r.h * 0.07)
            page.drawLine({ start: { x: r.x, y: H - y }, end: { x: r.x + r.w, y: H - y }, thickness: t, color: col(m.color) })
          }
          break
        case 'ink': strokePath(page, m.pts, H, m.width, m.color); break
        case 'box':
          page.drawRectangle({ x: m.x, y: H - m.y - m.h, width: m.w, height: m.h, borderColor: col(m.color), borderWidth: m.width })
          break
        case 'oval':
          page.drawEllipse({ x: m.x + m.w / 2, y: H - m.y - m.h / 2, xScale: m.w / 2, yScale: m.h / 2, borderColor: col(m.color), borderWidth: m.width })
          break
        case 'line': case 'arrow': {
          page.drawLine({ start: { x: m.x1, y: H - m.y1 }, end: { x: m.x2, y: H - m.y2 }, thickness: m.width, color: col(m.color), lineCap: LineCapStyle.Round })
          if (m.t === 'arrow') {
            const a = Math.atan2(m.y2 - m.y1, m.x2 - m.x1), L = Math.max(8, m.width * 4)
            for (const s of [-1, 1]) {
              const ax = m.x2 - L * Math.cos(a + s * 0.45), ay = m.y2 - L * Math.sin(a + s * 0.45)
              page.drawLine({ start: { x: m.x2, y: H - m.y2 }, end: { x: ax, y: H - ay }, thickness: m.width, color: col(m.color), lineCap: LineCapStyle.Round })
            }
          }
          break
        }
        case 'text':
          await drawLines(doc, page, H, await font(StandardFonts.Helvetica), m.text.split('\n'), m.x, m.y, m.size, m.color)
          break
        case 'img': {
          const emb = m.kind === 'png' ? await doc.embedPng(m.png) : await doc.embedJpg(m.png)
          page.drawImage(emb, { x: m.x, y: H - m.y - m.h, width: m.w, height: m.h })
          break
        }
        case 'stamp': {
          const L = stampLayout(m)
          page.drawSvgPath(stampPath(m.w, m.h), { x: m.x, y: H - m.y, borderColor: col(m.color), borderWidth: L.border, opacity: 0.9, borderOpacity: 0.9 })
          const bold = await font(StandardFonts.HelveticaBold)
          const lw = canEncode(bold, m.label) ? bold.widthOfTextAtSize(m.label, L.labelSize) : 0
          await drawLines(doc, page, H, bold, [m.label], m.x + (lw ? (m.w - lw) / 2 : m.h * 0.15), m.y + L.labelTop, L.labelSize, m.color, 0.9)
          if (m.sub) {
            const f = await font(StandardFonts.Helvetica)
            const sw = canEncode(f, m.sub) ? f.widthOfTextAtSize(m.sub, L.subSize) : 0
            await drawLines(doc, page, H, f, [m.sub], m.x + (sw ? (m.w - sw) / 2 : m.h * 0.15), m.y + L.subTop, L.subSize, m.color, 0.9)
          }
          break
        }
      }
    }
    page.pushOperators(popGraphicsState())
  }
  // sticky notes stay real comments that any PDF reader can open
  const notes = marks.filter(m => m.t === 'note') as Extract<Mark, { t: 'note' }>[]
  if (notes.length) {
    const { m: M, H } = viewMatrix(page)
    for (const n of notes) {
      const [px, py] = apply(M, n.x, H - n.y - 20)
      const ap = noteAppearance(doc, n.color)
      const annot = doc.context.obj({
        Type: 'Annot', Subtype: 'Text', Rect: [px, py, px + 20, py + 20], Contents: PDFHexString.fromText(n.text), Name: 'Comment',
        C: n.color, F: 4, T: PDFString.of('papertrail'), M: PDFString.fromDate(new Date()), AP: { N: ap }
      })
      page.node.addAnnot(doc.context.register(annot))
    }
  }
  return doc.save({ useObjectStreams: true })
}

/* ---------------- whole-document stamping: page numbers and watermarks ---------------- */

export type NumPos = 'bl' | 'bc' | 'br' | 'tl' | 'tc' | 'tr'
export type NumFormat = 'n' | 'page-n' | 'page-n-of' | 'n-of'
export interface NumberOpts { pos: NumPos; format: NumFormat; start: number; from: number; size: number; pages?: Set<number> }

export function numberLabel(f: NumFormat, n: number, total: number) {
  return f === 'n' ? String(n) : f === 'page-n' ? `Page ${n}` : f === 'page-n-of' ? `Page ${n} of ${total}` : `${n} / ${total}`
}

export async function addPageNumbers(bytes: Uint8Array, o: NumberOpts): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const pages = doc.getPages()
  const numbered = pages.map((_, i) => i).filter(i => i + 1 >= o.from && (!o.pages || o.pages.has(i)))
  const total = numbered.length + o.start - 1
  numbered.forEach((i, k) => {
    const page = pages[i]
    isolate(doc, page)
    inView(doc, page, (W, H) => {
      const label = numberLabel(o.format, o.start + k, total)
      const w = font.widthOfTextAtSize(label, o.size)
      const m = Math.max(24, Math.min(W, H) * 0.045)
      const x = o.pos[1] === 'l' ? m : o.pos[1] === 'r' ? W - m - w : (W - w) / 2
      const y = o.pos[0] === 'b' ? m * 0.8 : H - m * 0.8 - o.size
      page.drawText(label, { x, y, size: o.size, font, color: rgb(0.2, 0.2, 0.2) })
    })
  })
  return doc.save({ useObjectStreams: true })
}

export interface WatermarkOpts {
  text?: string
  image?: { bytes: Uint8Array; kind: 'png' | 'jpg'; w: number; h: number }
  size: number // font size, or image width as a share of the page width (0-1)
  opacity: number
  angle: 0 | 45
  tiled: boolean
  color: Color
  pages?: Set<number>
}

export async function addWatermark(bytes: Uint8Array, o: WatermarkOpts): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const font = await doc.embedFont(StandardFonts.HelveticaBold)
  let img: { emb: any; w: number; h: number } | null = null
  let textPic: { emb: any; w: number; h: number } | null = null
  if (o.image) img = { emb: o.image.kind === 'png' ? await doc.embedPng(o.image.bytes) : await doc.embedJpg(o.image.bytes), w: o.image.w, h: o.image.h }
  else if (o.text && !canEncode(font, o.text)) {
    const t = await textImage([o.text], o.size, o.color, true)
    textPic = { emb: await doc.embedPng(t.png), w: t.w, h: t.h }
  }
  const pages = doc.getPages()
  pages.forEach((page, i) => {
    if (o.pages && !o.pages.has(i)) return
    isolate(doc, page)
    inView(doc, page, (W, H) => {
      let w: number, h: number
      if (img) { w = W * o.size; h = w * img.h / img.w } else if (textPic) { w = textPic.w; h = textPic.h } else { w = font.widthOfTextAtSize(o.text!, o.size); h = o.size * 0.72 }
      const a = (o.angle * Math.PI) / 180
      const spots: [number, number][] = []
      if (o.tiled) {
        const sx = w + Math.max(60, w * 0.5), sy = h + Math.max(80, h * 3)
        for (let y = -H; y < H * 2; y += sy) for (let x = -W; x < W * 2; x += sx) spots.push([x + ((Math.round(y / sy) % 2) * sx) / 2, y])
      } else spots.push([W / 2, H / 2])
      for (const [cx, cy] of spots) {
        // place so the item's centre sits on (cx, cy) after rotation
        const x = cx - (w / 2) * Math.cos(a) + (h / 2) * Math.sin(a)
        const y = cy - (w / 2) * Math.sin(a) - (h / 2) * Math.cos(a)
        if (o.tiled && (x < -w * 1.5 || x > W + w || y < -w || y > H + h)) continue
        if (img) page.drawImage(img.emb, { x, y, width: w, height: h, rotate: degrees(o.angle), opacity: o.opacity })
        else if (textPic) page.drawImage(textPic.emb, { x, y, width: w, height: h, rotate: degrees(o.angle), opacity: o.opacity })
        else page.drawText(o.text!, { x, y, size: o.size, font, color: col(o.color), rotate: degrees(o.angle), opacity: o.opacity })
      }
    })
  })
  return doc.save({ useObjectStreams: true })
}

export { PDFName }
