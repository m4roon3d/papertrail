import { createWorker, OEM, type Worker } from 'tesseract.js'
import { get, set, del } from 'idb-keyval'
import {
  PDFDocument, PDFHexString, PDFString, PDFArray, PDFRef, PDFName,
  beginText, endText, setFontAndSize, setTextRenderingMode, TextRenderingMode, setCharacterSqueeze, setTextMatrix, showText
} from 'pdf-lib'
import { mu } from './mu'
import { isNative } from './platform'
import { isolate, inView } from './marks'

/** Languages papertrail can read. English ships with the app; the rest download once, then work offline. */
export const LANGS: { code: string; name: string; native: string }[] = [
  { code: 'eng', name: 'English', native: 'English' },
  { code: 'hin', name: 'Hindi', native: 'हिन्दी' },
  { code: 'kan', name: 'Kannada', native: 'ಕನ್ನಡ' },
  { code: 'tam', name: 'Tamil', native: 'தமிழ்' },
  { code: 'tel', name: 'Telugu', native: 'తెలుగు' },
  { code: 'mal', name: 'Malayalam', native: 'മലയാളം' },
  { code: 'mar', name: 'Marathi', native: 'मराठी' },
  { code: 'ben', name: 'Bengali', native: 'বাংলা' },
  { code: 'guj', name: 'Gujarati', native: 'ગુજરાતી' },
  { code: 'pan', name: 'Punjabi', native: 'ਪੰਜਾਬੀ' },
  { code: 'ori', name: 'Odia', native: 'ଓଡ଼ିଆ' },
  { code: 'urd', name: 'Urdu', native: 'اردو' },
  { code: 'san', name: 'Sanskrit', native: 'संस्कृतम्' }
]

const base = () => new URL('ocr/', document.baseURI).href
// The reader looks for language data in this browser store before downloading anything,
// so papertrail puts it there itself: English from the app, others downloaded once.
const CACHE = 'papertrail-ocr'
const KEY = (l: string) => `${CACHE}/${l}.traineddata`

export async function removeLang(code: string) { if (code !== 'eng') await del(KEY(code)).catch(() => {}) }

export async function hasLang(code: string) {
  return code === 'eng' || !!(await get(KEY(code)).catch(() => null))
}

async function ensureLang(code: string, onProgress?: (msg: string) => void) {
  if (await get(KEY(code)).catch(() => null)) return
  let url = base() + 'lang/eng.traineddata.gz'
  if (code !== 'eng') {
    onProgress?.(`Downloading ${LANGS.find(l => l.code === code)?.name ?? code} (one time only)…`)
    // the website hosts every language; the Android app keeps only English inside to stay small
    url = (isNative ? 'https://m4roon3d.github.io/papertrail/ocr/' : base()) + `lang/${code}.traineddata.gz`
  }
  const r = await fetch(url).catch(() => null)
  if (!r?.ok) throw new Error(code === 'eng' ? 'the English reading data is missing' : 'the language couldn’t be downloaded. Check your internet connection and try again')
  await set(KEY(code), new Uint8Array(await r.arrayBuffer()))
}

let worker: Promise<Worker> | null = null
let workerLangs = ''
async function getWorker(langs: string[], onProgress?: (msg: string) => void) {
  const key = langs.join('+')
  if (worker && workerLangs === key) return worker
  if (worker) (await worker).terminate()
  workerLangs = key
  worker = (async () => {
    for (const l of langs) await ensureLang(l, onProgress)
    onProgress?.('Starting the text reader…')
    return createWorker(langs, OEM.LSTM_ONLY, { workerPath: base() + 'worker.min.js', corePath: base(), cachePath: CACHE, cacheMethod: 'readOnly', langPath: base() + 'lang', gzip: true, workerBlobURL: false } as any)
  })()
  worker.catch(() => { worker = null; workerLangs = '' })
  return worker
}

export async function stopOcr() { if (worker) { (await worker).terminate(); worker = null; workerLangs = '' } }

/**
 * A font with no shapes, where each character code is its own Unicode value.
 * Text written with it is invisible but searchable and copyable in any script, like the layer scanners add.
 */
/** The smallest TrueType font that works: two empty glyphs, half an em wide. */
function emptyTrueType(): Uint8Array {
  const tables: [string, number[]][] = []
  const u16 = (v: number) => [(v >> 8) & 255, v & 255], u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]
  tables.push(['glyf', []])
  tables.push(['head', [...u32(0x10000), ...u32(0x10000), ...u32(0), ...u32(0x5f0f3cf5), ...u16(11), ...u16(1000), ...Array(16).fill(0), ...u16(0), ...u16(0), ...u16(500), ...u16(1000), ...u16(0), ...u16(8), ...u16(2), ...u16(0), ...u16(0)]])
  tables.push(['hhea', [...u32(0x10000), ...u16(1000), ...u16(0), ...u16(0), ...u16(500), ...u16(0), ...u16(0), ...u16(0), ...u16(1), ...u16(0), ...u16(0), ...Array(8).fill(0), ...u16(0), ...u16(2)]])
  tables.push(['hmtx', [...u16(500), ...u16(0), ...u16(500), ...u16(0)]])
  tables.push(['loca', [...u16(0), ...u16(0), ...u16(0)]])
  tables.push(['maxp', [...u32(0x10000), ...u16(2), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u16(2), ...Array(16).fill(0)]])
  const sum = (b: number[]) => { let s = 0; for (let i = 0; i < b.length; i += 4) s = (s + ((b[i] << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0))) >>> 0; return s }
  const n = tables.length
  const head = [...u32(0x10000), ...u16(n), ...u16(64), ...u16(2), ...u16(n * 16 - 64)]
  let off = 12 + n * 16
  const dir: number[] = [], body: number[] = []
  for (const [tag, data] of tables) {
    dir.push(...[...tag].map(c => c.charCodeAt(0)), ...u32(sum(data)), ...u32(off), ...u32(data.length))
    const padded = [...data, ...Array((4 - (data.length % 4)) % 4).fill(0)]
    body.push(...padded); off += padded.length
  }
  const all = [...head, ...dir, ...body]
  const adj = (0xb1b0afba - sum(all)) >>> 0
  const hp = 12 + n * 16 + tables[0][1].length + 8 // head comes right after the empty glyf table
  all.splice(hp, 4, ...u32(adj))
  return new Uint8Array(all)
}

function glyphlessFont(doc: PDFDocument): PDFRef {
  const ctx = doc.context
  const fontFile = ctx.register(ctx.flateStream(emptyTrueType(), { Length1: 0 }))
  ;(ctx.lookup(fontFile) as any).dict.set(PDFName.of('Length1'), ctx.obj(emptyTrueType().length))
  const gidMap = ctx.register(ctx.flateStream(new Uint8Array(65536 * 2).map((_, i) => (i % 2 ? 1 : 0))))
  const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfrange <0000> <FFFF> <0000> endbfrange endcmap CMapName currentdict /CMap defineresource pop end end`
  const toUnicode = ctx.register(ctx.flateStream(cmap))
  const descriptor = ctx.register(ctx.obj({ Type: 'FontDescriptor', FontName: 'GlyphLessFont', Flags: 5, FontBBox: [0, 0, 500, 1000], ItalicAngle: 0, Ascent: 1000, Descent: 0, CapHeight: 1000, StemV: 80, FontFile2: fontFile }))
  const cid = ctx.register(ctx.obj({
    Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'GlyphLessFont',
    CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
    FontDescriptor: descriptor, DW: 500, CIDToGIDMap: gidMap
  }))
  return ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'GlyphLessFont', Encoding: 'Identity-H', DescendantFonts: ctx.obj([cid]) as PDFArray, ToUnicode: toUnicode }))
}

function utf16(text: string): PDFHexString {
  let h = ''
  for (let i = 0; i < text.length; i++) h += text.charCodeAt(i).toString(16).padStart(4, '0')
  return PDFHexString.of(h)
}

interface Word { text: string; bbox: { x0: number; y0: number; x1: number; y1: number } }
interface Line { words: Word[]; bbox: { x0: number; y0: number; x1: number; y1: number }; baseline?: { y0: number; y1: number } }

export interface OcrResult { bytes: Uint8Array; read: number; skipped: number; words: number }

/** Add an invisible, searchable text layer to scanned pages. The pages themselves are not changed. */
export async function ocrPdf(
  bytes: Uint8Array, langs: string[], opts: { force?: boolean; pages?: Set<number> } = {},
  progress?: (done: number, total: number, msg?: string) => void, cancelled?: () => boolean
): Promise<OcrResult> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true })
  const pages = doc.getPages()
  const todo = pages.map((_, i) => i).filter(i => !opts.pages || opts.pages.has(i))
  const w = await getWorker(langs, m => progress?.(0, todo.length, m))
  let fontRef: PDFRef | null = null
  let read = 0, skipped = 0, words = 0
  for (let k = 0; k < todo.length; k++) {
    if (cancelled?.()) throw new Error('Stopped')
    const i = todo[k]
    progress?.(k, todo.length, `Reading page ${i + 1}…`)
    const r = await mu.renderPage(bytes, i, 300, !!opts.force)
    if (r.skip || !r.png) { skipped++; continue }
    const res: any = await w.recognize(new Blob([r.png as BlobPart], { type: 'image/png' }), {}, { blocks: true, text: false })
    const lines: Line[] = []
    for (const b of res.data.blocks ?? []) for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) lines.push(l)
    if (!lines.length) { read++; continue }
    fontRef ??= glyphlessFont(doc)
    const page = pages[i]
    const key = page.node.newFontDictionary('PTOcr', fontRef)
    isolate(doc, page)
    const s = r.scale!
    inView(doc, page, (_W, H) => {
      const ops: any[] = [beginText(), setTextRenderingMode(TextRenderingMode.Invisible)]
      for (const l of lines) {
        const lh = (l.bbox.y1 - l.bbox.y0) / s
        const size = Math.max(2, lh * 0.8)
        const baseY = l.baseline && Number.isFinite(l.baseline.y0) ? ((l.baseline.y0 + l.baseline.y1) / 2) / s : (l.bbox.y1 / s) - lh * 0.2
        for (const wd of l.words ?? []) {
          const t = (wd.text || '').trim()
          if (!t) continue
          const x = wd.bbox.x0 / s, ww = (wd.bbox.x1 - wd.bbox.x0) / s
          // every code takes half an em, so stretch to the word's real width; add a space so words stay apart when copied
          const units = t.length + 1
          const tz = Math.max(1, (ww / (units * 0.5 * size)) * 100 * (units / t.length))
          ops.push(setFontAndSize(key, size), setCharacterSqueeze(tz), setTextMatrix(1, 0, 0, 1, x, H - baseY), showText(utf16(t + ' ')))
          words++
        }
      }
      ops.push(endText())
      page.pushOperators(...ops)
    })
    read++
  }
  progress?.(todo.length, todo.length)
  const out = await doc.save({ useObjectStreams: true })
  return { bytes: out, read, skipped, words }
}

