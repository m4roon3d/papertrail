import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { fmtBytes } from '../lib/util'
import { X } from 'lucide-react'
import { buzz } from '../lib/haptics'

/* ---------- toasts ---------- */
export interface Toast { id: number; text: string; action?: { label: string; run: () => void }; err?: boolean; ok?: boolean }
let toasts: Toast[] = []
const tsubs = new Set<() => void>()
let tid = 0
export function toast(text: string, o: { action?: Toast['action']; err?: boolean; ms?: number; ok?: boolean } = {}) {
  // a finished save or share gets a tick that draws itself, and a short "done" buzz
  const ok = o.ok ?? (!o.err && /^(Saved|Shared) /.test(text))
  const t: Toast = { id: ++tid, text, action: o.action, err: o.err, ok }
  if (ok) buzz('success')
  toasts = [...toasts.slice(-2), t]
  tsubs.forEach(f => f())
  setTimeout(() => dismiss(t.id), o.ms ?? (o.action ? 6000 : 3800))
}
function dismiss(id: number) { toasts = toasts.filter(t => t.id !== id); tsubs.forEach(f => f()) }
export function Toasts() {
  const list = useSyncExternalStore(cb => { tsubs.add(cb); return () => tsubs.delete(cb) }, () => toasts)
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map(t => (
        <div key={t.id} className={'toast' + (t.err ? ' err' : '')}>
          {t.ok && <svg className="tick" viewBox="0 0 24 24" aria-hidden><circle cx="12" cy="12" r="10.5" /><path d="M7 12.5l3.2 3.2L17.2 8.7" /></svg>}
          <p>{t.text}</p>
          {t.action && <button onClick={() => { t.action!.run(); dismiss(t.id) }}>{t.action.label}</button>}
        </div>
      ))}
    </div>
  )
}

/* ---------- sheet (bottom sheet on phones, dialog on wide screens) ---------- */
export function Sheet({ title, onClose: close, children, lede }: { title: string; onClose: () => void; children: ReactNode; lede?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [leaving, setLeaving] = useState(false)
  // slide away first, then really close
  const closeRef = useRef(close)
  closeRef.current = close
  const onClose = useCallback(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { closeRef.current(); return }
    setLeaving(true)
    setTimeout(() => closeRef.current(), 190)
  }, [])
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const first = ref.current?.querySelector<HTMLElement>('input:not([type=checkbox]), button.primary, button.accent')
    ;(first ?? ref.current)?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose() }
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('button, input, select, [tabindex]:not([tabindex="-1"])')].filter(x => !x.hasAttribute('disabled'))
        if (!f.length) return
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus() }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus() }
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => { document.removeEventListener('keydown', onKey, true); prev?.focus?.({ preventScroll: true }) }
  }, [onClose])
  return (
    <div className={'scrim' + (leaving ? ' leaving' : '')} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <div className="grab" />
        <div className="sheet-h">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={20} /></button>
        </div>
        {lede && <p className="lede">{lede}</p>}
        {children}
      </div>
    </div>
  )
}

/** A byte size that counts from one value to the next, so you see it shrink. */
export function CountBytes({ value, from, ms = 750 }: { value: number; from?: number; ms?: number }) {
  const [shown, setShown] = useState(from ?? value)
  const last = useRef(from ?? value)
  useEffect(() => {
    const a = last.current, b = value
    last.current = value
    if (a === b || matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(b); return }
    let raf = 0
    const t0 = performance.now()
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms)
      const e = 1 - Math.pow(1 - k, 3)
      setShown(a + (b - a) * e)
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value, ms])
  return <span className="count">{fmtBytes(Math.round(shown))}</span>
}

export function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <input type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} />
      <div><span>{label}</span>{hint && <small>{hint}</small>}</div>
    </label>
  )
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, l]) => <button key={v} aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  )
}

export function Busy({ text }: { text: string | null }) {
  if (!text) return null
  return <div className="busy" role="alert" aria-busy="true"><div><span className="spin" />{text}</div></div>
}

export function Progress({ value }: { value: number | null }) {
  return <div className={'progress' + (value == null ? ' indet' : '')} role="progressbar" aria-valuenow={value == null ? undefined : Math.round(value * 100)}><div style={{ width: `${(value ?? 0.3) * 100}%` }} /></div>
}

/* ---------- password prompt ---------- */
type Ask = { name: string; retry: boolean; resolve: (v: string | null) => void } | null
let ask: Ask = null
const asubs = new Set<() => void>()
export function askPassword(name: string, retry: boolean): Promise<string | null> {
  return new Promise(resolve => { ask = { name, retry, resolve }; asubs.forEach(f => f()) })
}
export function PasswordPrompt() {
  const a = useSyncExternalStore(cb => { asubs.add(cb); return () => asubs.delete(cb) }, () => ask)
  const [pw, setPw] = useState('')
  if (!a) return null
  const done = (v: string | null) => { a.resolve(v); ask = null; setPw(''); asubs.forEach(f => f()) }
  return (
    <Sheet title="This file is locked" onClose={() => done(null)} lede={<>Type the password for <b>{a.name}</b>. It stays on this device.</>}>
      <form onSubmit={e => { e.preventDefault(); if (pw) done(pw) }}>
        <label className="field"><span>Password</span>
          <input className="input" type="password" autoComplete="off" value={pw} onChange={e => setPw(e.target.value)} aria-invalid={a.retry} />
        </label>
        {a.retry && <p className="note warn" role="alert">That password didn’t work. Check the letters and try again.</p>}
        <div className="actions">
          <button type="button" className="btn" onClick={() => done(null)}>Skip file</button>
          <button className="btn primary" disabled={!pw}>Unlock</button>
        </div>
      </form>
    </Sheet>
  )
}

export function useMedia(q: string) {
  const [m, setM] = useState(() => matchMedia(q).matches)
  useEffect(() => { const mq = matchMedia(q); const f = () => setM(mq.matches); mq.addEventListener('change', f); return () => mq.removeEventListener('change', f) }, [q])
  return m
}
