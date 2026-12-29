/// <reference lib="webworker" />
import * as mupdf from 'mupdf'

import { findHits, masked, type Kind } from './sensitive'

type Msg = { id: number; op: string; args: any }
type R = [number, number, number, number]

interface Line { text: string; boxes: R[] }
/** Each line of text on a page, with one box per character, in page space. */
function pageLines(page: mupdf.Page): Line[] {
  const lines: Line[] = []
  let cur: Line | null = null
  page.toStructuredText('preserve-whitespace').walk({
    beginLine() { cur = { text: '', boxes: [] } },
    onChar(c: string, _o: any, _f: any, _s: number, q: number[]) {
      if (!cur) return
      const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]]
      for (const ch of c) { cur.text += ch; cur.boxes.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]) }
    },
    endLine() { if (cur && cur.text.trim()) lines.push(cur); cur = null }
  } as any)
  return lines
}

/** Merge the boxes of characters start..end into one rectangle per run. */
function runRect(boxes: R[], start: number, end: number): R | null {
  const bs = boxes.slice(start, end)
  if (!bs.length) return null
  return [Math.min(...bs.map(b => b[0])), Math.min(...bs.map(b => b[1])), Math.max(...bs.map(b => b[2])), Math.max(...bs.map(b => b[3]))]
}

function scanSensitive(doc: mupdf.PDFDocument, kinds: Set<Kind>, words: string[], mask: boolean) {
  const out: { page: number; kind: Kind; preview: string; rect: R }[] = []
  let textless = 0
  const n = doc.countPages()
  for (let i = 0; i < n; i++) {
    const page = doc.loadPage(i)
    const lines = pageLines(page)
    if (!lines.length) textless++
    for (const l of lines) {
      for (const h of findHits(l.text, kinds, words)) {
        const end = mask ? h.keep : h.end
        const r = runRect(l.boxes, h.start, end)
        if (!r) continue
        // stop just short of the first character that stays visible
        if (end < h.end && l.boxes[end] && end > h.start) {
          const a = l.boxes[end - 1], n = l.boxes[end]
          const dx = (n[0] + n[2]) / 2 - (a[0] + a[2]) / 2, dy = (n[1] + n[3]) / 2 - (a[1] + a[3]) / 2
          if (Math.abs(dx) >= Math.abs(dy)) { if (dx > 0) r[2] = Math.min(r[2], n[0] - 0.2); else r[0] = Math.max(r[0], n[2] + 0.2) }
          else { if (dy > 0) r[3] = Math.min(r[3], n[1] - 0.2); else r[1] = Math.max(r[1], n[3] + 0.2) }
        }
        out.push({ page: i, kind: h.kind, preview: masked(l.text.slice(h.start, h.end), mask ? h.keep - h.start : h.end - h.start), rect: r })
      }
    }
  }
  return { hits: out, textless, pages: n }
}

function applyRects(doc: mupdf.PDFDocument, perPage: Map<number, R[]>) {
  for (const [i, rects] of perPage) {
    const page = doc.loadPage(i) as mupdf.PDFPage
    for (const r of rects) {
      const a = page.createAnnotation('Redact')
      a.setRect(r)
    }
    page.applyRedactions(true, mupdf.PDFPage.REDACT_IMAGE_PIXELS, mupdf.PDFPage.REDACT_LINE_ART_REMOVE_IF_COVERED, mupdf.PDFPage.REDACT_TEXT_REMOVE)
  }
}

function bytesOf(buf: mupdf.Buffer): Uint8Array {
  return buf.asUint8Array().slice()
}

function open(bytes: Uint8Array): mupdf.PDFDocument {
  const d = mupdf.Document.openDocument(bytes, 'application/pdf')
  const pdf = d.asPDF()
  if (!pdf) throw new Error('Not a PDF')
  return pdf
}

function permissions(l: any): number {
  let p = 0xfffffffc
  if (l.noPrint) p &= ~(4 | 2048)
  if (l.noCopy) p &= ~16
  if (l.noEdit) p &= ~(8 | 32 | 1024)
  return p | 0
}

function writeOpts(base: string, extra: string[] = []) {
  return [base, ...extra].filter(Boolean).join(',')
}

async function recompressImages(doc: mupdf.PDFDocument, maxPx: number, quality: number, gray: boolean) {
  const n = doc.countObjects()
  const smasks = new Set<number>()
  const images: number[] = []
  for (let i = 1; i < n; i++) {
    let o: mupdf.PDFObject
    try { o = doc.newIndirect(i).resolve() } catch { continue }
    if (!o.isStream() || !o.isDictionary()) continue
    if (o.get('Subtype').toString() !== '/Image') continue
    const sm = o.get('SMask')
    if (sm.isIndirect()) smasks.add(sm.asIndirect())
    images.push(i)
  }
  let changed = 0
  for (const num of images) {
    if (smasks.has(num)) continue
    const ref = doc.newIndirect(num)
    const o = ref.resolve()
    if (o.get('ImageMask').isBoolean() && o.get('ImageMask').asBoolean()) continue
    const bpc = o.get('BitsPerComponent')
    if (bpc.isNumber() && bpc.asNumber() === 1) continue // fax-style scans are already tiny
    let raw: Uint8Array
    try { raw = o.readRawStream().asUint8Array() } catch { continue }
    if (raw.length < 12_000) continue
    let img: mupdf.Image
    try { img = doc.loadImage(ref) } catch { continue }
    const w = img.getWidth(), h = img.getHeight()
    const scale = Math.min(1, maxPx / Math.max(w, h))
    const tw = Math.max(1, Math.round(w * scale)), th = Math.max(1, Math.round(h * scale))
    let pix: mupdf.Pixmap
    try {
      pix = img.toPixmap()
      const cs = gray ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB
      const pc = pix.getColorSpace()
      if (!pc || pix.getNumberOfComponents() - pix.getAlpha() !== cs.getNumberOfComponents() || pix.getAlpha()) {
        pix = pix.convertToColorSpace(cs, false)
      }
    } catch { continue }
    const nc = pix.getNumberOfComponents()
    const src = pix.getPixels()
    const pw = pix.getWidth(), ph = pix.getHeight()
    const rgba = new Uint8ClampedArray(pw * ph * 4)
    for (let i = 0, j = 0; i < pw * ph; i++, j += nc) {
      const r = src[j], g = nc >= 3 ? src[j + 1] : r, b = nc >= 3 ? src[j + 2] : r
      rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = 255
    }
    const bmp = await createImageBitmap(new ImageData(rgba, pw, ph), { resizeWidth: tw, resizeHeight: th, resizeQuality: 'high' })
    const c = new OffscreenCanvas(tw, th)
    const ctx = c.getContext('2d')!
    ctx.drawImage(bmp, 0, 0)
    bmp.close()
    let jpeg = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer())
    let isGray = gray
    if (gray) {
      // re-encode as a true 1-channel JPEG via mupdf for smaller files
      try {
        const data = ctx.getImageData(0, 0, tw, th).data
        const gp = new mupdf.Pixmap(mupdf.ColorSpace.DeviceGray, [0, 0, tw, th], false)
        const gpx = gp.getPixels()
        for (let i = 0; i < tw * th; i++) gpx[i] = data[i * 4]
        jpeg = gp.asJPEG(Math.round(quality * 100)).slice()
      } catch { isGray = false }
    }
    if (jpeg.length >= raw.length * 0.92) continue
    o.writeRawStream(jpeg)
    o.put('Filter', doc.newName('DCTDecode'))
    o.delete('DecodeParms')
    o.delete('Decode')
    o.put('Width', tw)
    o.put('Height', th)
    o.put('BitsPerComponent', 8)
    o.put('ColorSpace', doc.newName(isGray ? 'DeviceGray' : 'DeviceRGB'))
    const mask = o.get('Mask')
    if (mask.isArray()) o.delete('Mask')
    changed++
  }
  return changed
}

function stripInfo(doc: mupdf.PDFDocument) {
  const t = doc.getTrailer()
  t.delete('Info')
  const root = t.get('Root')
  try { root.delete('Metadata') } catch { /* ignore */ }
}

function save(doc: mupdf.PDFDocument, extra: string[] = []): Uint8Array {
  const a = bytesOf(doc.saveToBuffer(writeOpts('garbage=4,compress,compress-fonts,compress-images,clean', ['objstms', ...extra])))
  return a
}

async function flattenToImages(bytes: Uint8Array, dpi: number, quality: number, gray: boolean): Promise<Uint8Array> {
  const src = open(bytes)
  const out = new mupdf.PDFDocument()
  const n = src.countPages()
  for (let i = 0; i < n; i++) {
    const page = src.loadPage(i)
    const b = page.getBounds()
    const W = b[2] - b[0], H = b[3] - b[1]
    const cs = gray ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB
    const pix = page.toPixmap(mupdf.Matrix.scale(dpi / 72, dpi / 72), cs, false, true)
    const img = new mupdf.Image(pix.asJPEG(Math.round(quality * 100)))
    const res = out.newDictionary()
    const xo = out.newDictionary()
    xo.put('I0', out.addImage(img))
    res.put('XObject', xo)
    const contents = `q ${W.toFixed(2)} 0 0 ${H.toFixed(2)} 0 0 cm /I0 Do Q`
    const pageObj = out.addPage([0, 0, W, H], 0, res, contents)
    out.insertPage(-1, pageObj)
  }
  return bytesOf(out.saveToBuffer('garbage=4,compress'))
}

const ops: Record<string, (a: any) => any> = {
  unlock({ bytes, password }) {
    const d = mupdf.Document.openDocument(bytes, 'application/pdf')
    if (d.needsPassword() && !d.authenticatePassword(password)) return { ok: false }
    const pdf = d.asPDF()!
    return { ok: true, bytes: bytesOf(pdf.saveToBuffer('encrypt=none')) }
  },
  lock({ bytes, lock }) {
    const doc = open(bytes)
    const opts = ['encrypt=aes-256', `user-password=${lock.user}`, `owner-password=${lock.owner || lock.user}`, `permissions=${permissions(lock)}`]
    return bytesOf(doc.saveToBuffer(opts.join(',')))
  },
  async compress({ bytes, maxPx, quality, gray, strip }) {
    const doc = open(bytes)
    await recompressImages(doc, maxPx, quality, gray)
    if (strip) stripInfo(doc)
    const a = save(doc)
    return a.length < bytes.length ? a : bytes
  },
  flatten({ bytes, dpi, quality, gray }) {
    return flattenToImages(bytes, dpi, quality, gray)
  },
  /** rects are in view points from the page's top-left corner */
  redact({ bytes, pages }: { bytes: Uint8Array; pages: { index: number; rects: R[] }[] }) {
    const doc = open(bytes)
    const map = new Map<number, R[]>()
    for (const p of pages) {
      const b = doc.loadPage(p.index).getBounds()
      map.set(p.index, p.rects.map(r => [b[0] + r[0], b[1] + r[1], b[0] + r[2], b[1] + r[3]] as R))
    }
    applyRects(doc, map)
    return bytesOf(doc.saveToBuffer('garbage=4,compress,objstms'))
  },
  findSensitive({ bytes, kinds, words, mask }) {
    const doc = open(bytes)
    const r = scanSensitive(doc, new Set(kinds), words, mask)
    return { hits: r.hits.map(h => ({ page: h.page, kind: h.kind, preview: h.preview })), textless: r.textless, pages: r.pages }
  },
  redactSensitive({ bytes, kinds, words, mask }) {
    const doc = open(bytes)
    const r = scanSensitive(doc, new Set(kinds), words, mask)
    const map = new Map<number, R[]>()
    for (const h of r.hits) map.set(h.page, [...(map.get(h.page) ?? []), h.rect])
    applyRects(doc, map)
    return { bytes: bytesOf(doc.saveToBuffer('garbage=4,compress,objstms')), count: r.hits.length }
  },
  /** A page as a PNG for text reading, plus its size in view points. Skips pages that already have text unless forced. */
  renderPage({ bytes, index, dpi, force }) {
    const doc = open(bytes)
    const page = doc.loadPage(index)
    const b = page.getBounds()
    const W = b[2] - b[0], H = b[3] - b[1]
    if (!force) {
      const t = page.toStructuredText('preserve-whitespace').asText().replace(/\s+/g, '')
      if (t.length > 20) return { skip: true, W, H }
    }
    const scale = Math.min(dpi / 72, 3600 / Math.max(W, H))
    const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true)
    return { png: pix.asPNG().slice(), W, H, scale, pages: doc.countPages() }
  },
  /** Text blocks with font styles, and pictures, for PDF to Word. */
  structure({ bytes }) {
    const doc = open(bytes)
    const out: any[] = []
    const n = doc.countPages()
    for (let i = 0; i < n; i++) {
      const page = doc.loadPage(i)
      const b = page.getBounds()
      const blocks: any[] = []
      let block: any = null, line: any = null, span: any = null
      page.toStructuredText('preserve-whitespace,preserve-images').walk({
        onImageBlock(bbox: R, _t: any, image: mupdf.Image) {
          try {
            const w = bbox[2] - bbox[0], h = bbox[3] - bbox[1]
            if (w < 8 || h < 8) return
            let pix = image.toPixmap()
            if (pix.getAlpha() || (pix.getNumberOfComponents() !== 3 && pix.getNumberOfComponents() !== 1)) pix = pix.convertToColorSpace(mupdf.ColorSpace.DeviceRGB, false)
            const big = Math.max(pix.getWidth(), pix.getHeight())
            const png = big > 2000 ? null : pix.asPNG().slice()
            const jpg = png ? null : pix.asJPEG(80).slice()
            blocks.push({ type: 'image', bbox, data: png || jpg, kind: png ? 'png' : 'jpg' })
          } catch { /* skip pictures that can't be read */ }
        },
        beginTextBlock(bbox: R) { block = { type: 'text', bbox, lines: [] } },
        beginLine(bbox: R) { line = { bbox, spans: [] }; span = null },
        onChar(c: string, _o: any, font: mupdf.Font, size: number) {
          const bold = font.isBold() || /bold|black|heavy|semibold/i.test(font.getName())
          const italic = font.isItalic() || /italic|oblique/i.test(font.getName())
          const sz = Math.round(size * 2) / 2
          if (!span || span.bold !== bold || span.italic !== italic || span.size !== sz) { span = { text: '', bold, italic, size: sz }; line.spans.push(span) }
          span.text += c
        },
        endLine() { if (line && line.spans.some((s: any) => s.text.trim())) block.lines.push(line); line = null },
        endTextBlock() { if (block?.lines.length) blocks.push(block); block = null }
      } as any)
      out.push({ W: b[2] - b[0], H: b[3] - b[1], blocks })
    }
    return out
  },
  /** Every word with its box, page by page, for comparing two versions. */
  words({ bytes }) {
    const doc = open(bytes)
    const out: { W: number; H: number; words: { t: string; r: R }[] }[] = []
    const n = doc.countPages()
    for (let i = 0; i < n; i++) {
      const page = doc.loadPage(i)
      const b = page.getBounds()
      const words: { t: string; r: R }[] = []
      for (const l of pageLines(page)) {
        let cur = '', boxes: R[] = []
        const flush = () => { if (cur) words.push({ t: cur, r: runRect(boxes, 0, boxes.length)!.map((v, k) => v - (k % 2 ? b[1] : b[0])) as R }); cur = ''; boxes = [] }
        for (let k = 0; k < l.text.length; k++) {
          if (/\s/.test(l.text[k])) flush(); else { cur += l.text[k]; boxes.push(l.boxes[k]) }
        }
        flush()
      }
      out.push({ W: b[2] - b[0], H: b[3] - b[1], words })
    }
    return out
  },
  /** All text, page by page, for checks and for PDF to text. */
  text({ bytes }) {
    const doc = open(bytes)
    const n = doc.countPages()
    const pages: string[] = []
    for (let i = 0; i < n; i++) pages.push(doc.loadPage(i).toStructuredText('preserve-whitespace').asText())
    return pages
  },
  strip({ bytes }) {
    const doc = open(bytes)
    stripInfo(doc)
    return save(doc)
  },
  warp({ rgba, w, h, points, ow, oh }) {
    const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], false)
    const px = pix.getPixels()
    for (let i = 0, j = 0; i < w * h; i++, j += 3) { px[j] = rgba[i * 4]; px[j + 1] = rgba[i * 4 + 1]; px[j + 2] = rgba[i * 4 + 2] }
    const out = pix.warp(points, ow, oh)
    const op = out.getPixels()
    const W = out.getWidth(), H = out.getHeight(), nc = out.getNumberOfComponents()
    const res = new Uint8ClampedArray(W * H * 4)
    for (let i = 0, j = 0; i < W * H; i++, j += nc) { res[i * 4] = op[j]; res[i * 4 + 1] = op[j + 1]; res[i * 4 + 2] = op[j + 2]; res[i * 4 + 3] = 255 }
    return { rgba: res, w: W, h: H }
  }
}

self.onmessage = async (e: MessageEvent<Msg>) => {
  const { id, op, args } = e.data
  try {
    const result = await ops[op](args)
    const transfer: Transferable[] = []
    if (result instanceof Uint8Array) transfer.push(result.buffer)
    else if (result?.bytes instanceof Uint8Array) transfer.push(result.bytes.buffer)
    else if (result?.rgba) transfer.push(result.rgba.buffer)
    ;(self as any).postMessage({ id, result }, transfer)
  } catch (err: any) {
    ;(self as any).postMessage({ id, error: String(err?.message || err) })
  }
}

// The engine loads before this line runs, so tell the page it can send work now.
;(self as any).postMessage({ ready: true })
