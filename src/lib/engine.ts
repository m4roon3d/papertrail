import { PDFDocument, degrees } from 'pdf-lib'
import type { Page, Source } from './types'

export const PAPER = {
  a4: [595.28, 841.89],
  letter: [612, 792]
} as const
export type PaperChoice = 'a4' | 'letter' | 'fit'

const libCache = new WeakMap<Uint8Array, Promise<PDFDocument>>()
function lib(bytes: Uint8Array) {
  let p = libCache.get(bytes)
  if (!p) { p = PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }); libCache.set(bytes, p) }
  return p
}

/** True when the page list is exactly one source, untouched, so its bytes can be reused as they are. */
export function isPristine(pages: Page[], sources: Record<string, Source>): Source | null {
  if (!pages.length) return null
  const s = sources[pages[0].src]
  if (!s || pages.length !== s.count) return null
  return pages.every((p, i) => p.src === s.id && p.index === i && p.rot === 0) ? s : null
}

export async function assemble(pages: Page[], sources: Record<string, Source>, title?: string): Promise<Uint8Array> {
  const pristine = isPristine(pages, sources)
  if (pristine) return pristine.bytes
  const out = await PDFDocument.create()
  // copy in runs per source to keep shared resources together
  let i = 0
  while (i < pages.length) {
    const src = pages[i].src
    let j = i
    while (j < pages.length && pages[j].src === src) j++
    const run = pages.slice(i, j)
    const doc = await lib(sources[src].bytes)
    const copied = await out.copyPages(doc, run.map(p => p.index))
    copied.forEach((pg, k) => {
      const extra = run[k].rot
      if (extra) pg.setRotation(degrees((pg.getRotation().angle + extra) % 360))
      out.addPage(pg)
    })
    i = j
  }
  if (title) out.setTitle(title)
  out.setProducer('papertrail')
  out.setCreator('papertrail')
  return out.save({ useObjectStreams: true })
}

export interface PreparedImage { bytes: Uint8Array; kind: 'jpg' | 'png'; w: number; h: number }

/** Decode any image (EXIF-rotated, HEIC, WebP...) to a JPEG or PNG that pdf-lib can embed. */
export async function prepareImage(file: Blob, maxSide = 4200): Promise<PreparedImage> {
  let blob = file
  if (/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test((file as File).name || '')) {
    const { default: heic2any } = await import('heic2any')
    blob = (await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 })) as Blob
  }
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' } as any)
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s)
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d')!
  const png = blob.type === 'image/png' || blob.type === 'image/gif'
  if (!png) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h) }
  ctx.drawImage(bmp, 0, 0, w, h)
  bmp.close()
  const out: Blob = await new Promise(r => c.toBlob(b => r(b!), png ? 'image/png' : 'image/jpeg', 0.9))
  c.width = c.height = 0
  return { bytes: new Uint8Array(await out.arrayBuffer()), kind: png ? 'png' : 'jpg', w, h }
}

export async function imagesToPdf(images: PreparedImage[], paper: PaperChoice, margin: number): Promise<Uint8Array> {
  const out = await PDFDocument.create()
  for (const im of images) {
    const emb = im.kind === 'png' ? await out.embedPng(im.bytes) : await out.embedJpg(im.bytes)
    let pw: number, ph: number
    if (paper === 'fit') {
      // keep photos at a sensible physical size: long side 11.7in (A4)
      const s = 842 / Math.max(im.w, im.h)
      pw = im.w * s + margin * 2; ph = im.h * s + margin * 2
    } else {
      const [a, b] = PAPER[paper]
      const land = im.w > im.h
      pw = land ? b : a; ph = land ? a : b
    }
    const page = out.addPage([pw, ph])
    const s = Math.min((pw - margin * 2) / im.w, (ph - margin * 2) / im.h)
    const w = im.w * s, h = im.h * s
    page.drawImage(emb, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h })
  }
  out.setProducer('papertrail')
  return out.save({ useObjectStreams: true })
}

export async function blankPdf(w: number, h: number): Promise<Uint8Array> {
  const out = await PDFDocument.create()
  out.addPage([w, h])
  return out.save()
}
