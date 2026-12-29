import {
  PDFDocument, PDFName, PDFDict, PDFArray, PDFStream, PDFString, PDFHexString, PDFNumber, PDFRawStream, PDFObject
} from 'pdf-lib'
import sansUrl from 'pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf?url'
import sansBoldUrl from 'pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf?url'
import sansItalicUrl from 'pdfjs-dist/standard_fonts/LiberationSans-Italic.ttf?url'
import sansBoldItalicUrl from 'pdfjs-dist/standard_fonts/LiberationSans-BoldItalic.ttf?url'
import { mu } from './mu'
import { ocrPdf } from './ocr'

/**
 * Archive copies (PDF/A-2b). The rules: every font inside the file, a colour profile, matching XMP metadata,
 * no JavaScript, no attached files, no encryption, and every mark printable.
 */

/* ---------- a small sRGB colour profile (ICC v2) ---------- */
function srgbProfile(): Uint8Array {
  const enc = new TextEncoder()
  const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]
  const s15 = (v: number) => u32(Math.round(v * 65536) >>> 0)
  const xyz = (x: number, y: number, z: number) => [...enc.encode('XYZ '), 0, 0, 0, 0, ...s15(x), ...s15(y), ...s15(z)]
  const desc = (t: string) => { const a = [...enc.encode(t), 0]; return [...enc.encode('desc'), 0, 0, 0, 0, ...u32(a.length), ...a, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...Array(67).fill(0)] }
  const text = (t: string) => [...enc.encode('text'), 0, 0, 0, 0, ...enc.encode(t), 0]
  const curve = [...enc.encode('curv'), 0, 0, 0, 0, 0, 0, 0, 1, 0x02, 0x33, 0, 0] // gamma 2.2
  const tags: [string, number[]][] = [
    ['desc', desc('sRGB (papertrail)')], ['cprt', text('No copyright, use freely')], ['wtpt', xyz(0.9642, 1, 0.8249)],
    ['rXYZ', xyz(0.4361, 0.2225, 0.0139)], ['gXYZ', xyz(0.3851, 0.7169, 0.0971)], ['bXYZ', xyz(0.1431, 0.0606, 0.7141)],
    ['rTRC', curve], ['gTRC', curve], ['bTRC', curve]
  ]
  let off = 128 + 4 + tags.length * 12
  const table: number[] = [...u32(tags.length)], data: number[] = []
  const seen = new Map<number[], number>()
  for (const [sig, d] of tags) {
    let at = seen.get(d)
    if (at === undefined) { at = off; seen.set(d, at); const pad = [...d, ...Array((4 - (d.length % 4)) % 4).fill(0)]; data.push(...pad); off += pad.length }
    table.push(...enc.encode(sig), ...u32(at), ...u32(d.length))
  }
  const size = 128 + table.length + data.length
  const header = [...u32(size), 0, 0, 0, 0, 0x02, 0x10, 0, 0, ...enc.encode('mntr'), ...enc.encode('RGB '), ...enc.encode('XYZ '),
    0x07, 0xea, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, ...enc.encode('acsp'), ...Array(4).fill(0), 0, 0, 0, 0, ...Array(8).fill(0), ...Array(8).fill(0),
    0, 0, 0, 0, ...s15(0.9642), ...s15(1), ...s15(0.8249), ...Array(4).fill(0), ...Array(16).fill(0), ...Array(28).fill(0)]
  return new Uint8Array([...header.slice(0, 128), ...table, ...data])
}

/* ---------- Helvetica replaced by its metric twin, Liberation Sans ---------- */
interface TT { bytes: Uint8Array; upem: number; advance: (gid: number) => number; gid: (code: number) => number; bbox: number[]; ascent: number; descent: number }
function parseTT(bytes: Uint8Array): TT {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const n = v.getUint16(4)
  const t: Record<string, number> = {}
  for (let i = 0; i < n; i++) t[String.fromCharCode(...bytes.subarray(12 + i * 16, 16 + i * 16))] = v.getUint32(12 + i * 16 + 8)
  const upem = v.getUint16(t.head + 18)
  const bbox = [v.getInt16(t.head + 36), v.getInt16(t.head + 38), v.getInt16(t.head + 40), v.getInt16(t.head + 42)]
  const nh = v.getUint16(t.hhea + 34)
  const ascent = v.getInt16(t.hhea + 4), descent = v.getInt16(t.hhea + 6)
  const advance = (g: number) => v.getUint16(t.hmtx + Math.min(g, nh - 1) * 4)
  // cmap (3,1) format 4
  let sub = 0
  const nt = v.getUint16(t.cmap + 2)
  for (let i = 0; i < nt; i++) { const pid = v.getUint16(t.cmap + 4 + i * 8), eid = v.getUint16(t.cmap + 6 + i * 8); if (pid === 3 && eid === 1) sub = t.cmap + v.getUint32(t.cmap + 8 + i * 8) }
  const segX2 = v.getUint16(sub + 6), ends = sub + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2
  const gid = (c: number) => {
    for (let s = 0; s < segX2; s += 2) {
      if (v.getUint16(ends + s) < c) continue
      const st = v.getUint16(starts + s)
      if (st > c) return 0
      const ro = v.getUint16(ranges + s)
      if (!ro) return (c + v.getInt16(deltas + s)) & 0xffff
      const g = v.getUint16(ranges + s + ro + (c - st) * 2)
      return g ? (g + v.getInt16(deltas + s)) & 0xffff : 0
    }
    return 0
  }
  return { bytes, upem, advance, gid, bbox, ascent, descent }
}

const ttCache = new Map<string, Promise<TT>>()
const loadTT = (url: string) => { let p = ttCache.get(url); if (!p) { p = fetch(url).then(r => r.arrayBuffer()).then(b => parseTT(new Uint8Array(b))); ttCache.set(url, p) } return p }
const HELV: Record<string, [string, boolean, boolean]> = {
  Helvetica: [sansUrl, false, false], 'Helvetica-Bold': [sansBoldUrl, true, false], 'Helvetica-Oblique': [sansItalicUrl, false, true], 'Helvetica-BoldOblique': [sansBoldItalicUrl, true, true],
  Arial: [sansUrl, false, false], 'Arial,Bold': [sansBoldUrl, true, false], 'Arial,Italic': [sansItalicUrl, false, true], 'Arial,BoldItalic': [sansBoldItalicUrl, true, true],
  ArialMT: [sansUrl, false, false], 'Arial-BoldMT': [sansBoldUrl, true, false], 'Arial-ItalicMT': [sansItalicUrl, false, true], 'Arial-BoldItalicMT': [sansBoldItalicUrl, true, true]
}
const cp1252 = new TextDecoder('windows-1252')

function isEmbedded(doc: PDFDocument, font: PDFDict): boolean {
  const sub = font.lookup(PDFName.of('Subtype'))?.toString()
  if (sub === '/Type3') return true
  let desc = font.lookup(PDFName.of('FontDescriptor')) as PDFDict | undefined
  if (sub === '/Type0') {
    const d = (font.lookup(PDFName.of('DescendantFonts')) as PDFArray | undefined)?.lookup(0) as PDFDict | undefined
    desc = d?.lookup(PDFName.of('FontDescriptor')) as PDFDict | undefined
  }
  return !!desc && ['FontFile', 'FontFile2', 'FontFile3'].some(k => desc!.has(PDFName.of(k)))
}

async function embedHelvetica(doc: PDFDocument, font: PDFDict, base: string) {
  const [url, bold, italic] = HELV[base]
  const tt = await loadTT(url)
  const ctx = doc.context
  const k = 1000 / tt.upem
  const widths: number[] = []
  for (let c = 32; c <= 255; c++) widths.push(Math.round(tt.advance(tt.gid(cp1252.decode(new Uint8Array([c])).charCodeAt(0))) * k))
  const file = ctx.register(ctx.flateStream(tt.bytes, { Length1: tt.bytes.length }))
  const desc = ctx.register(ctx.obj({
    Type: 'FontDescriptor', FontName: base.replace(/[^A-Za-z0-9-]/g, ''), Flags: 32 | (italic ? 64 : 0) | (bold ? 262144 : 0),
    FontBBox: tt.bbox.map(x => Math.round(x * k)), ItalicAngle: italic ? -12 : 0, Ascent: Math.round(tt.ascent * k), Descent: Math.round(tt.descent * k),
    CapHeight: 716, StemV: bold ? 120 : 80, FontFile2: file
  }))
  font.set(PDFName.of('Subtype'), PDFName.of('TrueType'))
  font.set(PDFName.of('BaseFont'), PDFName.of(base.replace(/[^A-Za-z0-9-]/g, '')))
  font.set(PDFName.of('FirstChar'), PDFNumber.of(32))
  font.set(PDFName.of('LastChar'), PDFNumber.of(255))
  font.set(PDFName.of('Widths'), ctx.obj(widths))
  font.set(PDFName.of('FontDescriptor'), desc)
  const encName = font.lookup(PDFName.of('Encoding'))
  if (!encName || encName instanceof PDFDict || !['/WinAnsiEncoding', '/MacRomanEncoding'].includes(encName.toString())) font.set(PDFName.of('Encoding'), PDFName.of('WinAnsiEncoding'))
}

/** Fonts a page draws with, including inside its forms and annotations. */
function pageFonts(page: PDFDict, seen = new Set<PDFObject>()): PDFDict[] {
  const out: PDFDict[] = []
  const walkRes = (res: PDFDict | undefined, depth: number) => {
    if (!res || depth > 6 || seen.has(res)) return
    seen.add(res)
    const fonts = res.lookup(PDFName.of('Font'))
    if (fonts instanceof PDFDict) for (const [, f] of fonts.entries()) { const d = page.context.lookup(f); if (d instanceof PDFDict) out.push(d) }
    const xo = res.lookup(PDFName.of('XObject'))
    if (xo instanceof PDFDict) for (const [, r] of xo.entries()) { const s = page.context.lookup(r); if (s instanceof PDFStream) walkRes(s.dict.lookup(PDFName.of('Resources')) as PDFDict | undefined, depth + 1) }
  }
  walkRes(page.lookup(PDFName.of('Resources')) as PDFDict | undefined, 0)
  const annots = page.lookup(PDFName.of('Annots'))
  if (annots instanceof PDFArray) for (const a of annots.asArray()) {
    const d = page.context.lookup(a)
    const ap = d instanceof PDFDict ? d.lookup(PDFName.of('AP')) : undefined
    if (ap instanceof PDFDict) for (const [, s] of ap.entries()) {
      const st = page.context.lookup(s)
      const list = st instanceof PDFStream ? [st] : st instanceof PDFDict ? st.values().map(x => page.context.lookup(x)).filter((x): x is PDFStream => x instanceof PDFStream) : []
      for (const x of list) walkRes(x.dict.lookup(PDFName.of('Resources')) as PDFDict | undefined, 1)
    }
  }
  return out
}

const pdfDate = (d: Date) => `D:${d.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`
const xmpEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export interface PdfAResult { bytes: Uint8Array; pictured: number[]; notes: string[] }

export async function toPdfA(input: Uint8Array, title: string, progress?: (msg: string) => void): Promise<PdfAResult> {
  let bytes = input
  const notes: string[] = []
  // 1. which pages use fonts that aren't in the file and can't be swapped for an embedded twin
  progress?.('Checking fonts…')
  let doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const bad: number[] = []
  doc.getPages().forEach((p, i) => {
    for (const f of pageFonts(p.node)) {
      if (isEmbedded(doc, f)) continue
      const base = f.lookup(PDFName.of('BaseFont'))?.toString().slice(1) ?? ''
      if (!(base.replace(/^[A-Z]{6}\+/, '') in HELV) || f.lookup(PDFName.of('Subtype'))?.toString() === '/Type0') { bad.push(i); break }
    }
  })
  // 2. those pages become pictures, then their words are read back in so they stay searchable
  if (bad.length) {
    progress?.(`Turning ${bad.length} ${bad.length === 1 ? 'page' : 'pages'} into pictures…`)
    const out = await PDFDocument.create()
    const src = doc
    for (let i = 0; i < src.getPageCount(); i++) {
      if (!bad.includes(i)) { const [p] = await out.copyPages(src, [i]); out.addPage(p); continue }
      const r = await mu.renderPage(bytes, i, 200, true)
      const img = await out.embedPng(r.png!)
      const pg = out.addPage([r.W, r.H])
      pg.drawImage(img, { x: 0, y: 0, width: r.W, height: r.H })
    }
    bytes = await out.save()
    bytes = (await ocrPdf(bytes, ['eng'], { pages: new Set(bad), force: true }, (_d, _t, m) => m && progress?.(m))).bytes
    notes.push(`${bad.length} ${bad.length === 1 ? 'page uses a font' : 'pages use fonts'} that weren’t inside the file, so ${bad.length === 1 ? 'it is' : 'they are'} now pictures with searchable text`)
    doc = await PDFDocument.load(bytes, { updateMetadata: false })
  }
  progress?.('Applying archive rules…')
  const ctx = doc.context
  // 3. forms get real appearances, and nothing may ask readers to redraw them
  const form = doc.getForm()
  if (form.getFields().length) { try { form.updateFieldAppearances() } catch { /* forms with odd fonts keep their own look */ } }
  const acro = doc.catalog.lookup(PDFName.of('AcroForm'))
  if (acro instanceof PDFDict) { acro.delete(PDFName.of('NeedAppearances')); acro.delete(PDFName.of('XFA')) }
  // 4. embed Helvetica (used by most simple PDFs and by papertrail's own stamps and numbers), wherever it's listed
  const shared = new Map<string, PDFDict>()
  for (const [, o] of ctx.enumerateIndirectObjects()) {
    if (!(o instanceof PDFDict) || o.lookup(PDFName.of('Type'))?.toString() !== '/Font' || isEmbedded(doc, o)) continue
    const base = o.lookup(PDFName.of('BaseFont'))?.toString().slice(1).replace(/^[A-Z]{6}\+/, '') ?? ''
    if (!(base in HELV)) continue
    const twin = shared.get(base)
    if (twin) { for (const k of ['Subtype', 'BaseFont', 'FirstChar', 'LastChar', 'Widths', 'FontDescriptor', 'Encoding']) o.set(PDFName.of(k), twin.get(PDFName.of(k))!) }
    else { await embedHelvetica(doc, o, base); shared.set(base, o) }
  }
  // 5. no scripts, actions that run code, or attached files
  doc.catalog.delete(PDFName.of('OpenAction'))
  doc.catalog.delete(PDFName.of('AA'))
  const names = doc.catalog.lookup(PDFName.of('Names'))
  if (names instanceof PDFDict) { names.delete(PDFName.of('JavaScript')); if (names.has(PDFName.of('EmbeddedFiles'))) { names.delete(PDFName.of('EmbeddedFiles')); notes.push('attached files were removed, as archive copies can’t hold them') } }
  for (const p of doc.getPages()) {
    p.node.delete(PDFName.of('AA'))
    const annots = p.node.lookup(PDFName.of('Annots'))
    if (!(annots instanceof PDFArray)) continue
    const keep: PDFObject[] = []
    for (const ref of annots.asArray()) {
      const a = ctx.lookup(ref)
      if (!(a instanceof PDFDict)) continue
      const sub = a.lookup(PDFName.of('Subtype'))?.toString()
      if (sub === '/FileAttachment' || sub === '/Sound' || sub === '/Movie' || sub === '/Screen' || sub === '/3D' || sub === '/RichMedia') continue
      const act = a.lookup(PDFName.of('A'))
      if (act instanceof PDFDict && ['/JavaScript', '/Launch', '/Sound', '/Movie', '/ResetForm', '/ImportData', '/Hide', '/SetOCGState', '/Rendition', '/Trans', '/GoTo3DView'].includes(act.lookup(PDFName.of('S'))?.toString() ?? '')) a.delete(PDFName.of('A'))
      a.delete(PDFName.of('AA'))
      if (sub !== '/Link' && sub !== '/Popup' && !a.has(PDFName.of('AP'))) continue // marks with no look of their own can't be archived
      const f = (a.lookup(PDFName.of('F')) as PDFNumber | undefined)?.asNumber() ?? 0
      a.set(PDFName.of('F'), PDFNumber.of((f | 4) & ~(1 | 2 | 32 | 256)))
      if (a.has(PDFName.of('CA')) && (a.lookup(PDFName.of('CA')) as PDFNumber).asNumber() !== 1 && sub !== '/Highlight') a.set(PDFName.of('CA'), PDFNumber.of(1))
      keep.push(ref)
    }
    p.node.set(PDFName.of('Annots'), ctx.obj(keep))
  }
  // images may not ask to be smoothed
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    const d = obj instanceof PDFStream || obj instanceof PDFRawStream ? obj.dict : obj instanceof PDFDict ? obj : null
    if (d?.has(PDFName.of('Interpolate'))) d.set(PDFName.of('Interpolate'), ctx.obj(false))
  }
  // 6. colour profile
  const icc = ctx.register(ctx.flateStream(srgbProfile(), { N: 3 }))
  doc.catalog.set(PDFName.of('OutputIntents'), ctx.obj([ctx.obj({ Type: 'OutputIntent', S: 'GTS_PDFA1', OutputConditionIdentifier: PDFString.of('sRGB IEC61966-2.1'), Info: PDFString.of('sRGB IEC61966-2.1'), DestOutputProfile: icc })]))
  // 7. matching metadata
  const now = new Date()
  const iso = now.toISOString().replace(/\.\d+Z$/, 'Z')
  doc.setTitle(title); doc.setProducer('papertrail'); doc.setCreator('papertrail')
  doc.setCreationDate(now); doc.setModificationDate(now)
  const info = ctx.lookup(ctx.trailerInfo.Info) as PDFDict
  info.set(PDFName.of('CreationDate'), PDFString.of(pdfDate(now)))
  info.set(PDFName.of('ModDate'), PDFString.of(pdfDate(now)))
  for (const k of ['Author', 'Subject', 'Keywords']) info.delete(PDFName.of(k))
  const xmp = `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
<pdfaid:part>2</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance>
<dc:format>application/pdf</dc:format>
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmpEsc(title)}</rdf:li></rdf:Alt></dc:title>
<xmp:CreateDate>${iso}</xmp:CreateDate><xmp:ModifyDate>${iso}</xmp:ModifyDate><xmp:MetadataDate>${iso}</xmp:MetadataDate>
<xmp:CreatorTool>papertrail</xmp:CreatorTool><pdf:Producer>papertrail</pdf:Producer>
</rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`
  const meta = ctx.register(ctx.stream(new TextEncoder().encode(xmp), { Type: 'Metadata', Subtype: 'XML' }))
  doc.catalog.set(PDFName.of('Metadata'), meta)
  // 8. a file ID
  const id = PDFHexString.of(Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''))
  ctx.trailerInfo.ID = ctx.obj([id, id])
  const out = await doc.save({ useObjectStreams: true, updateFieldAppearances: false })
  return { bytes: out, pictured: bad, notes }
}


