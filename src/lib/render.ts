import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export class NeedsPassword extends Error {
  constructor() { super('This file is locked with a password') }
}

export async function openPdf(bytes: Uint8Array): Promise<{ doc: PDFDocumentProxy; sizes: { w: number; h: number }[] }> {
  const task = pdfjs.getDocument({ data: bytes.slice(), disableAutoFetch: true })
  let doc: PDFDocumentProxy
  try {
    doc = await task.promise
  } catch (e: any) {
    if (e?.name === 'PasswordException') throw new NeedsPassword()
    throw new Error('This file couldn’t be read as a PDF. It may be damaged.')
  }
  const sizes: { w: number; h: number }[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i)
    const v = p.getViewport({ scale: 1 })
    sizes.push({ w: v.width, h: v.height })
  }
  return { doc, sizes }
}

const cache = new Map<string, Promise<string>>()
let active = 0
const queue: (() => void)[] = []
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= 3) await new Promise<void>(r => queue.push(r))
  active++
  try { return await fn() } finally { active--; queue.shift()?.() }
}

/** Render a page to a blob URL, width in CSS px (device pixel ratio applied). */
export function pageImage(doc: PDFDocumentProxy, srcId: string, index: number, width: number): Promise<string> {
  const dpr = Math.min(globalThis.devicePixelRatio || 1, 2.5)
  const px = Math.round(width * dpr / 40) * 40
  const key = `${srcId}:${index}:${px}`
  let hit = cache.get(key)
  if (!hit) {
    hit = slot(async () => {
      const page = await doc.getPage(index + 1)
      const v1 = page.getViewport({ scale: 1 })
      const vp = page.getViewport({ scale: px / v1.width })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(vp.width)
      canvas.height = Math.ceil(vp.height)
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvas, canvasContext: ctx, viewport: vp } as any).promise
      const blob: Blob = await new Promise(r => canvas.toBlob(b => r(b!), 'image/jpeg', 0.86))
      canvas.width = canvas.height = 0
      return URL.createObjectURL(blob)
    })
    cache.set(key, hit)
    hit.catch(() => cache.delete(key))
  }
  return hit
}

/** Render a page to a canvas at a given DPI (for export to images). */
export async function pageCanvas(doc: PDFDocumentProxy, index: number, dpi: number, rot = 0): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(index + 1)
  const vp = page.getViewport({ scale: dpi / 72, rotation: (page.rotate + rot) % 360 })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(vp.width)
  canvas.height = Math.ceil(vp.height)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvas, canvasContext: ctx, viewport: vp } as any).promise
  return canvas
}

/** Rough test for scanned files: no text on the first few pages. */
export async function looksScanned(doc: PDFDocumentProxy): Promise<boolean> {
  const n = Math.min(doc.numPages, 3)
  for (let i = 1; i <= n; i++) {
    const t = await (await doc.getPage(i)).getTextContent()
    if (t.items.some((it: any) => (it.str || '').trim().length > 0)) return false
  }
  return true
}

/** Boxes around the text on a page, in view points (page rotation plus extra turn applied, y down). */
export async function textBoxes(doc: PDFDocumentProxy, index: number, rot = 0): Promise<{ x: number; y: number; w: number; h: number }[]> {
  const page = await doc.getPage(index + 1)
  const vp = page.getViewport({ scale: 1, rotation: (page.rotate + rot) % 360 })
  const tc = await page.getTextContent()
  const out: { x: number; y: number; w: number; h: number }[] = []
  for (const it of tc.items as any[]) {
    if (!it.str || !it.str.trim() || !it.width) continue
    const t = pdfjs.Util.transform(vp.transform, it.transform)
    const fh = Math.hypot(t[2], t[3])
    const ang = Math.atan2(t[1], t[0])
    if (Math.abs(ang) > 0.05 || fh < 1) continue // only text that runs left to right on screen
    const w = it.width * Math.hypot(t[0], t[1]) / Math.hypot(it.transform[0], it.transform[1])
    out.push({ x: t[4], y: t[5] - fh * 0.9, w, h: fh * 1.15 })
  }
  return out
}

export interface TextRun { str: string; x: number; y: number; w: number; h: number }
const textCache = new WeakMap<PDFDocumentProxy, Map<number, Promise<TextRun[]>>>()
/** The page's text runs, placed as fractions of the page (page rotation applied, y down). Cached per document. */
export function pageText(doc: PDFDocumentProxy, index: number): Promise<TextRun[]> {
  let m = textCache.get(doc)
  if (!m) { m = new Map(); textCache.set(doc, m) }
  let hit = m.get(index)
  if (!hit) {
    hit = (async () => {
      const page = await doc.getPage(index + 1)
      const vp = page.getViewport({ scale: 1 })
      const tc = await page.getTextContent()
      const out: TextRun[] = []
      for (const it of tc.items as any[]) {
        if (!it.str || !it.str.trim()) continue
        const t = pdfjs.Util.transform(vp.transform, it.transform)
        const fh = Math.hypot(t[2], t[3])
        const w = (it.width || 0) * Math.hypot(t[0], t[1]) / (Math.hypot(it.transform[0], it.transform[1]) || 1)
        out.push({ str: it.str, x: t[4] / vp.width, y: (t[5] - fh * 0.88) / vp.height, w: w / vp.width, h: (fh * 1.12) / vp.height })
      }
      return out
    })()
    m.set(index, hit)
  }
  return hit
}
