import { useEffect, useRef, useState } from 'react'
import { get, set } from 'idb-keyval'
import { Camera, Eraser, Trash2 } from 'lucide-react'
import '@fontsource/great-vibes/latin-400.css'
import '@fontsource/dancing-script/latin-600.css'
import { Seg, Sheet, Toggle, toast } from './kit'
import type { Color } from '../lib/marks'

export interface SigPick { png: Uint8Array; w: number; h: number; url: string }
interface Saved { id: string; png: Uint8Array; w: number; h: number; initials: boolean }

const KEY = 'papertrail.signatures'
const INKS: [string, Color][] = [['Black', [0.08, 0.08, 0.1]], ['Blue', [0.1, 0.22, 0.65]]]
const hex = (c: Color) => `rgb(${c.map(v => Math.round(v * 255)).join(',')})`

/** Crop a canvas to its ink and return a transparent PNG. */
async function trimmed(c: HTMLCanvasElement): Promise<{ png: Uint8Array; w: number; h: number } | null> {
  const ctx = c.getContext('2d')!
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height)
  let x0 = width, y0 = height, x1 = -1, y1 = -1
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  }
  if (x1 < 0) return null
  const pad = 6
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad)
  const o = document.createElement('canvas')
  o.width = x1 - x0 + 1; o.height = y1 - y0 + 1
  o.getContext('2d')!.drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height)
  const blob: Blob = await new Promise(r => o.toBlob(b => r(b!), 'image/png'))
  return { png: new Uint8Array(await blob.arrayBuffer()), w: o.width / 4, h: o.height / 4 }
}

/** A photo of a signature on paper: keep the ink, drop the paper. */
async function fromPhoto(file: File, ink: Color): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as any)
  const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  const img = ctx.getImageData(0, 0, c.width, c.height)
  const d = img.data
  // local background estimate on a coarse grid copes with shadows on the paper
  const G = 32, gw = Math.ceil(c.width / G), gh = Math.ceil(c.height / G)
  const bg = new Float32Array(gw * gh)
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const vals: number[] = []
    for (let y = gy * G; y < Math.min(c.height, gy * G + G); y += 4) for (let x = gx * G; x < Math.min(c.width, gx * G + G); x += 4) {
      const i = (y * c.width + x) * 4
      vals.push(0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2])
    }
    vals.sort((a, b) => a - b)
    bg[gy * gw + gx] = vals[Math.floor(vals.length * 0.9)] || 255
  }
  const [r, g, b] = ink.map(v => v * 255)
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    const i = (y * c.width + x) * 4
    const l = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]
    const ref = bg[Math.floor(y / G) * gw + Math.floor(x / G)]
    const dark = Math.max(0, Math.min(1, (ref - l - 18) / 60))
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = Math.round(dark * 255)
  }
  ctx.putImageData(img, 0, 0)
  // scale up so trimmed() (which divides by 4) gives a sensible size
  const o = document.createElement('canvas')
  o.width = c.width * 2; o.height = c.height * 2
  o.getContext('2d')!.drawImage(c, 0, 0, o.width, o.height)
  return o
}

function toPick(s: { png: Uint8Array; w: number; h: number }): SigPick {
  return { ...s, url: URL.createObjectURL(new Blob([s.png as BlobPart], { type: 'image/png' })) }
}

export function SignSheet({ onClose, onPick }: { onClose: () => void; onPick: (s: SigPick) => void }) {
  const [saved, setSaved] = useState<Saved[] | null>(null)
  const [mode, setMode] = useState<'saved' | 'draw' | 'type' | 'photo'>('draw')
  const [ink, setInk] = useState(0)
  const [name, setName] = useState('')
  const [font, setFont] = useState<'Great Vibes' | 'Dancing Script'>('Great Vibes')
  const [keep, setKeep] = useState(true)
  const [initials, setInitials] = useState(false)
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null)
  const pad = useRef<HTMLCanvasElement>(null)
  const drawn = useRef(false)
  const urls = useRef<string[]>([])

  useEffect(() => {
    get<Saved[]>(KEY).then(l => { setSaved(l || []); if (l?.length) setMode('saved') }).catch(() => setSaved([]))
    return () => urls.current.forEach(u => URL.revokeObjectURL(u))
  }, [])

  // drawing pad
  useEffect(() => {
    if (mode !== 'draw') return
    const c = pad.current!
    const r = c.getBoundingClientRect()
    c.width = r.width * 4; c.height = r.height * 4
    drawn.current = false
    const ctx = c.getContext('2d')!
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    let last: [number, number, number] | null = null
    const xy = (e: PointerEvent): [number, number] => { const b = c.getBoundingClientRect(); return [(e.clientX - b.left) * 4, (e.clientY - b.top) * 4] }
    const down = (e: PointerEvent) => { e.preventDefault(); c.setPointerCapture(e.pointerId); const [x, y] = xy(e); last = [x, y, performance.now()] }
    const move = (e: PointerEvent) => {
      if (!last) return
      const [x, y] = xy(e)
      const t = performance.now()
      const speed = Math.hypot(x - last[0], y - last[1]) / Math.max(1, t - last[2])
      ctx.strokeStyle = hex(INKS[ink][1])
      ctx.lineWidth = Math.max(8, Math.min(16, 18 - speed * 2)) * (e.pressure && e.pointerType === 'pen' ? 0.5 + e.pressure : 1)
      ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(x, y); ctx.stroke()
      last = [x, y, t]; drawn.current = true
    }
    const up = () => { last = null }
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up)
    return () => { c.removeEventListener('pointerdown', down); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', up) }
  }, [mode, ink])

  const store = async (s: { png: Uint8Array; w: number; h: number }) => {
    if (!keep) return
    const l = [{ id: String(Date.now()), ...s, initials }, ...(saved || [])].slice(0, 8)
    await set(KEY, l).catch(() => {})
  }

  const use = async () => {
    let s: { png: Uint8Array; w: number; h: number } | null = null
    if (mode === 'draw') {
      if (!drawn.current) { toast('Draw your signature in the box first.'); return }
      s = await trimmed(pad.current!)
    } else if (mode === 'type') {
      if (!name.trim()) { toast('Type your name first.'); return }
      await document.fonts.load(`120px "${font}"`).catch(() => {})
      const c = document.createElement('canvas')
      const ctx = c.getContext('2d')!
      const px = 160
      ctx.font = `${font === 'Dancing Script' ? 600 : 400} ${px}px "${font}"`
      c.width = Math.ceil(ctx.measureText(name).width + px); c.height = Math.ceil(px * 1.6)
      ctx.font = `${font === 'Dancing Script' ? 600 : 400} ${px}px "${font}"`
      ctx.fillStyle = hex(INKS[ink][1])
      ctx.fillText(name.trim(), px / 2, px * 1.1)
      s = await trimmed(c)
    } else if (mode === 'photo') {
      if (!photo) { toast('Take or pick a photo first.'); return }
      s = await trimmed(photo)
    }
    if (!s) { toast('Nothing to use yet.'); return }
    store(s)
    const p = toPick(s); urls.current = urls.current.filter(u => u !== p.url)
    onPick(p)
  }

  const remove = async (id: string) => {
    const l = (saved || []).filter(x => x.id !== id)
    setSaved(l); await set(KEY, l).catch(() => {})
    if (!l.length) setMode('draw')
  }

  const opts: ['saved' | 'draw' | 'type' | 'photo', string][] = [['draw', 'Draw'], ['type', 'Type'], ['photo', 'Photo']]
  if (saved?.length) opts.unshift(['saved', 'Saved'])
  return (
    <Sheet title="Add a signature" onClose={onClose} lede="Your signatures are kept only on this device.">
      <Seg label="How to sign" value={mode} onChange={setMode} options={opts} />
      {mode === 'saved' && saved && (
        <div className="sigs">
          {saved.map(s => {
            const u = URL.createObjectURL(new Blob([s.png as BlobPart], { type: 'image/png' })); urls.current.push(u)
            return <div className="sig" key={s.id}>
              <button className="sig-pick" onClick={() => onPick(toPick(s))} aria-label={s.initials ? 'Use these initials' : 'Use this signature'}><img src={u} alt="" /></button>
              {s.initials && <small>Initials</small>}
              <button className="icon-btn sm" onClick={() => remove(s.id)} aria-label="Delete this saved signature"><Trash2 size={16} /></button>
            </div>
          })}
        </div>
      )}
      {mode === 'draw' && <div className="pad-wrap">
        <canvas ref={pad} className="pad" aria-label="Signature pad. Draw with your finger, pen or mouse." />
        <div className="pad-line" />
        <button className="chip pad-clear" onClick={() => { const c = pad.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); drawn.current = false }}><Eraser size={14} />Clear</button>
      </div>}
      {mode === 'type' && <>
        <label className="field"><span>Your name</span><input className="input" value={name} onChange={e => setName(e.target.value)} autoComplete="name" /></label>
        <div className="choices">
          {(['Great Vibes', 'Dancing Script'] as const).map(f => (
            <button key={f} className="choice" aria-pressed={font === f} onClick={() => setFont(f)}>
              <span style={{ fontFamily: `"${f}"`, fontSize: 30, fontWeight: f === 'Dancing Script' ? 600 : 400, color: hex(INKS[ink][1]) }}>{name.trim() || 'Your name'}</span>
            </button>
          ))}
        </div>
      </>}
      {mode === 'photo' && <>
        <p className="note">Sign on plain white paper, then take a photo of it. The paper is removed so only the ink stays.</p>
        <label className="btn" style={{ width: '100%', marginBottom: 12 }}>
          <Camera size={18} />{photo ? 'Take another photo' : 'Take or pick a photo'}
          <input type="file" accept="image/*" capture="environment" hidden onChange={async e => {
            const f = e.target.files?.[0]; e.target.value = ''
            if (f) try { setPhoto(await fromPhoto(f, INKS[ink][1])) } catch { toast('That photo couldn’t be opened.', { err: true }) }
          }} />
        </label>
        {photo && <div className="pad-wrap checker"><img src={photo.toDataURL('image/png')} alt="Your signature with the paper removed" style={{ maxWidth: '100%', maxHeight: 160 }} /></div>}
      </>}
      {mode !== 'saved' && <>
        <Seg label="Ink" value={String(ink)} onChange={v => setInk(+v)} options={INKS.map(([n], i) => [String(i), n] as [string, string])} />
        <Toggle label="Save for next time" hint="Kept on this device only" checked={keep} onChange={setKeep} />
        {keep && <Toggle label="These are my initials" checked={initials} onChange={setInitials} />}
        <div className="actions"><button className="btn primary" onClick={use}>Place on page</button></div>
      </>}
    </Sheet>
  )
}

const PRESETS: [string, Color][] = [
  ['APPROVED', [0.12, 0.5, 0.27]], ['RECEIVED', [0.13, 0.32, 0.7]], ['PAID', [0.12, 0.5, 0.27]], ['VERIFIED', [0.13, 0.32, 0.7]],
  ['REJECTED', [0.75, 0.14, 0.12]], ['CONFIDENTIAL', [0.75, 0.14, 0.12]], ['DRAFT', [0.42, 0.4, 0.38]], ['COPY', [0.42, 0.4, 0.38]]
]
export const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

export function StampSheet({ onClose, onPick }: { onClose: () => void; onPick: (label: string, sub: string, color: Color) => void }) {
  const [date, setDate] = useState(true)
  const [own, setOwn] = useState('')
  const [ownColor, setOwnColor] = useState(1)
  const sub = date ? today() : ''
  return (
    <Sheet title="Add a stamp" onClose={onClose}>
      <div className="stamps">
        {PRESETS.map(([l, c]) => (
          <button key={l} className="stamp-pick" style={{ color: hex(c), borderColor: hex(c) }} onClick={() => onPick(l, sub, c)}>
            <b>{l}</b>{sub && <small>{sub}</small>}
          </button>
        ))}
      </div>
      <Toggle label="Add today’s date" checked={date} onChange={setDate} />
      <label className="field"><span>Or your own words</span>
        <div style={{ display: 'flex', gap: 8 }}>
          <input className="input" value={own} onChange={e => setOwn(e.target.value)} placeholder="e.g. Checked and filed" />
          <button className="btn" disabled={!own.trim()} onClick={() => onPick(own.trim(), sub, PRESETS[ownColor][1])}>Add</button>
        </div>
      </label>
      <Seg label="Colour for your own stamp" value={String(ownColor)} onChange={v => setOwnColor(+v)} options={[['0', 'Green'], ['1', 'Blue'], ['4', 'Red'], ['6', 'Grey']]} />
    </Sheet>
  )
}
