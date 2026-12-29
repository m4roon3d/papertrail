import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight, X } from 'lucide-react'
import { mu } from '../lib/mu'
import { compareWords, type Change, type Marks, type WordPage } from '../lib/compare'
import { Seg, Toggle, toast, useMedia } from './kit'

interface Doc { name: string; bytes: Uint8Array }
interface Rendered { url: string; W: number; H: number; bmp?: ImageBitmap }

const renders = new Map<string, Promise<Rendered>>()
function render(bytes: Uint8Array, id: string, i: number): Promise<Rendered> {
  const key = `${id}:${i}`
  let p = renders.get(key)
  if (!p) {
    p = mu.renderPage(bytes, i, 110, true).then(async r => {
      const blob = new Blob([r.png! as BlobPart], { type: 'image/png' })
      return { url: URL.createObjectURL(blob), W: r.W, H: r.H, bmp: await createImageBitmap(blob) }
    })
    renders.set(key, p)
  }
  return p
}

/** Where two renders of the same page differ: a red overlay, for scans and pictures. */
async function pixelDiff(a: Rendered, b: Rendered): Promise<{ url: string; share: number } | null> {
  if (!a.bmp || !b.bmp || Math.abs(a.bmp.width - b.bmp.width) > 2 || Math.abs(a.bmp.height - b.bmp.height) > 2) return null
  const w = Math.min(a.bmp.width, b.bmp.width), h = Math.min(a.bmp.height, b.bmp.height)
  const ca = new OffscreenCanvas(w, h), cb = new OffscreenCanvas(w, h)
  const xa = ca.getContext('2d')!, xb = cb.getContext('2d')!
  xa.drawImage(a.bmp, 0, 0); xb.drawImage(b.bmp, 0, 0)
  const da = xa.getImageData(0, 0, w, h).data, db = xb.getImageData(0, 0, w, h).data
  const out = new ImageData(w, h)
  let n = 0
  for (let i = 0; i < da.length; i += 4) {
    const d = Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2])
    if (d > 90) { out.data[i] = 230; out.data[i + 1] = 40; out.data[i + 2] = 40; out.data[i + 3] = 150; n++ }
  }
  const c = new OffscreenCanvas(w, h)
  c.getContext('2d')!.putImageData(out, 0, 0)
  const blob = await c.convertToBlob({ type: 'image/png' })
  return { url: URL.createObjectURL(blob), share: n / (w * h) }
}

function PageView({ doc, id, i, marks, color, overlay, label }: { doc: Doc; id: string; i: number; marks: [number, number, number, number][]; color: string; overlay?: string; label: string }) {
  const [r, setR] = useState<Rendered | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    let live = true
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); render(doc.bytes, id, i).then(x => live && setR(x)).catch(() => {}) } }, { rootMargin: '600px' })
    io.observe(el)
    return () => { live = false; io.disconnect() }
  }, [doc, id, i])
  return (
    <div className="cmp-page" ref={box} id={`${id}-p${i}`} aria-label={`${label}, page ${i + 1}`} style={{ aspectRatio: r ? `${r.W} / ${r.H}` : '0.707' }}>
      {r && <>
        <img src={r.url} alt="" />
        {overlay && <img src={overlay} alt="" className="cmp-overlay" />}
        <svg viewBox={`0 0 ${r.W} ${r.H}`} preserveAspectRatio="none">
          {marks.map((m, k) => <rect key={k} x={m[0] - 1} y={m[1] - 1} width={m[2] - m[0] + 2} height={m[3] - m[1] + 2} fill={color} />)}
        </svg>
      </>}
      <span className="cmp-num">{i + 1}</span>
    </div>
  )
}

export function Compare({ a: a0, b: b0, onClose }: { a: Doc; b: Doc; onClose: () => void }) {
  const [[a, b], setDocs] = useState<[Doc, Doc]>([a0, b0])
  const [res, setRes] = useState<{ A: WordPage[]; B: WordPage[]; changes: Change[]; marks: Marks; same: boolean } | null>(null)
  const [pixels, setPixels] = useState(false)
  const [diffs, setDiffs] = useState<Record<number, string>>({})
  const [tab, setTab] = useState<'list' | 'a' | 'b'>('list')
  const wide = useMedia('(min-width: 900px)')
  const ids = useMemo(() => ['ca' + Math.random().toString(36).slice(2, 7), 'cb' + Math.random().toString(36).slice(2, 7)], [a, b])

  useEffect(() => {
    let live = true
    setRes(null)
    Promise.all([mu.words(a.bytes), mu.words(b.bytes)]).then(([A, B]) => {
      if (!live) return
      const r = compareWords(A, B)
      setRes({ A, B, ...r })
      if (!A.some(p => p.words.length) && !B.some(p => p.words.length)) setPixels(true)
    }).catch(e => { toast('Comparing didn’t work: ' + e.message, { err: true }); onClose() })
    return () => { live = false }
  }, [a, b])

  useEffect(() => {
    if (!pixels || !res) return
    let live = true
    ;(async () => {
      const n = Math.min(res.A.length, res.B.length, 60)
      for (let i = 0; i < n && live; i++) {
        const d = await pixelDiff(await render(a.bytes, ids[0], i), await render(b.bytes, ids[1], i)).catch(() => null)
        if (d && d.share > 0.0002 && live) setDiffs(x => ({ ...x, [i]: d.url }))
      }
    })()
    return () => { live = false }
  }, [pixels, res])

  const go = (c: Change) => {
    if (!wide) setTab(c.kind === 'removed' ? 'a' : 'b')
    setTimeout(() => {
      document.getElementById(`${ids[0]}-p${c.pageA}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      document.getElementById(`${ids[1]}-p${c.pageB}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    }, 60)
  }
  const pageMarks = (side: 'a' | 'b', i: number) => (res ? res.marks[side].filter(m => m.page === i).map(m => m.r) : [])
  const summary = !res ? 'Comparing…' : res.same ? 'No differences in the text' : `${res.changes.length} ${res.changes.length === 1 ? 'change' : 'changes'}${res.A.length !== res.B.length ? ` · ${res.A.length} pages before, ${res.B.length} after` : ''}`

  const list = res && (
    <div className="cmp-list">
      {res.same && <p className="note">The words are the same. Turn on picture differences to check scans, stamps and signatures.</p>}
      {res.changes.slice(0, 400).map((c, k) => (
        <button key={k} className={'cmp-change ' + c.kind} onClick={() => go(c)}>
          <small>{c.kind === 'added' ? 'Added' : c.kind === 'removed' ? 'Removed' : 'Changed'} · page {(c.kind === 'removed' ? c.pageA : c.pageB) + 1}</small>
          {c.before && <del>{c.before.length > 160 ? c.before.slice(0, 160) + '…' : c.before}</del>}
          {c.after && <ins>{c.after.length > 160 ? c.after.slice(0, 160) + '…' : c.after}</ins>}
        </button>
      ))}
      {res.changes.length > 400 && <p className="note">Showing the first 400 changes.</p>}
    </div>
  )
  const column = (side: 'a' | 'b') => {
    const d = side === 'a' ? a : b
    const n = res ? (side === 'a' ? res.A.length : res.B.length) : 0
    return (
      <div className="cmp-col">
        <h3>{side === 'a' ? 'Before' : 'After'}: {d.name}</h3>
        {Array.from({ length: n }, (_, i) => <PageView key={i} doc={d} id={ids[side === 'a' ? 0 : 1]} i={i} marks={pageMarks(side, i)} color={side === 'a' ? 'rgba(220,50,40,.32)' : 'rgba(40,170,80,.32)'} overlay={side === 'b' && pixels ? diffs[i] : undefined} label={side === 'a' ? 'Before' : 'After'} />)}
      </div>
    )
  }
  return (
    <div className="compare" role="dialog" aria-label="Compare two versions">
      <header className="bar">
        <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={21} /></button>
        <div className="title"><b style={{ fontWeight: 650 }}>Compare</b><span aria-live="polite">{summary}</span></div>
        <button className="btn ghost" onClick={() => setDocs([b, a])}><ArrowLeftRight size={17} /><span className="hide-sm">Swap</span></button>
      </header>
      <div className="cmp-tools">
        {!wide && <Seg label="Show" value={tab} onChange={setTab} options={[['list', 'Changes'], ['a', 'Before'], ['b', 'After']]} />}
        <Toggle label="Show picture differences" hint="For scans, stamps and signatures" checked={pixels} onChange={setPixels} />
      </div>
      <div className={'cmp-body' + (wide ? ' wide' : '')}>
        {(wide || tab === 'list') && <aside>{list}</aside>}
        {res && (wide || tab === 'a') && column('a')}
        {res && (wide || tab === 'b') && column('b')}
        {!res && <div className="ed-loading"><span className="spin" /></div>}
      </div>
    </div>
  )
}
