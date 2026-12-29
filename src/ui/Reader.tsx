import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Search, PencilLine, X, ChevronUp, ChevronDown, Share2, ZoomIn, ZoomOut } from 'lucide-react'
import { get, set } from 'idb-keyval'
import * as S from '../lib/store'
import { useStore } from '../lib/store'
import { pageImage, pageText, type TextRun } from '../lib/render'
import { canShare } from '../lib/platform'
import { toast } from './kit'

interface Hit { page: number; run: number; from: number; len: number }

const posKey = () => {
  const st = S.getState()
  const src = st.sources[st.pages[0]?.src]
  return src ? `papertrail.reading:${src.name}:${src.bytes.length}` : ''
}

/** A reading view: every page in one scroll, zoom, find in text, jump to a page, and it remembers where you stopped. */
export function Reader({ onBack, onEdit, onShare }: { onBack: () => void; onEdit: () => void; onShare: () => void }) {
  const pages = useStore(s => s.pages)
  const sources = useStore(s => s.sources)
  const name = useStore(s => s.name)
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(360)
  const [zoom, setZoom] = useState(1)
  const [cur, setCur] = useState(0)
  const [finding, setFinding] = useState(false)
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [hitAt, setHitAt] = useState(0)
  const [jump, setJump] = useState(false)
  const restored = useRef(false)

  // page boxes: width fits the screen (up to a comfortable reading width), times the zoom
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(Math.min(el.clientWidth - 24, 920)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const pw = Math.round(width * zoom)
  const dims = useMemo(() => pages.map(p => {
    const sz = sources[p.src]?.sizes[p.index] ?? { w: 612, h: 792 }
    const side = p.rot % 180 !== 0
    const w = side ? sz.h : sz.w, h = side ? sz.w : sz.h
    return { w: pw, h: Math.round(pw * h / w), iw: side ? Math.round(pw * sz.w / sz.h) : pw, ih: side ? pw : Math.round(pw * sz.h / sz.w) }
  }), [pages, sources, pw])

  const tops = useMemo(() => { let y = 12; return dims.map(d => { const t = y; y += d.h + 14; return t }) }, [dims])

  const scrollToPage = useCallback((i: number, frac = 0, smooth = false) => {
    const el = box.current
    if (!el || !dims[i]) return
    el.scrollTo({ top: tops[i] + dims[i].h * frac - 8, behavior: smooth ? 'smooth' : 'auto' })
  }, [tops, dims])

  // which page is in view, and remember it
  useEffect(() => {
    const el = box.current
    if (!el) return
    let t = 0
    const on = () => {
      const mid = el.scrollTop + el.clientHeight * 0.35
      let i = 0
      while (i + 1 < tops.length && tops[i + 1] <= mid) i++
      setCur(i)
      clearTimeout(t)
      t = window.setTimeout(() => {
        const k = posKey()
        if (k && restored.current) set(k, { page: i, frac: Math.max(0, (el.scrollTop - tops[i]) / Math.max(1, dims[i].h)), at: Date.now() }).catch(() => {})
      }, 400)
    }
    el.addEventListener('scroll', on, { passive: true })
    return () => { el.removeEventListener('scroll', on); clearTimeout(t) }
  }, [tops, dims])

  // back where you stopped last time
  useEffect(() => {
    const k = posKey()
    if (!k || restored.current || width < 100) return
    get<{ page: number; frac: number }>(k).then(p => {
      restored.current = true
      if (p && p.page > 0 && p.page < pages.length) {
        requestAnimationFrame(() => scrollToPage(p.page, p.frac))
        toast(`Back on page ${p.page + 1}, where you stopped`, { action: { label: 'Start over', run: () => scrollToPage(0, 0, true) } })
      }
    }).catch(() => { restored.current = true })
  }, [width, pages.length, scrollToPage])

  // pinch and ctrl+wheel zoom, keeping the spot under your fingers still
  const zoomTo = useCallback((z: number, cx?: number, cy?: number) => {
    const el = box.current
    if (!el) return
    const nz = Math.max(1, Math.min(4, z))
    setZoom(old => {
      if (nz === old) return old
      const r = el.getBoundingClientRect()
      const px = (cx ?? r.left + r.width / 2) - r.left, py = (cy ?? r.top + r.height / 2) - r.top
      const fx = (el.scrollLeft + px) / old, fy = (el.scrollTop + py) / old
      requestAnimationFrame(() => { el.scrollLeft = fx * nz - px; el.scrollTop = fy * nz - py })
      return nz
    })
  }, [])
  useEffect(() => {
    const el = box.current
    if (!el) return
    const wheel = (e: WheelEvent) => { if (e.ctrlKey) { e.preventDefault(); zoomTo(zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e.clientX, e.clientY) } }
    let start: { d: number; z: number } | null = null
    const ts = (e: TouchEvent) => { if (e.touches.length === 2) start = { d: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), z: zoom } }
    const tm = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2) return
      e.preventDefault()
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY)
      zoomTo(start.z * d / start.d, (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2)
    }
    const te = (e: TouchEvent) => { if (e.touches.length < 2) start = null }
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('touchstart', ts, { passive: true })
    el.addEventListener('touchmove', tm, { passive: false })
    el.addEventListener('touchend', te)
    return () => { el.removeEventListener('wheel', wheel); el.removeEventListener('touchstart', ts); el.removeEventListener('touchmove', tm); el.removeEventListener('touchend', te) }
  }, [zoom, zoomTo])

  // find in the text
  useEffect(() => {
    if (!finding || q.trim().length < 2) { setHits(null); return }
    let live = true
    const needle = q.trim().toLowerCase()
    const t = setTimeout(async () => {
      const out: Hit[] = []
      for (let i = 0; i < pages.length && live; i++) {
        const src = sources[pages[i].src]
        const runs = await pageText(src.doc, pages[i].index).catch(() => [] as TextRun[])
        runs.forEach((r, k) => {
          const s = r.str.toLowerCase()
          for (let at = s.indexOf(needle); at >= 0; at = s.indexOf(needle, at + 1)) out.push({ page: i, run: k, from: at, len: needle.length })
        })
        if (live && i % 8 === 7) setHits([...out])
      }
      if (!live) return
      setHits(out)
      const first = out.findIndex(h => h.page >= cur)
      setHitAt(Math.max(0, first))
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [q, finding, pages, sources])
  useEffect(() => {
    const h = hits?.[hitAt]
    if (!h) return
    const src = sources[pages[h.page].src]
    pageText(src.doc, pages[h.page].index).then(runs => { const r = runs[h.run]; if (r) scrollToPage(h.page, Math.max(0, r.y - 0.15), true) })
  }, [hits, hitAt])

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') { e.preventDefault(); setFinding(true) }
      if (document.querySelector('.scrim')) return
      if (e.key === 'Escape') { if (finding) { setFinding(false); setQ('') } else onBack() }
      if (!(e.target instanceof HTMLInputElement)) {
        if (e.key === '+' || e.key === '=') zoomTo(zoom * 1.25)
        if (e.key === '-') zoomTo(zoom / 1.25)
      }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  const lastTap = useRef(0)
  const onTap = (e: React.MouseEvent) => {
    const now = Date.now()
    if (now - lastTap.current < 300) zoomTo(zoom > 1.2 ? 1 : 2, e.clientX, e.clientY)
    lastTap.current = now
  }

  const n = hits?.length ?? 0
  return (
    <div className="reader" role="dialog" aria-label={`Reading ${name}`}>
      <header className="rbar">
        {finding ? (
          <>
            <button className="icon-btn" onClick={() => { setFinding(false); setQ('') }} aria-label="Close find"><X size={20} /></button>
            <input className="rfind" autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Find in this file" aria-label="Find in this file"
              onKeyDown={e => { if (e.key === 'Enter' && n) setHitAt(i => (e.shiftKey ? (i - 1 + n) % n : (i + 1) % n)) }} />
            <span className="rcount" aria-live="polite">{hits == null ? '' : n ? `${hitAt + 1} of ${n}` : 'None'}</span>
            <button className="icon-btn" disabled={!n} onClick={() => setHitAt(i => (i - 1 + n) % n)} aria-label="Previous match"><ChevronUp size={20} /></button>
            <button className="icon-btn" disabled={!n} onClick={() => setHitAt(i => (i + 1) % n)} aria-label="Next match"><ChevronDown size={20} /></button>
          </>
        ) : (
          <>
            <button className="icon-btn" onClick={onBack} aria-label="Close reading view"><ArrowLeft size={20} /></button>
            <b className="rtitle">{name}</b>
            <button className="icon-btn" onClick={() => setFinding(true)} aria-label="Find in this file"><Search size={19} /></button>
            {canShare() && <button className="icon-btn" onClick={onShare} aria-label="Share"><Share2 size={19} /></button>}
            <button className="btn edit" onClick={onEdit}><PencilLine size={17} />Edit</button>
          </>
        )}
      </header>
      <div className="rscroll" ref={box} onClick={onTap}>
        <div className="rpages" style={{ width: pw + 24, height: (tops[tops.length - 1] ?? 0) + (dims[dims.length - 1]?.h ?? 0) + 40 }}>
          {pages.map((p, i) => (
            <ReadPage key={p.key} i={i} top={tops[i]} d={dims[i]} rot={p.rot} srcId={p.src} index={p.index}
              hits={hits?.filter(h => h.page === i) ?? []} active={hits?.[hitAt]?.page === i ? hits[hitAt] : null} />
          ))}
        </div>
      </div>
      <div className="rfoot">
        <button className="rpage" onClick={() => setJump(true)} aria-label={`Page ${cur + 1} of ${pages.length}. Tap to go to a page`}>{cur + 1} / {pages.length}</button>
        <div className="rzoom">
          <button className="icon-btn" onClick={() => zoomTo(zoom / 1.25)} disabled={zoom <= 1} aria-label="Zoom out"><ZoomOut size={18} /></button>
          <button className="icon-btn" onClick={() => zoomTo(zoom * 1.25)} disabled={zoom >= 4} aria-label="Zoom in"><ZoomIn size={18} /></button>
        </div>
      </div>
      {jump && <JumpTo count={pages.length} cur={cur} onClose={() => setJump(false)} onGo={i => { setJump(false); scrollToPage(i, 0, true) }} />}
    </div>
  )
}

function ReadPage({ i, top, d, rot, srcId, index, hits, active }: {
  i: number; top: number; d: { w: number; h: number; iw: number; ih: number }; rot: number; srcId: string; index: number; hits: Hit[]; active: Hit | null
}) {
  const sources = useStore(s => s.sources)
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [url, setUrl] = useState<string | null>(null)
  const [runs, setRuns] = useState<TextRun[]>([])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: el.closest('.rscroll'), rootMargin: '1200px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  // sharper pictures as you zoom, a step at a time
  const rw = Math.min(2400, Math.ceil(d.iw / 300) * 300)
  useEffect(() => {
    if (!near) return
    let live = true
    const src = sources[srcId]
    pageImage(src.doc, src.id, index, rw).then(u => live && setUrl(u)).catch(() => {})
    return () => { live = false }
  }, [near, rw, srcId, index, sources])
  useEffect(() => {
    if (!hits.length) { setRuns([]); return }
    const src = sources[srcId]
    pageText(src.doc, index).then(setRuns).catch(() => {})
  }, [hits.length, srcId, index, sources])
  return (
    <div ref={ref} className="rpage-box" style={{ top, width: d.w, height: d.h }} aria-label={`Page ${i + 1}`}>
      <div className="rinner" style={{ width: d.iw, height: d.ih, transform: `translate(-50%,-50%) rotate(${rot}deg)` }}>
        {url ? <img src={url} alt="" draggable={false} /> : <div className="ph" />}
        {hits.map((h, k) => {
          const r = runs[h.run]
          if (!r) return null
          const cw = r.w / Math.max(1, r.str.length)
          return <mark key={k} className={active === h ? 'on' : ''} style={{ left: `${(r.x + cw * h.from) * 100}%`, top: `${r.y * 100}%`, width: `${cw * h.len * 100}%`, height: `${r.h * 100}%` }} />
        })}
      </div>
    </div>
  )
}

function JumpTo({ count, cur, onClose, onGo }: { count: number; cur: number; onClose: () => void; onGo: (i: number) => void }) {
  const [v, setV] = useState(String(cur + 1))
  const n = parseInt(v, 10)
  const okN = n >= 1 && n <= count
  return (
    <div className="scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <form className="sheet jump" role="dialog" aria-label="Go to page" onSubmit={e => { e.preventDefault(); if (okN) onGo(n - 1) }}>
        <div className="sheet-h"><h2>Go to page</h2><button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={20} /></button></div>
        <div className="field">
          <span>Page, from 1 to {count}</span>
          <input className="input" type="number" inputMode="numeric" min={1} max={count} value={v} autoFocus onChange={e => setV(e.target.value)} onFocus={e => e.target.select()} />
        </div>
        <button className="btn accent" style={{ width: '100%' }} disabled={!okN}>Go</button>
      </form>
    </div>
  )
}
