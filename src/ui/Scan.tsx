import { useCallback, useEffect, useRef, useState } from 'react'
import { X, Images, Zap, ZapOff, Crop, RotateCw, Trash2, ChevronLeft, ArrowLeft, Check, Camera, ScanLine } from 'lucide-react'
import { detectQuad, fullQuad, loadCv, quadSize, type Quad } from '../lib/scan/detect'
import { applyFilter, FILTER_LABEL, type Filter } from '../lib/scan/filters'
import { mu } from '../lib/mu'
import { imagesToPdf, type PaperChoice, type PreparedImage } from '../lib/engine'
import { uid } from '../lib/util'
import { toast } from './kit'
import { getSettings, setSetting } from '../lib/settings'
import { buzz } from '../lib/haptics'

type Mode = 'doc' | 'photo'
interface Item {
  id: string
  blob: Blob
  w: number
  h: number
  quad: Quad
  auto: boolean
  found?: Quad
  filter: Filter
  rot: number
  mode: Mode
  out?: { url: string; bytes: Uint8Array; w: number; h: number }
}

const MAX_SIDE = 4096

async function blobToCanvas(blob: Blob, max = MAX_SIDE): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' } as any)
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  return c
}
const toBlob = (c: HTMLCanvasElement, type = 'image/jpeg', q = 0.9) => new Promise<Blob>(r => c.toBlob(b => r(b!), type, q))

/** The page outline the live camera view last showed, in the video frame's pixels. */
export interface Hint { quad: Quad; w: number; h: number }

export async function makeItem(src: Blob | HTMLCanvasElement, mode: Mode, hint?: Hint | null): Promise<Item> {
  const c = src instanceof HTMLCanvasElement ? src : await blobToCanvas(src)
  let quad: Quad | null = null
  if (mode === 'doc' && getSettings().autoCrop) {
    try { quad = detectQuad((await loadCv()).cv, c) } catch (e) { console.warn('auto crop unavailable', e) }
    // the photo didn't give a clear outline, but the camera view had one a moment ago: use that.
    // The preview is usually the middle of the photo, cut to a wider or taller shape.
    if (!quad && hint) {
      const k = Math.min(c.width / hint.w, c.height / hint.h)
      const ox = (c.width - hint.w * k) / 2, oy = (c.height - hint.h * k) / 2
      quad = hint.quad.map(p => [ox + p[0] * k, oy + p[1] * k]) as Quad
    }
  }
  const blob = await toBlob(c, 'image/jpeg', 0.93)
  const it: Item = { id: uid('scan'), blob, w: c.width, h: c.height, quad: quad ?? fullQuad(c.width, c.height), auto: !!quad, found: quad ?? undefined, filter: mode === 'doc' ? getSettings().scanFilter : 'original', rot: 0, mode }
  c.width = c.height = 0
  return it
}

export async function processItem(it: Item): Promise<NonNullable<Item['out']>> {
  const c = await blobToCanvas(it.blob)
  let ctx = c.getContext('2d', { willReadFrequently: true })!
  let img = ctx.getImageData(0, 0, c.width, c.height)
  const q = it.quad
  const isFull = q.every((p, i) => Math.abs(p[0] - fullQuad(c.width, c.height)[i][0]) < 2 && Math.abs(p[1] - fullQuad(c.width, c.height)[i][1]) < 2)
  if (!isFull) {
    const { w, h } = quadSize(q)
    // up to A4 at 300 dpi
    const s = Math.min(1, 3508 / Math.max(w, h))
    const r = await mu.warp(img.data, c.width, c.height, q, Math.round(w * s), Math.round(h * s))
    img = new ImageData(new Uint8ClampedArray(r.rgba), r.w, r.h)
  }
  img = applyFilter(img, it.filter)
  const rot = ((it.rot % 360) + 360) % 360
  const odd = rot === 90 || rot === 270
  const tmp = document.createElement('canvas')
  tmp.width = img.width; tmp.height = img.height
  tmp.getContext('2d')!.putImageData(img, 0, 0)
  const out = document.createElement('canvas')
  out.width = odd ? img.height : img.width; out.height = odd ? img.width : img.height
  ctx = out.getContext('2d')!
  ctx.translate(out.width / 2, out.height / 2)
  ctx.rotate(rot * Math.PI / 180)
  ctx.drawImage(tmp, -img.width / 2, -img.height / 2)
  const blob = await toBlob(out, 'image/jpeg', it.filter === 'bw' ? 0.82 : 0.9)
  const res = { url: URL.createObjectURL(blob), bytes: new Uint8Array(await blob.arrayBuffer()), w: out.width, h: out.height }
  for (const x of [c, tmp, out]) x.width = x.height = 0
  return res
}

export function Scan({ onClose, onDone }: { onClose: () => void; onDone: (bytes: Uint8Array, name: string) => void }) {
  const [mode, setMode] = useState<Mode>('doc')
  const [items, setItems] = useState<Item[]>([])
  const [stage, setStage] = useState<'camera' | 'review' | string>('camera')
  const itemsRef = useRef(items)
  itemsRef.current = items

  const update = useCallback(async (it: Item) => {
    setItems(list => list.map(x => (x.id === it.id ? { ...it, out: undefined } : x)))
    try {
      const out = await processItem(it)
      setItems(list => list.map(x => (x.id === it.id && x.quad === it.quad && x.filter === it.filter && x.rot === it.rot ? { ...x, out } : x)))
    } catch (e: any) { toast('Couldn’t process that page: ' + e.message, { err: true }) }
  }, [])

  const add = useCallback(async (src: Blob | HTMLCanvasElement, hint?: Hint | null) => {
    const it = await makeItem(src, mode, hint)
    setItems(list => [...list, it])
    update(it)
    return it
  }, [mode, update])

  useEffect(() => () => itemsRef.current.forEach(i => i.out && URL.revokeObjectURL(i.out.url)), [])

  const importInput = useRef<HTMLInputElement>(null)
  const onImport = async (files: File[]) => {
    for (const f of files) { try { await add(f) } catch { toast(`Couldn’t read ${f.name}`, { err: true }) } }
    if (files.length) setStage('review')
  }

  const editing = items.find(i => i.id === stage)
  return (
    <div className="scan" role="dialog" aria-label="Scan">
      <input ref={importInput} type="file" accept="image/*" multiple hidden onChange={e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; onImport(f) }} />
      {editing ? (
        <Editor item={editing} onCancel={() => setStage('review')} onSave={it => { update(it); setStage('review') }}
          onDelete={() => { setItems(l => l.filter(x => x.id !== editing.id)); setStage(items.length > 1 ? 'review' : 'camera') }} />
      ) : stage === 'review' ? (
        <Review items={items} mode={mode}
          onBack={() => setStage('camera')} onEdit={id => setStage(id)}
          onDelete={id => setItems(l => l.filter(x => x.id !== id))}
          onMove={(id, d) => setItems(l => { const i = l.findIndex(x => x.id === id); const j = i + d; if (j < 0 || j >= l.length) return l; const c = [...l]; [c[i], c[j]] = [c[j], c[i]]; return c })}
          onDone={async paper => {
            const ready = items.filter(i => i.out)
            const prepared: PreparedImage[] = ready.map(i => ({ bytes: i.out!.bytes, kind: 'jpg', w: i.out!.w, h: i.out!.h }))
            const bytes = await imagesToPdf(prepared, paper, 0)
            const d = new Date()
            onDone(bytes, `Scan ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${d.toTimeString().slice(0, 5).replace(':', '.')}`)
          }}
          onClose={onClose} />
      ) : (
        <CameraView mode={mode} setMode={setMode} items={items} onClose={onClose}
          onShot={add} onImport={() => importInput.current?.click()} onReview={() => setStage('review')} />
      )}
    </div>
  )
}

function CameraView({ mode, setMode, items, onClose, onShot, onImport, onReview }: {
  mode: Mode; setMode: (m: Mode) => void; items: Item[]; onClose: () => void
  onShot: (c: Blob | HTMLCanvasElement, hint?: Hint | null) => Promise<Item>; onImport: () => void; onReview: () => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [quad, setQuad] = useState<Quad | null>(null)
  const [torch, setTorch] = useState<boolean | null>(null)
  const [flash, setFlash] = useState(0)
  const [busy, setBusy] = useState(false)

  const start = useCallback(async () => {
    setErr(null)
    if (!navigator.mediaDevices?.getUserMedia) { setErr('none'); return }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false })
      setStream(s)
      const track = s.getVideoTracks()[0]
      const caps: any = track.getCapabilities?.() ?? {}
      // keep the page in focus as you move
      if (caps.focusMode?.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] }).catch(() => {})
      setTorch(caps.torch ? false : null)
    } catch (e: any) {
      setErr(e?.name === 'NotAllowedError' ? 'denied' : 'none')
    }
  }, [])
  useEffect(() => { start() }, [start])
  useEffect(() => () => stream?.getTracks().forEach(t => t.stop()), [stream])
  useEffect(() => { if (video.current && stream) { video.current.srcObject = stream; video.current.play().catch(() => {}) } }, [stream])

  // live outline of the page: steadied over a few frames so it doesn't flicker
  const [finder, setFinder] = useState<'off' | 'loading' | 'ready' | 'failed'>('off')
  const live = useRef<Hint | null>(null)
  const autoCrop = getSettings().autoCrop
  // auto shutter: once the outline holds still for a moment, the photo takes itself
  const [auto, setAuto] = useState(() => getSettings().autoShutter)
  const [arming, setArming] = useState(false)
  const shootRef = useRef<() => void>(() => {})
  const autoRef = useRef(auto)
  autoRef.current = auto
  useEffect(() => {
    if (!stream || mode !== 'doc' || !autoCrop) { setQuad(null); live.current = null; setFinder('off'); return }
    let alive = true
    const c = document.createElement('canvas')
    let timer = 0
    let shown: Quad | null = null
    let misses = 0, hits = 0
    let prev: Quad | null = null, steadySince = 0, armed = true
    setFinder('loading')
    const tick = async () => {
      const v = video.current
      if (!alive) return
      let cv: any
      try { cv = (await loadCv()).cv; if (alive) setFinder('ready') } catch (e) { console.warn('page finder failed to start', e); if (alive) setFinder('failed'); return }
      if (v && v.videoWidth) {
        const s = 560 / Math.max(v.videoWidth, v.videoHeight)
        c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s)
        c.getContext('2d', { willReadFrequently: true })!.drawImage(v, 0, 0, c.width, c.height)
        let q: Quad | null = null
        try { q = detectQuad(cv, c) } catch { /* keep the last outline */ }
        if (q) {
          const full = q.map(p => [p[0] / s, p[1] / s]) as Quad
          const near = shown && full.every((p, i) => Math.hypot(p[0] - shown![i][0], p[1] - shown![i][1]) < Math.max(v.videoWidth, v.videoHeight) * 0.08)
          hits = near || !shown ? hits + 1 : 1
          misses = 0
          // ease toward a nearby outline; jump to a new one only once it's been seen twice
          if (near) shown = shown!.map((p, i) => [p[0] * 0.4 + full[i][0] * 0.6, p[1] * 0.4 + full[i][1] * 0.6]) as Quad
          else if (!shown || hits >= 2) shown = full
        } else if (++misses >= 3) { shown = null; hits = 0 }
        live.current = shown ? { quad: shown, w: v.videoWidth, h: v.videoHeight } : null
        if (alive) setQuad(shown)
        // steady means every corner stayed within about 1.5% of the picture since the last look
        const big = Math.max(v.videoWidth, v.videoHeight)
        const moved = shown && prev ? Math.max(...shown.map((p, k) => Math.hypot(p[0] - prev![k][0], p[1] - prev![k][1]))) / big : 1
        if (!shown || moved > 0.12) armed = true // a new page, or the old one moved away: ready again
        const steady = !!shown && moved < 0.015 && armed && autoRef.current
        if (steady) {
          if (!steadySince) { steadySince = performance.now(); if (alive) setArming(true) }
          else if (performance.now() - steadySince > 1300) { armed = false; steadySince = 0; if (alive) setArming(false); shootRef.current() }
        } else if (steadySince) { steadySince = 0; if (alive) setArming(false) }
        prev = shown
      }
      timer = window.setTimeout(tick, 300)
    }
    tick()
    return () => { alive = false; clearTimeout(timer) }
  }, [stream, mode, autoCrop])

  const shoot = async () => {
    const v = video.current
    if (!v || !stream || busy) return
    setBusy(true)
    setFlash(f => f + 1)
    buzz('tap')
    try {
      let src: Blob | HTMLCanvasElement
      const track = stream.getVideoTracks()[0]
      const IC = (window as any).ImageCapture
      const hint = live.current
      try {
        if (!IC) throw 0
        const ic = new IC(track)
        // ask for the camera's full photo size, not the preview's
        const pc = await ic.getPhotoCapabilities?.().catch(() => null)
        const settings = pc?.imageWidth?.max ? { imageWidth: pc.imageWidth.max, imageHeight: pc.imageHeight?.max } : undefined
        src = await ic.takePhoto(settings).catch(() => ic.takePhoto())
      } catch {
        const c = document.createElement('canvas')
        c.width = v.videoWidth; c.height = v.videoHeight
        c.getContext('2d')!.drawImage(v, 0, 0)
        src = c
      }
      await onShot(src, hint)
    } catch (e: any) {
      toast('The photo didn’t work. Try again.', { err: true })
    } finally { setBusy(false) }
  }

  shootRef.current = shoot

  const setTorchOn = async (on: boolean) => {
    try { await (stream!.getVideoTracks()[0] as any).applyConstraints({ advanced: [{ torch: on }] }); setTorch(on) } catch { setTorch(null) }
  }

  const last = items[items.length - 1]
  return (
    <>
      <div className="sbar">
        <button className="icon-btn" onClick={onClose} aria-label="Close scanner"><X size={22} /></button>
        <div className="modes" role="group" aria-label="What are you scanning?">
          <button aria-pressed={mode === 'doc'} onClick={() => setMode('doc')}>Document</button>
          <button aria-pressed={mode === 'photo'} onClick={() => setMode('photo')}>Photo</button>
        </div>
        {mode === 'doc' && autoCrop && <button className={'auto-pill' + (auto ? ' on' : '')} aria-pressed={auto} onClick={() => { setAuto(!auto); setSetting('autoShutter', !auto) }} title="Take the photo by itself when the page is steady">Auto</button>}
        {torch != null ? <button className="icon-btn" onClick={() => setTorchOn(!torch)} aria-label={torch ? 'Turn torch off' : 'Turn torch on'}>{torch ? <Zap size={20} /> : <ZapOff size={20} />}</button> : <span style={{ width: 44 }} />}
      </div>
      <div className="view">
        {err ? (
          <div className="empty">
            <Camera size={40} />
            <b style={{ color: '#f3f0eb', fontSize: 17 }}>{err === 'denied' ? 'Camera access is off' : 'No camera found'}</b>
            <span>{err === 'denied' ? 'Allow the camera for papertrail in your settings, or pick photos you already took. Documents in them are cropped and cleaned up too.' : 'Pick photos you already took. Documents in them are found, cropped and cleaned up.'}</span>
            <div style={{ display: 'flex', gap: 8 }}>
              {err === 'denied' && <button className="btn" onClick={start}>Try again</button>}
              <button className="btn accent" onClick={onImport}><Images size={18} />Pick photos</button>
            </div>
          </div>
        ) : (
          <div style={{ position: 'relative', display: 'grid', placeItems: 'center', maxWidth: '100%', maxHeight: '100%' }}>
            <video ref={video} playsInline muted aria-label="Camera preview" />
            {quad && video.current?.videoWidth ? (
              <svg className="overlay" viewBox={`0 0 ${video.current.videoWidth} ${video.current.videoHeight}`} preserveAspectRatio="none" aria-hidden>
                <polygon points={quad.map(p => p.join(',')).join(' ')} fill="rgba(217,98,43,.18)" stroke="#f0814a" strokeWidth={Math.max(3, video.current.videoWidth / 200)} strokeLinejoin="round" />
              </svg>
            ) : null}
            {flash > 0 && <div key={flash} className="flash" />}
          </div>
        )}
        {!err && stream && <span className="hint">{mode !== 'doc' ? 'Tap the button to take a photo'
          : !autoCrop ? 'Take the photo, then drag the corners to crop'
          : finder === 'loading' ? 'Getting the page finder ready…'
          : finder === 'failed' ? 'The page finder couldn’t start here. Drag the corners after each photo'
          : quad ? (auto ? 'Page found. Hold still and it takes the photo' : 'Page found. Hold steady and tap the button') : 'Looking for the page. A darker surface helps'}</span>}
      </div>
      <div className="controls">
        {last ? (
          <button className="stack" onClick={onReview} aria-label={`Review ${items.length} scanned ${items.length === 1 ? 'page' : 'pages'}`}>
            {last.out ? <img key={last.id} src={last.out.url} alt="" /> : <span className="spin" style={{ display: 'block', margin: 'auto' }} />}
            <b key={items.length}>{items.length}</b>
          </button>
        ) : (
          <button className="icon-btn" style={{ justifySelf: 'start' }} onClick={onImport} aria-label="Pick photos from your gallery"><Images size={24} /></button>
        )}
        <button className={'shutter' + (arming && !busy ? ' arming' : '')} onClick={shoot} disabled={!!err || !stream || busy} aria-label="Take photo" />
        {items.length ? <button className="btn accent done" onClick={onReview}><Check size={18} />Done</button>
          : <button className="icon-btn" style={{ justifySelf: 'end' }} onClick={onImport} aria-label="Pick photos"><ScanLine size={22} /></button>}
      </div>
    </>
  )
}

function Review({ items, mode, onBack, onEdit, onDelete, onMove, onDone, onClose }: {
  items: Item[]; mode: Mode; onBack: () => void; onEdit: (id: string) => void; onDelete: (id: string) => void
  onMove: (id: string, d: number) => void; onDone: (p: PaperChoice) => Promise<void>; onClose: () => void
}) {
  const [paper, setPaper] = useState<PaperChoice>(mode === 'doc' ? getSettings().scanPaper : 'fit')
  const [busy, setBusy] = useState(false)
  const waiting = items.some(i => !i.out)
  return (
    <>
      <div className="sbar">
        <button className="icon-btn" onClick={onBack} aria-label="Scan more"><ArrowLeft size={22} /></button>
        <b style={{ flex: 1 }}>{items.length} {items.length === 1 ? 'page' : 'pages'}</b>
        <button className="icon-btn" onClick={onClose} aria-label="Close scanner"><X size={22} /></button>
      </div>
      <div className="review">
        {items.map((it, i) => (
          <figure key={it.id}>
            <button className="img" onClick={() => onEdit(it.id)} aria-label={`Edit page ${i + 1}`}>
              {it.out ? <img src={it.out.url} alt={`Scanned page ${i + 1}`} /> : <div style={{ aspectRatio: '.75', display: 'grid', placeItems: 'center' }}><span className="spin" /></div>}
            </button>
            <figcaption>
              <button className="icon-btn" onClick={() => onMove(it.id, -1)} disabled={i === 0} aria-label={`Move page ${i + 1} earlier`}><ChevronLeft size={18} /></button>
              <button className="icon-btn" onClick={() => onEdit(it.id)} aria-label={`Crop and adjust page ${i + 1}`}><Crop size={18} /></button>
              <button className="icon-btn" onClick={() => onDelete(it.id)} aria-label={`Delete page ${i + 1}`}><Trash2 size={18} /></button>
            </figcaption>
          </figure>
        ))}
      </div>
      <div style={{ padding: '10px 16px calc(16px + var(--safe-b))', display: 'grid', gap: 10 }}>
        <div className="modes" role="group" aria-label="Page size" style={{ margin: '0 auto' }}>
          {([['a4', 'A4'], ['letter', 'Letter'], ['fit', 'Fit to photo']] as [PaperChoice, string][]).map(([v, l]) =>
            <button key={v} aria-pressed={paper === v} onClick={() => setPaper(v)}>{l}</button>)}
        </div>
        <button className="btn accent block" disabled={!items.length || waiting || busy} onClick={async () => { setBusy(true); try { await onDone(paper) } finally { setBusy(false) } }}>
          {waiting ? 'Cleaning up pages…' : busy ? 'Making PDF…' : `Add ${items.length} ${items.length === 1 ? 'page' : 'pages'} to PDF`}
        </button>
      </div>
    </>
  )
}

function Editor({ item, onCancel, onSave, onDelete }: { item: Item; onCancel: () => void; onSave: (it: Item) => void; onDelete: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [quad, setQuad] = useState<Quad>(item.quad)
  const [filter, setFilter] = useState<Filter>(item.filter)
  const [rot, setRot] = useState(item.rot)
  const [box, setBox] = useState<DOMRect | null>(null)
  const [parent, setParent] = useState<DOMRect | null>(null)
  const drag = useRef<number | null>(null)

  useEffect(() => {
    let alive = true
    blobToCanvas(item.blob, 1600).then(c => {
      const el = canvas.current
      if (!alive || !el) return
      el.width = c.width; el.height = c.height
      el.getContext('2d')!.drawImage(c, 0, 0)
      requestAnimationFrame(measure)
    })
    const measure = () => { if (canvas.current) { setBox(canvas.current.getBoundingClientRect()); setParent(canvas.current.parentElement!.getBoundingClientRect()) } }
    window.addEventListener('resize', measure)
    return () => { alive = false; window.removeEventListener('resize', measure) }
  }, [item.blob])

  const scale = box ? box.width / item.w : 1
  const toScreen = (p: [number, number]) => box && parent ? [box.left - parent.left + p[0] * scale, box.top - parent.top + p[1] * scale] : [0, 0]
  const move = (e: React.PointerEvent) => {
    if (drag.current == null || !box) return
    const x = Math.max(0, Math.min(item.w, (e.clientX - box.left) / scale))
    const y = Math.max(0, Math.min(item.h, (e.clientY - box.top) / scale))
    setQuad(q => q.map((p, i) => (i === drag.current ? [x, y] : p)) as Quad)
  }
  const isFull = quad.every((p, i) => p[0] === fullQuad(item.w, item.h)[i][0] && p[1] === fullQuad(item.w, item.h)[i][1])

  return (
    <>
      <div className="sbar">
        <button className="icon-btn" onClick={onCancel} aria-label="Back without changes"><ArrowLeft size={22} /></button>
        <b style={{ flex: 1 }}>Crop and adjust</b>
        <button className="icon-btn" onClick={() => setRot(r => r + 90)} aria-label="Turn right"><RotateCw size={20} /></button>
        <button className="icon-btn" onClick={onDelete} aria-label="Delete this page"><Trash2 size={20} /></button>
      </div>
      <div className="edit" onPointerMove={move} onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}>
        <canvas ref={canvas} aria-label="Photo to crop" />
        {box && (
          <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} aria-hidden>
            <polygon points={quad.map(p => toScreen(p).join(',')).join(' ')} fill="rgba(217,98,43,.15)" stroke="#f0814a" strokeWidth="2.5" />
          </svg>
        )}
        {box && quad.map((p, i) => {
          const [x, y] = toScreen(p)
          return <div key={i} className="handle" style={{ left: x, top: y }} role="slider" aria-label={['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner'][i]}
            aria-valuetext={`${Math.round(p[0])}, ${Math.round(p[1])}`} tabIndex={0}
            onKeyDown={e => {
              const d = e.shiftKey ? 20 : 4
              const k: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }
              if (k[e.key]) { e.preventDefault(); setQuad(q => q.map((pp, j) => j === i ? [Math.max(0, Math.min(item.w, pp[0] + k[e.key][0] / scale)), Math.max(0, Math.min(item.h, pp[1] + k[e.key][1] / scale))] : pp) as Quad) }
            }}
            onPointerDown={e => { e.preventDefault(); (e.target as Element).setPointerCapture(e.pointerId); drag.current = i }}
            onPointerMove={move} onPointerUp={() => (drag.current = null)} />
        })}
      </div>
      <div className="filters" role="group" aria-label="Look">
        {(Object.keys(FILTER_LABEL) as Filter[]).map(f => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{FILTER_LABEL[f]}</button>)}
      </div>
      <div style={{ display: 'flex', gap: 10, padding: '4px 16px calc(16px + var(--safe-b))' }}>
        <button className="btn" style={{ flex: 1 }} onClick={async () => {
          if (!isFull) { setQuad(fullQuad(item.w, item.h)); return }
          let q = item.found ?? null
          if (!q) {
            try { const c = await blobToCanvas(item.blob); q = detectQuad((await loadCv()).cv, c); c.width = c.height = 0 } catch { q = null }
          }
          if (q) setQuad(q)
          else toast('I couldn’t find the page’s edges in this photo. Drag the corners to crop.')
        }}>{isFull ? 'Auto crop' : 'No crop'}</button>
        <button className="btn accent" style={{ flex: 1 }} onClick={() => onSave({ ...item, quad, filter, rot })}><Check size={18} />Done</button>
      </div>
    </>
  )
}
