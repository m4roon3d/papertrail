import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, RotateCw, Signature, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react'
import * as S from '../lib/store'
import { useStore } from '../lib/store'
import { pageImage } from '../lib/render'
import { toast } from './kit'

export function Viewer({ startKey, onClose, onMarkup }: { startKey: string; onClose: () => void; onMarkup: (key: string) => void }) {
  const pages = useStore(s => s.pages)
  const sources = useStore(s => s.sources)
  const [idx, setIdx] = useState(() => Math.max(0, pages.findIndex(p => p.key === startKey)))
  const [url, setUrl] = useState<string | null>(null)
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 })
  const ptrs = useRef(new Map<number, { x: number; y: number }>())
  const start = useRef<{ d: number; s: number; x: number; y: number; px: number; py: number } | null>(null)
  const lastTap = useRef(0)
  const page = pages[Math.min(idx, pages.length - 1)]

  useEffect(() => { if (!page) onClose() }, [page, onClose])
  useEffect(() => {
    if (!page) return
    let live = true
    const src = sources[page.src]
    const w = Math.min(1600, Math.max(window.innerWidth, 700) * (z.s > 1.4 ? 2 : 1))
    pageImage(src.doc, src.id, page.index, w).then(u => live && setUrl(u))
    return () => { live = false }
  }, [page, sources, z.s > 1.4])
  useEffect(() => setZ({ s: 1, x: 0, y: 0 }), [idx])

  const go = (d: number) => setIdx(i => Math.max(0, Math.min(pages.length - 1, i + d)))
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') go(1)
      if (e.key === 'ArrowLeft') go(-1)
      if (e.key === '+' || e.key === '=') setZ(v => ({ ...v, s: Math.min(5, v.s * 1.4) }))
      if (e.key === '-') setZ(v => ({ ...v, s: Math.max(1, v.s / 1.4) }))
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })
  if (!page) return null

  const onDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId)
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const ps = [...ptrs.current.values()]
    if (ps.length === 2) start.current = { d: Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y), s: z.s, x: z.x, y: z.y, px: 0, py: 0 }
    else start.current = { d: 0, s: z.s, x: z.x, y: z.y, px: e.clientX, py: e.clientY }
  }
  const onMove = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId) || !start.current) return
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const ps = [...ptrs.current.values()]
    if (ps.length === 2 && start.current.d) {
      const d = Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y)
      setZ(v => ({ ...v, s: Math.max(1, Math.min(5, start.current!.s * d / start.current!.d)) }))
    } else if (ps.length === 1 && z.s > 1) {
      setZ(v => ({ ...v, x: start.current!.x + e.clientX - start.current!.px, y: start.current!.y + e.clientY - start.current!.py }))
    }
  }
  const onUp = (e: React.PointerEvent) => {
    const st = start.current
    ptrs.current.delete(e.pointerId)
    if (st && !st.d && z.s === 1) {
      const dx = e.clientX - st.px, dy = e.clientY - st.py
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1)
      else if (Math.abs(dx) < 8 && Math.abs(dy) < 8) {
        const now = Date.now()
        if (now - lastTap.current < 300) setZ({ s: 2.2, x: 0, y: 0 })
        lastTap.current = now
      }
    } else if (st && !st.d && z.s > 1 && Math.abs(e.clientX - st.px) < 8 && Date.now() - lastTap.current < 300) setZ({ s: 1, x: 0, y: 0 })
    else lastTap.current = Date.now()
    if (ptrs.current.size === 0) start.current = null
    if (z.s <= 1.02) setZ({ s: 1, x: 0, y: 0 })
  }

  return (
    <div className="viewer" role="dialog" aria-label={`Page ${idx + 1} of ${pages.length}`}>
      <div className="vbar">
        <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button>
        <div style={{ flex: 1 }} />
        <button className="icon-btn" onClick={() => setZ(v => ({ ...v, s: Math.max(1, v.s / 1.4) }))} aria-label="Zoom out"><ZoomOut size={20} /></button>
        <button className="icon-btn" onClick={() => setZ(v => ({ ...v, s: Math.min(5, v.s * 1.4) }))} aria-label="Zoom in"><ZoomIn size={20} /></button>
        <button className="icon-btn" onClick={() => onMarkup(page.key)} aria-label="Mark up this page"><Signature size={20} /></button>
        <button className="icon-btn" onClick={() => S.rotate(new Set([page.key]), 90)} aria-label="Turn page right"><RotateCw size={20} /></button>
        <button className="icon-btn" aria-label="Delete page" onClick={() => {
          if (pages.length === 1) { toast('A PDF needs at least one page.', { err: true }); return }
          S.remove(new Set([page.key])); toast('Page deleted', { action: { label: 'Undo', run: S.undo } })
          if (idx >= pages.length - 1) setIdx(pages.length - 2)
        }}><Trash2 size={20} /></button>
      </div>
      <div className="stage" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onWheel={e => { if (e.ctrlKey || z.s > 1) setZ(v => ({ ...v, s: Math.max(1, Math.min(5, v.s * (e.deltaY < 0 ? 1.12 : 0.9))) })) }}>
        {url && <img src={url} alt={`Page ${idx + 1}`} draggable={false}
          style={{ transform: `translate(${z.x}px, ${z.y}px) scale(${z.s}) rotate(${page.rot}deg)`, transition: ptrs.current.size ? 'none' : undefined }} />}
      </div>
      <div className="vfoot">
        <button className="icon-btn" onClick={() => go(-1)} disabled={idx === 0} aria-label="Previous page" style={{ verticalAlign: 'middle' }}><ChevronLeft /></button>
        <span style={{ margin: '0 10px' }}>{idx + 1} / {pages.length}</span>
        <button className="icon-btn" onClick={() => go(1)} disabled={idx >= pages.length - 1} aria-label="Next page" style={{ verticalAlign: 'middle' }}><ChevronRight /></button>
      </div>
    </div>
  )
}
