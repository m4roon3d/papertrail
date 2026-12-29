import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  X, Undo2, Redo2, Check, MousePointer2, Highlighter, Underline, Strikethrough, PenLine, Type, StickyNote, Signature, Stamp as StampIcon,
  ImagePlus, Square, Circle, Minus, MoveUpRight, EyeOff, Eraser, Trash2, ChevronLeft, ChevronRight, ZoomIn, ZoomOut
} from 'lucide-react'
import * as S from '../lib/store'
import { useStore } from '../lib/store'
import { pageCanvas, textBoxes } from '../lib/render'
import { assemble, prepareImage } from '../lib/engine'
import { mu } from '../lib/mu'
import { BASE, LINE_H, bounds, drawMarks, moveMark, resizable, resizeMark, stampLayout, stampPath, type Box, type Color, type Mark, type MarkType } from '../lib/marks'
import { uid } from '../lib/util'
import { toast } from './kit'
import { SignSheet, StampSheet, type SigPick } from './Sign'

type ToolId = 'select' | 'hl' | 'ul' | 'st' | 'pen' | 'text' | 'note' | 'sign' | 'stamp' | 'image' | 'box' | 'oval' | 'line' | 'arrow' | 'redact' | 'white'

const TOOLS: { id: ToolId; icon: any; label: string; group: string }[] = [
  { id: 'select', icon: MousePointer2, label: 'Select', group: 'basic' },
  { id: 'sign', icon: Signature, label: 'Sign', group: 'basic' },
  { id: 'text', icon: Type, label: 'Text', group: 'basic' },
  { id: 'hl', icon: Highlighter, label: 'Highlight', group: 'mark' },
  { id: 'ul', icon: Underline, label: 'Underline', group: 'mark' },
  { id: 'st', icon: Strikethrough, label: 'Strike', group: 'mark' },
  { id: 'pen', icon: PenLine, label: 'Pen', group: 'mark' },
  { id: 'note', icon: StickyNote, label: 'Note', group: 'mark' },
  { id: 'stamp', icon: StampIcon, label: 'Stamp', group: 'add' },
  { id: 'image', icon: ImagePlus, label: 'Picture', group: 'add' },
  { id: 'box', icon: Square, label: 'Box', group: 'shape' },
  { id: 'oval', icon: Circle, label: 'Circle', group: 'shape' },
  { id: 'line', icon: Minus, label: 'Line', group: 'shape' },
  { id: 'arrow', icon: MoveUpRight, label: 'Arrow', group: 'shape' },
  { id: 'white', icon: Eraser, label: 'White-out', group: 'hide' },
  { id: 'redact', icon: EyeOff, label: 'Redact', group: 'hide' }
]

const HL: Color[] = [[1, 0.86, 0.2], [0.55, 0.9, 0.45], [1, 0.6, 0.75], [0.5, 0.8, 1]]
const INK: Color[] = [[0.1, 0.1, 0.12], [0.12, 0.3, 0.75], [0.8, 0.15, 0.12], [0.1, 0.5, 0.25]]
const css = (c: Color, a = 1) => `rgba(${c.map(v => Math.round(v * 255)).join(',')},${a})`
const same = (a: Color, b: Color) => a.every((v, i) => Math.abs(v - b[i]) < 0.01)
const hasColor = (t: MarkType | ToolId) => !['redact', 'white', 'img', 'image', 'select', 'sign', 'stamp'].includes(t)
const isHl = (t: string) => t === 'hl'

function measure(text: string, size: number) {
  const c = measure.c ??= document.createElement('canvas').getContext('2d')!
  c.font = `${size}px Helvetica, Arial, sans-serif`
  const lines = text.split('\n')
  return { w: Math.max(size * 0.6, ...lines.map(l => c.measureText(l || ' ').width)) + 2, h: lines.length * size * LINE_H }
}
measure.c = null as CanvasRenderingContext2D | null

interface PageView { url: string; W: number; H: number; boxes: Box[] }

/** Make text-aware boxes from a drag: each line of text the drag crosses, clipped to the drag. */
function snapToText(drag: Box, boxes: Box[]): Box[] {
  const hit = boxes.filter(b => {
    const ov = Math.min(b.y + b.h, drag.y + drag.h) - Math.max(b.y, drag.y)
    return ov > Math.min(b.h, Math.max(drag.h, 1)) * 0.35 && b.x < drag.x + drag.w && b.x + b.w > drag.x
  }).map(b => {
    const x0 = Math.max(b.x, drag.x), x1 = Math.min(b.x + b.w, drag.x + drag.w)
    return { x: x0, y: b.y, w: x1 - x0, h: b.h }
  }).filter(b => b.w > 1)
  // merge boxes on the same line that touch
  hit.sort((a, b) => a.y - b.y || a.x - b.x)
  const out: Box[] = []
  for (const b of hit) {
    const l = out.find(o => Math.abs(o.y - b.y) < b.h * 0.4 && b.x <= o.x + o.w + b.h * 0.6 && b.x + b.w >= o.x - b.h * 0.6)
    if (l) { const x0 = Math.min(l.x, b.x), x1 = Math.max(l.x + l.w, b.x + b.w); l.y = Math.min(l.y, b.y); l.h = Math.max(l.h, b.h); l.x = x0; l.w = x1 - x0 } else out.push({ ...b })
  }
  return out
}

export function Editor({ startKey, onClose }: { startKey: string; onClose: () => void }) {
  const pages = useStore(s => s.pages)
  const sources = useStore(s => s.sources)
  const [idx, setIdx] = useState(() => Math.max(0, pages.findIndex(p => p.key === startKey)))
  const page = pages[Math.min(idx, pages.length - 1)]
  const [marks, setMarks] = useState<Record<string, Mark[]>>({})
  const [past, setPast] = useState<Record<string, Mark[]>[]>([])
  const [future, setFuture] = useState<Record<string, Mark[]>[]>([])
  const [tool, setTool] = useState<ToolId>('select')
  const [colors, setColors] = useState<Record<string, Color>>({ hl: HL[0], ink: INK[0] })
  const [sel, setSel] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [view, setView] = useState<PageView | null>(null)
  const [zoom, setZoom] = useState(1)
  const [draft, setDraft] = useState<Mark | null>(null)
  const [sheet, setSheet] = useState<'sign' | 'stamp' | null>(null)
  const [saving, setSaving] = useState(false)
  const svg = useRef<SVGSVGElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const imgInput = useRef<HTMLInputElement>(null)
  const drag = useRef<{ kind: 'draw' | 'move' | 'size'; x: number; y: number; orig?: Mark; start?: [number, number] } | null>(null)
  const [fit, setFit] = useState({ w: 600, h: 800 })

  const list = (page && marks[page.key]) || []
  const color = (t: string) => (isHl(t) ? colors.hl : colors.ink)
  const changed = Object.values(marks).some(m => m.length)

  // render the page as you see it, and find its text for highlights
  useEffect(() => {
    if (!page) return
    let live = true
    setView(null)
    const src = sources[page.src]
    ;(async () => {
      const size = src.sizes[page.index]
      const sw = page.rot === 90 || page.rot === 270
      const W = sw ? size.h : size.w, H = sw ? size.w : size.h
      const want = Math.min(2400, Math.max(1200, window.innerWidth * Math.min(devicePixelRatio || 1, 2)))
      const c = await pageCanvas(src.doc, page.index, Math.min(220, (want / W) * 72), page.rot)
      const blob: Blob = await new Promise(r => c.toBlob(b => r(b!), 'image/jpeg', 0.9))
      c.width = c.height = 0
      const boxes = await textBoxes(src.doc, page.index, page.rot).catch(() => [])
      if (live) setView({ url: URL.createObjectURL(blob), W, H, boxes })
    })().catch(e => toast('Couldn’t show this page: ' + e.message, { err: true }))
    return () => { live = false }
  }, [page?.key, page?.src, page?.rot])

  // fit the page to the screen
  useEffect(() => {
    const el = stage.current
    if (!el || !view) return
    const ro = new ResizeObserver(() => {
      const pad = 24
      const aw = el.clientWidth - pad * 2, ah = el.clientHeight - pad * 2
      const s = Math.min(aw / view.W, ah / view.H)
      setFit({ w: view.W * s, h: view.H * s })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [view])

  const update = useCallback((fn: (m: Mark[]) => Mark[], record = true) => {
    if (!page) return
    setMarks(prev => {
      if (record) { setPast(p => [...p.slice(-80), prev]); setFuture([]) }
      return { ...prev, [page.key]: fn(prev[page.key] || []) }
    })
  }, [page])
  const undo = () => { const p = past[past.length - 1]; if (!p) return; setFuture(f => [marks, ...f]); setPast(past.slice(0, -1)); setMarks(p); setSel(null); setEditing(null) }
  const redo = () => { const n = future[0]; if (!n) return; setPast(p => [...p, marks]); setFuture(future.slice(1)); setMarks(n); setSel(null) }
  const del = (id: string) => { update(m => m.filter(x => x.id !== id)); setSel(null); setEditing(null) }

  const pt = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = svg.current!.getBoundingClientRect()
    return [((e.clientX - r.left) / r.width) * view!.W, ((e.clientY - r.top) / r.height) * view!.H]
  }

  const hitTest = (x: number, y: number): Mark | null => {
    const pad = 8 / (fit.w / view!.W)
    for (let i = list.length - 1; i >= 0; i--) {
      const b = bounds(list[i])
      if (x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad) return list[i]
    }
    return null
  }

  const place = (m: Mark) => { update(l => [...l, m]); setSel(m.id); setTool('select') }
  const centre = (w: number, h: number) => ({ x: (view!.W - w) / 2, y: (view!.H - h) / 2 })

  const onDown = (e: React.PointerEvent) => {
    if (!view || e.button > 0) return
    const [x, y] = pt(e)
    if (editing) { setEditing(null); return }
    // grab the selected mark's corner, or any mark in select mode
    const selected = list.find(m => m.id === sel)
    if (selected && resizable(selected)) {
      const b = bounds(selected), hs = 14 / (fit.w / view.W)
      if (Math.abs(x - (b.x + b.w)) < hs && Math.abs(y - (b.y + b.h)) < hs) {
        drag.current = { kind: 'size', x, y, orig: selected }
        ;(e.target as Element).setPointerCapture(e.pointerId)
        e.preventDefault(); return
      }
    }
    if (tool === 'select') {
      const h = hitTest(x, y)
      setSel(h?.id ?? null)
      if (h) {
        drag.current = { kind: 'move', x, y, orig: h }
        ;(e.target as Element).setPointerCapture(e.pointerId)
        e.preventDefault()
      }
      return
    }
    e.preventDefault()
    ;(e.target as Element).setPointerCapture(e.pointerId)
    const id = uid('m')
    const c = color(tool)
    const w = Math.max(1, view.W / 380)
    if (tool === 'text') {
      const size = Math.max(10, Math.round(view.W / 46))
      const m = measure('', size)
      const mk: Mark = { id, t: 'text', x, y: y - size * 0.6, w: m.w, h: m.h, text: '', color: c, size }
      update(l => [...l, mk]); setSel(id); setEditing(id); setTool('select'); return
    }
    if (tool === 'note') {
      const mk: Mark = { id, t: 'note', x: x - 11, y: y - 11, text: '', color: [1, 0.82, 0.25] }
      update(l => [...l, mk]); setSel(id); setEditing(id); setTool('select'); return
    }
    drag.current = { kind: 'draw', x, y, start: [x, y] }
    if (tool === 'pen') setDraft({ id, t: 'ink', pts: [[x, y]], color: c, width: w * 1.6 })
    else if (tool === 'hl' || tool === 'ul' || tool === 'st') setDraft({ id, t: tool, rects: [{ x, y, w: 0, h: 0 }], color: c })
    else if (tool === 'box' || tool === 'oval') setDraft({ id, t: tool, x, y, w: 0, h: 0, color: c, width: w * 1.4 })
    else if (tool === 'line' || tool === 'arrow') setDraft({ id, t: tool, x1: x, y1: y, x2: x, y2: y, color: c, width: w * 1.4 })
    else if (tool === 'redact' || tool === 'white') setDraft({ id, t: tool, x, y, w: 0, h: 0 })
  }

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || !view) return
    const [x, y] = pt(e)
    if (d.kind === 'move' && d.orig) {
      const moved = moveMark(d.orig, x - d.x, y - d.y)
      update(l => l.map(m => (m.id === moved.id ? moved : m)), false)
    } else if (d.kind === 'size' && d.orig) {
      const b = bounds(d.orig)
      const r = resizeMark(d.orig, b.w + x - d.x, b.h + y - d.y)
      update(l => l.map(m => (m.id === r.id ? r : m)), false)
    } else if (d.kind === 'draw' && d.start) {
      const [sx, sy] = d.start
      const box = { x: Math.min(sx, x), y: Math.min(sy, y), w: Math.abs(x - sx), h: Math.abs(y - sy) }
      setDraft(dr => {
        if (!dr) return dr
        if (dr.t === 'ink') return { ...dr, pts: [...dr.pts, [x, y]] }
        if (dr.t === 'hl' || dr.t === 'ul' || dr.t === 'st') return { ...dr, rects: [box] }
        if (dr.t === 'line' || dr.t === 'arrow') return { ...dr, x2: x, y2: y }
        return { ...dr, ...box } as Mark
      })
    }
  }

  const onUp = () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.kind === 'move' || d.kind === 'size') {
      // record the move as one undo step
      setPast(p => [...p.slice(-80), { ...marks, [page.key]: (marks[page.key] || []).map(m => (m.id === d.orig!.id ? d.orig! : m)) }])
      setFuture([])
      return
    }
    const dr = draft
    setDraft(null)
    if (!dr || !view) return
    let mk: Mark | null = dr
    if (dr.t === 'hl' || dr.t === 'ul' || dr.t === 'st') {
      const raw = dr.rects[0]
      const snapped = snapToText(raw.h < 4 ? { ...raw, y: raw.y - 6, h: 12 } : raw, view.boxes)
      if (snapped.length) mk = { ...dr, rects: snapped }
      else if (raw.w > 4) mk = { ...dr, rects: [{ ...raw, h: Math.max(raw.h, view.W / 50) }] }
      else mk = null
    } else if (dr.t === 'ink') { if (dr.pts.length < 2) mk = null }
    else if (dr.t === 'line' || dr.t === 'arrow') { if (Math.hypot(dr.x2 - dr.x1, dr.y2 - dr.y1) < 4) mk = null }
    else if ('w' in dr && (dr.w < 4 || dr.h < 4)) mk = null
    if (mk) { const m = mk; update(l => [...l, m]) }
  }

  // keyboard
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea') || document.querySelector('.scrim')) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo() }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo() }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); del(sel) }
      else if (e.key === 'Escape') { if (sel) setSel(null); else if (tool !== 'select') setTool('select'); else cancel() }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  const cancel = () => {
    if (changed && !confirm('Leave without keeping your marks?')) return
    onClose()
  }

  const finish = async () => {
    setEditing(null)
    const work = Object.entries(marks).filter(([, m]) => m.some(x => (x.t === 'text' || x.t === 'note' ? x.text.trim() : true)))
    if (!work.length) { onClose(); return }
    setSaving(true)
    S.setBusy('Adding your marks…')
    try {
      const st = S.getState()
      const out = new Map<string, Uint8Array>()
      let redacted = 0
      for (const [key, ms] of work) {
        const p = st.pages.find(x => x.key === key)
        if (!p) continue
        const keep = ms.filter(m => (m.t === 'text' || m.t === 'note' ? m.text.trim() : true))
        let bytes = await assemble([p], st.sources)
        const red = keep.filter((m): m is Extract<Mark, { t: 'redact' | 'white' }> => m.t === 'redact')
        if (red.length) { bytes = await mu.redact(bytes, [{ index: 0, rects: red.map(r => [r.x, r.y, r.x + r.w, r.y + r.h]) }]); redacted += red.length }
        if (keep.some(m => m.t !== 'redact')) bytes = await drawMarks(bytes, keep)
        out.set(key, bytes)
      }
      await S.replacePages(out)
      toast(`${redacted ? 'Redacted and marked' : 'Marked up'} ${out.size} ${out.size === 1 ? 'page' : 'pages'}. Save to keep it.`, { action: { label: 'Undo', run: S.undo } })
      onClose()
    } catch (e: any) {
      toast('Adding marks didn’t work: ' + e.message, { err: true })
    } finally { S.setBusy(null); setSaving(false) }
  }

  const pickSig = (s: SigPick) => {
    setSheet(null)
    if (!view) return
    const w = Math.min(view.W * 0.32, s.w), h = (w * s.h) / s.w
    const c = centre(w, h)
    place({ id: uid('m'), t: 'img', ...c, w, h, png: s.png, kind: 'png', url: s.url })
  }
  const pickStamp = (label: string, sub: string, col: Color) => {
    setSheet(null)
    if (!view) return
    const h = Math.max(34, view.W / 11)
    const w = Math.max(measure(label, h * 0.42).w * 1.18 + h * 0.5, sub ? measure(sub, h * 0.2).w + h * 0.5 : 0)
    place({ id: uid('m'), t: 'stamp', ...centre(w, h), w, h, label, sub, color: col })
  }
  const pickImage = async (f: File) => {
    try {
      const im = await prepareImage(f, 2000)
      const w = view!.W * 0.5, h = (w * im.h) / im.w
      const blob = new Blob([im.bytes as BlobPart], { type: im.kind === 'png' ? 'image/png' : 'image/jpeg' })
      place({ id: uid('m'), t: 'img', ...centre(w, h), w, h, png: im.bytes, kind: im.kind, url: URL.createObjectURL(blob) })
    } catch { toast('That picture couldn’t be opened.', { err: true }) }
  }

  const chooseTool = (t: ToolId) => {
    setSel(null); setEditing(null)
    if (t === 'sign') { setSheet('sign'); return }
    if (t === 'stamp') { setSheet('stamp'); return }
    if (t === 'image') { imgInput.current?.click(); return }
    setTool(t)
  }

  const selMark = list.find(m => m.id === sel) || null
  const swatchFor = selMark ? (hasColor(selMark.t) ? (selMark.t === 'hl' ? 'hl' : 'ink') : null) : hasColor(tool) ? (isHl(tool) ? 'hl' : 'ink') : null
  const setColor = (c: Color) => {
    if (selMark && 'color' in selMark) update(l => l.map(m => (m.id === selMark.id ? ({ ...m, color: c } as Mark) : m)))
    else setColors(cs => ({ ...cs, [swatchFor!]: c }))
  }
  const curColor = selMark && 'color' in selMark ? selMark.color : swatchFor ? colors[swatchFor] : null
  const scale = fit.w / (view?.W || 1)
  const editMark = list.find(m => m.id === editing)
  const hint = useMemo(() => ({
    select: 'Tap a mark to move it. Drag its corner to resize.', hl: 'Drag across text to highlight it.', ul: 'Drag across text to underline it.',
    st: 'Drag across text to strike it through.', pen: 'Draw with your finger or mouse.', text: 'Tap where the text should go.',
    note: 'Tap to pin a note. Readers see it as a comment.', box: 'Drag to draw a box.', oval: 'Drag to draw a circle.', line: 'Drag to draw a line.',
    arrow: 'Drag to draw an arrow.', redact: 'Drag over anything to remove it for good. The text underneath is deleted, not hidden.',
    white: 'Drag to cover something with white.', sign: '', stamp: '', image: ''
  } as Record<ToolId, string>)[tool], [tool])

  if (!page) return null
  return (
    <div className="editor" role="dialog" aria-label={`Mark up page ${idx + 1}`}>
      <div className="ed-bar">
        <button className="icon-btn" onClick={cancel} aria-label="Close without keeping marks"><X size={21} /></button>
        <div className="ed-title">
          <button className="icon-btn sm" onClick={() => { setSel(null); setIdx(i => Math.max(0, i - 1)) }} disabled={idx === 0} aria-label="Previous page"><ChevronLeft size={18} /></button>
          <span>Page {idx + 1} of {pages.length}</span>
          <button className="icon-btn sm" onClick={() => { setSel(null); setIdx(i => Math.min(pages.length - 1, i + 1)) }} disabled={idx >= pages.length - 1} aria-label="Next page"><ChevronRight size={18} /></button>
        </div>
        <button className="icon-btn hide-sm" onClick={() => setZoom(z => Math.max(1, z / 1.25))} disabled={zoom <= 1} aria-label="Zoom out"><ZoomOut size={19} /></button>
        <button className="icon-btn hide-sm" onClick={() => setZoom(z => Math.min(4, z * 1.25))} aria-label="Zoom in"><ZoomIn size={19} /></button>
        <button className="icon-btn" onClick={undo} disabled={!past.length} aria-label="Undo"><Undo2 size={19} /></button>
        <button className="icon-btn" onClick={redo} disabled={!future.length} aria-label="Redo"><Redo2 size={19} /></button>
        <button className="btn primary" onClick={finish} disabled={saving}><Check size={17} />Done</button>
      </div>

      <div className={'ed-stage' + (tool === 'select' ? '' : ' drawing')} ref={stage}>
        {view ? (
          <div className="ed-page" style={{ width: fit.w * zoom, height: fit.h * zoom }}>
            <img src={view.url} alt={`Page ${idx + 1}`} draggable={false} />
            <svg ref={svg} viewBox={`0 0 ${view.W} ${view.H}`} preserveAspectRatio="none"
              onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
              style={{ touchAction: tool === 'select' && !drag.current ? 'pan-x pan-y pinch-zoom' : 'none' }}>
              <defs>
                <pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <rect width="8" height="8" fill="#111" /><line x1="0" y1="0" x2="0" y2="8" stroke="#555" strokeWidth="3" />
                </pattern>
              </defs>
              {[...list, ...(draft ? [draft] : [])].map(m => <MarkView key={m.id} m={m} editing={editing === m.id} />)}
              {selMark && <Selection m={selMark} scale={scale} />}
            </svg>
            {editMark && (editMark.t === 'text' || editMark.t === 'note') && (
              <TextInput mark={editMark} W={view.W} H={view.H} scale={scale * zoom}
                onChange={text => update(l => l.map(m => {
                  if (m.id !== editMark.id) return m
                  if (m.t === 'text') { const s = measure(text, m.size); return { ...m, text, w: s.w, h: s.h } }
                  return { ...m, text } as Mark
                }), false)}
                onDone={() => {
                  setEditing(null)
                  const m = list.find(x => x.id === editMark.id)
                  if (m && (m.t === 'text' || m.t === 'note') && !m.text.trim()) del(m.id)
                }} />
            )}
          </div>
        ) : <div className="ed-loading"><span className="spin" /></div>}
      </div>

      <div className="ed-tools">
        {(hint || swatchFor || selMark) && (
          <div className="ed-props">
            {selMark ? (
              <>
                {(selMark.t === 'text' || selMark.t === 'note') && <button className="chip" onClick={() => setEditing(selMark.id)}>Edit text</button>}
                {swatchFor && (swatchFor === 'hl' ? HL : INK).map((c, i) => <button key={i} className="swatch" style={{ background: css(c) }} aria-pressed={!!curColor && same(c, curColor)} aria-label={`Colour ${i + 1}`} onClick={() => setColor(c)} />)}
                <button className="chip danger" onClick={() => del(selMark.id)}><Trash2 size={15} />Delete</button>
              </>
            ) : (
              <>
                {swatchFor && (swatchFor === 'hl' ? HL : INK).map((c, i) => <button key={i} className="swatch" style={{ background: css(c) }} aria-pressed={!!curColor && same(c, curColor)} aria-label={`Colour ${i + 1}`} onClick={() => setColor(c)} />)}
                <span className="ed-hint">{hint}</span>
              </>
            )}
          </div>
        )}
        <nav className="ed-dock" aria-label="Markup tools">
          {TOOLS.map(t => (
            <button key={t.id} aria-pressed={tool === t.id && !['sign', 'stamp', 'image'].includes(t.id)} onClick={() => chooseTool(t.id)} className={t.id === 'redact' ? 'red' : ''}>
              <t.icon size={20} />{t.label}
            </button>
          ))}
        </nav>
      </div>
      <input ref={imgInput} type="file" hidden accept="image/*" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pickImage(f) }} />
      {sheet === 'sign' && <SignSheet onClose={() => setSheet(null)} onPick={pickSig} />}
      {sheet === 'stamp' && <StampSheet onClose={() => setSheet(null)} onPick={pickStamp} />}
    </div>
  )
}

function MarkView({ m, editing }: { m: Mark; editing: boolean }) {
  switch (m.t) {
    case 'hl': return <g>{m.rects.map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill={css(m.color, 0.45)} style={{ mixBlendMode: 'multiply' }} />)}</g>
    case 'ul': case 'st': return <g>{m.rects.map((r, i) => { const y = m.t === 'ul' ? r.y + r.h * 0.96 : r.y + r.h * 0.55; return <line key={i} x1={r.x} x2={r.x + r.w} y1={y} y2={y} stroke={css(m.color)} strokeWidth={Math.max(0.8, r.h * 0.07)} /> })}</g>
    case 'ink': return <polyline points={m.pts.map(p => p.join(',')).join(' ')} fill="none" stroke={css(m.color)} strokeWidth={m.width} strokeLinecap="round" strokeLinejoin="round" />
    case 'box': return <rect x={m.x} y={m.y} width={m.w} height={m.h} fill="none" stroke={css(m.color)} strokeWidth={m.width} />
    case 'oval': return <ellipse cx={m.x + m.w / 2} cy={m.y + m.h / 2} rx={m.w / 2} ry={m.h / 2} fill="none" stroke={css(m.color)} strokeWidth={m.width} />
    case 'line': case 'arrow': {
      const a = Math.atan2(m.y2 - m.y1, m.x2 - m.x1), L = Math.max(8, m.width * 4)
      return <g stroke={css(m.color)} strokeWidth={m.width} strokeLinecap="round">
        <line x1={m.x1} y1={m.y1} x2={m.x2} y2={m.y2} />
        {m.t === 'arrow' && [-1, 1].map(s => <line key={s} x1={m.x2} y1={m.y2} x2={m.x2 - L * Math.cos(a + s * 0.45)} y2={m.y2 - L * Math.sin(a + s * 0.45)} />)}
      </g>
    }
    case 'text': return editing ? null : <text x={m.x} y={m.y} fill={css(m.color)} fontSize={m.size} fontFamily="Helvetica, Arial, sans-serif" style={{ whiteSpace: 'pre' }}>
      {m.text.split('\n').map((l, i) => <tspan key={i} x={m.x} y={m.y + m.size * BASE + i * m.size * LINE_H}>{l || ' '}</tspan>)}
    </text>
    case 'note': return <g transform={`translate(${m.x},${m.y}) scale(1.1)`}><rect x="1" y="1" width="18" height="18" fill={css(m.color)} stroke="#594d40" /><rect x="4" y="5.6" width="12" height="1.4" fill="#594d40" /><rect x="4" y="9.1" width="12" height="1.4" fill="#594d40" /><rect x="4" y="12.6" width="8" height="1.4" fill="#594d40" /></g>
    case 'img': return <image href={m.url} x={m.x} y={m.y} width={m.w} height={m.h} preserveAspectRatio="none" />
    case 'stamp': {
      const L = stampLayout(m)
      return <g transform={`translate(${m.x},${m.y})`} opacity={0.9} fill={css(m.color)} fontFamily="Helvetica, Arial, sans-serif" textAnchor="middle">
        <path d={stampPath(m.w, m.h)} fill="none" stroke={css(m.color)} strokeWidth={L.border} />
        <text x={m.w / 2} y={L.labelTop + L.labelSize * BASE} fontSize={L.labelSize} fontWeight={700}>{m.label}</text>
        {m.sub && <text x={m.w / 2} y={L.subTop + L.subSize * BASE} fontSize={L.subSize}>{m.sub}</text>}
      </g>
    }
    case 'redact': return <g><rect x={m.x} y={m.y} width={m.w} height={m.h} fill="url(#hatch)" opacity={0.85} /><rect x={m.x} y={m.y} width={m.w} height={m.h} fill="none" stroke="#d33" strokeWidth={1} strokeDasharray="4 3" /></g>
    case 'white': return <rect x={m.x} y={m.y} width={m.w} height={m.h} fill="#fff" stroke="#bbb" strokeWidth={0.6} strokeDasharray="3 3" />
  }
}

function Selection({ m, scale }: { m: Mark; scale: number }) {
  const b = bounds(m), p = 4 / scale, hs = 9 / scale
  return <g pointerEvents="none">
    <rect x={b.x - p} y={b.y - p} width={b.w + p * 2} height={b.h + p * 2} fill="none" stroke="var(--accent)" strokeWidth={1.5 / scale} strokeDasharray={`${5 / scale} ${4 / scale}`} />
    {resizable(m) && <rect x={b.x + b.w - hs / 2} y={b.y + b.h - hs / 2} width={hs} height={hs} rx={hs / 4} fill="var(--accent)" stroke="#fff" strokeWidth={1.5 / scale} />}
  </g>
}

function TextInput({ mark, W, H, scale, onChange, onDone }: { mark: Extract<Mark, { t: 'text' | 'note' }>; W: number; H: number; scale: number; onChange: (t: string) => void; onDone: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  if (mark.t === 'note') {
    return <div className="ed-note" style={{ left: `${Math.min(70, (mark.x / W) * 100)}%`, top: `${((mark.y + 26) / H) * 100}%` }}>
      <textarea ref={ref} value={mark.text} placeholder="Write a note…" aria-label="Note" onChange={e => onChange(e.target.value)} onBlur={onDone} rows={3} />
    </div>
  }
  return <textarea ref={ref} className="ed-text" value={mark.text} placeholder="Type here" aria-label="Text on the page" rows={Math.max(1, mark.text.split('\n').length)}
    style={{ left: `${(mark.x / W) * 100}%`, top: `${(mark.y / H) * 100}%`, fontSize: mark.size * scale, lineHeight: LINE_H, color: css(mark.color), minWidth: 120, width: Math.max(120, (mark.w + mark.size) * scale) }}
    onChange={e => onChange(e.target.value)} onBlur={onDone} onKeyDown={e => { if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur() }} />
}
