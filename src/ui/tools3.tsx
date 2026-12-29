import { useEffect, useMemo, useState } from 'react'
import { PDFDocument, PDFName, PDFTextField, PDFCheckBox, PDFDropdown, PDFRadioGroup, PDFOptionList, PDFSignature, type PDFField } from 'pdf-lib'
import { ImagePlus, PenLine, ScanText } from 'lucide-react'
import * as S from '../lib/store'
import { useStore } from '../lib/store'
import { Progress, Seg, Sheet, Toggle, toast } from './kit'
import { addPageNumbers, addWatermark, numberLabel, type Color, type NumFormat, type NumPos } from '../lib/marks'
import { mu } from '../lib/mu'
import { prepareImage } from '../lib/engine'
import { KIND_LABEL, type Kind } from '../lib/sensitive'

const selIndexes = () => {
  const st = S.getState()
  return st.selected.size ? new Set(st.pages.map((p, i) => (st.selected.has(p.key) ? i : -1)).filter(i => i >= 0)) : undefined
}

async function bake(label: string, fn: (b: Uint8Array) => Promise<Uint8Array>, done: string) {
  S.setBusy(label)
  try {
    const out = await fn(await S.buildPlain())
    await S.replaceAll(out)
    toast(done, { action: { label: 'Undo', run: S.undo } })
    return true
  } catch (e: any) {
    toast('That didn’t work: ' + e.message, { err: true })
    return false
  } finally { S.setBusy(null) }
}

/* ---------------- page numbers ---------------- */
const POS: [NumPos, string][] = [['tl', 'Top left'], ['tc', 'Top middle'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['bc', 'Bottom middle'], ['br', 'Bottom right']]
export function NumbersSheet({ onClose }: { onClose: () => void }) {
  const count = useStore(s => s.pages.length)
  const selCount = useStore(s => s.selected.size)
  const [pos, setPos] = useState<NumPos>('bc')
  const [format, setFormat] = useState<NumFormat>('page-n-of')
  const [start, setStart] = useState('1')
  const [from, setFrom] = useState('1')
  const [size, setSize] = useState<'9' | '11' | '14'>('11')
  const [only, setOnly] = useState(false)
  const st = Math.max(0, parseInt(start) || 1), fr = Math.max(1, parseInt(from) || 1)
  return (
    <Sheet title="Page numbers" onClose={onClose} lede="Numbers are written onto the pages, so every app shows them.">
      <div className="posgrid" role="group" aria-label="Where on the page">
        {POS.map(([p, l]) => <button key={p} aria-pressed={pos === p} aria-label={l} onClick={() => setPos(p)} className={'pos-' + p}><span /></button>)}
      </div>
      <div className="choices">
        {(['n', 'page-n', 'page-n-of', 'n-of'] as NumFormat[]).map(f => (
          <button key={f} className="choice" aria-pressed={format === f} onClick={() => setFormat(f)}><b>{numberLabel(f, st, count + st - 1)}</b></button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        <label className="field" style={{ flex: 1 }}><span>First number</span><input className="input" inputMode="numeric" value={start} onChange={e => setStart(e.target.value.replace(/\D/g, ''))} /></label>
        <label className="field" style={{ flex: 1 }}><span>Start on page</span><input className="input" inputMode="numeric" value={from} onChange={e => setFrom(e.target.value.replace(/\D/g, ''))} /></label>
      </div>
      <Seg label="Size" value={size} onChange={setSize} options={[['9', 'Small'], ['11', 'Medium'], ['14', 'Large']]} />
      {selCount > 0 && <Toggle label={`Only the ${selCount} selected ${selCount === 1 ? 'page' : 'pages'}`} checked={only} onChange={setOnly} />}
      <div className="actions">
        <button className="btn primary" disabled={fr > count} onClick={async () => {
          if (await bake('Adding page numbers…', b => addPageNumbers(b, { pos, format, start: st, from: fr, size: +size, pages: only ? selIndexes() : undefined }), 'Page numbers added. Save to keep them.')) onClose()
        }}>Add page numbers</button>
      </div>
    </Sheet>
  )
}

/* ---------------- watermark ---------------- */
const WM_COLORS: [string, Color][] = [['Grey', [0.45, 0.45, 0.45]], ['Red', [0.8, 0.15, 0.12]], ['Blue', [0.15, 0.3, 0.7]]]
export function WatermarkSheet({ onClose }: { onClose: () => void }) {
  const selCount = useStore(s => s.selected.size)
  const [kind, setKind] = useState<'text' | 'image'>('text')
  const [text, setText] = useState('CONFIDENTIAL')
  const [img, setImg] = useState<{ bytes: Uint8Array; kind: 'png' | 'jpg'; w: number; h: number; url: string } | null>(null)
  const [size, setSize] = useState<'s' | 'm' | 'l'>('m')
  const [opacity, setOpacity] = useState<'0.15' | '0.3' | '0.5'>('0.3')
  const [angle, setAngle] = useState<'45' | '0'>('45')
  const [tiled, setTiled] = useState(false)
  const [color, setColor] = useState(0)
  const [only, setOnly] = useState(false)
  const fs = { s: 36, m: 60, l: 90 }[size] * (tiled ? 0.5 : 1)
  const iw = { s: 0.25, m: 0.45, l: 0.7 }[size] * (tiled ? 0.5 : 1)
  return (
    <Sheet title="Watermark" onClose={onClose} lede="Writes a mark across your pages, under nothing and over everything.">
      <Seg label="Kind" value={kind} onChange={setKind} options={[['text', 'Words'], ['image', 'Picture or logo']]} />
      {kind === 'text' ? (
        <label className="field"><span>Words</span><input className="input" value={text} onChange={e => setText(e.target.value)} /></label>
      ) : (
        <label className="btn" style={{ width: '100%', marginBottom: 14 }}>
          <ImagePlus size={18} />{img ? 'Pick another picture' : 'Pick a picture'}
          <input type="file" accept="image/*" hidden onChange={async e => {
            const f = e.target.files?.[0]; e.target.value = ''
            if (!f) return
            try { const p = await prepareImage(f, 1600); setImg({ ...p, url: URL.createObjectURL(f) }) } catch { toast('That picture couldn’t be opened.', { err: true }) }
          }} />
        </label>
      )}
      <div className="wm-preview" aria-hidden="true">
        <div style={{ transform: `rotate(${angle === '45' ? -45 : 0}deg)`, opacity: +opacity * 1.6 }}>
          {kind === 'text' ? <span style={{ color: `rgb(${WM_COLORS[color][1].map(v => v * 255).join(',')})`, fontSize: fs / 4 }}>{text || ' '}</span>
            : img ? <img src={img.url} alt="" style={{ width: `${iw * 100}%` }} /> : null}
        </div>
      </div>
      <Seg label="Size" value={size} onChange={setSize} options={[['s', 'Small'], ['m', 'Medium'], ['l', 'Large']]} />
      <Seg label="Strength" value={opacity} onChange={setOpacity} options={[['0.15', 'Faint'], ['0.3', 'Light'], ['0.5', 'Strong']]} />
      <Seg label="Angle" value={angle} onChange={setAngle} options={[['45', 'Diagonal'], ['0', 'Straight']]} />
      {kind === 'text' && <Seg label="Colour" value={String(color)} onChange={v => setColor(+v)} options={WM_COLORS.map(([n], i) => [String(i), n] as [string, string])} />}
      <Toggle label="Repeat across the page" checked={tiled} onChange={setTiled} />
      {selCount > 0 && <Toggle label={`Only the ${selCount} selected ${selCount === 1 ? 'page' : 'pages'}`} checked={only} onChange={setOnly} />}
      <div className="actions">
        <button className="btn primary" disabled={kind === 'text' ? !text.trim() : !img} onClick={async () => {
          const o = { text: kind === 'text' ? text.trim() : undefined, image: kind === 'image' && img ? img : undefined, size: kind === 'text' ? fs : iw, opacity: +opacity, angle: +angle as 0 | 45, tiled, color: WM_COLORS[color][1], pages: only ? selIndexes() : undefined }
          if (await bake('Adding the watermark…', b => addWatermark(b, o), 'Watermark added. Save to keep it.')) onClose()
        }}>Add watermark</button>
      </div>
    </Sheet>
  )
}

/* ---------------- find and redact ---------------- */
type Hit = { page: number; kind: string; preview: string }
export function RedactSheet({ onClose, onMarkup }: { onClose: () => void; onMarkup: () => void }) {
  const [kinds, setKinds] = useState<Set<Kind>>(new Set(['id', 'card']))
  const [words, setWords] = useState('')
  const [mask, setMask] = useState(true)
  const [found, setFound] = useState<{ hits: Hit[]; textless: number; pages: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const opts = () => ({ kinds: [...kinds, ...(words.trim() ? ['words'] : [])], words: words.split(',').map(w => w.trim()).filter(Boolean), mask })
  const flip = (k: Kind) => { const s = new Set(kinds); s.has(k) ? s.delete(k) : s.add(k); setKinds(s); setFound(null) }
  const find = async () => {
    setBusy(true)
    try { setFound(await mu.findSensitive(await S.buildPlain(), opts())) } catch (e: any) { toast('Searching didn’t work: ' + e.message, { err: true }) } finally { setBusy(false) }
  }
  const apply = async () => {
    let n = 0
    const ok = await bake('Redacting…', async b => { const r = await mu.redactSensitive(b, opts()); n = r.count; return r.bytes }, 'Redacted. The text under the black boxes is gone for good once you save.')
    if (ok) { onClose(); if (!n) toast('Nothing was found to redact.') }
  }
  const groups = useMemo(() => {
    const g = new Map<string, Hit[]>()
    for (const h of found?.hits ?? []) g.set(h.kind, [...(g.get(h.kind) ?? []), h])
    return [...g.entries()]
  }, [found])
  return (
    <Sheet title="Redact" onClose={onClose} lede="Finds personal details and deletes them from the file. They can’t be copied or uncovered afterwards.">
      <div className="checks" role="group" aria-label="What to find">
        {(['id', 'card', 'account', 'phone', 'email'] as Kind[]).map(k => (
          <Toggle key={k} label={KIND_LABEL[k]} hint={k === 'id' ? 'Aadhaar, PAN, passport, voter ID, driving licence' : k === 'account' ? 'Any 9 to 18 digit number, so check the list' : undefined} checked={kinds.has(k)} onChange={() => flip(k)} />
        ))}
      </div>
      <label className="field"><span>Also these words (comma between each)</span><input className="input" value={words} onChange={e => { setWords(e.target.value); setFound(null) }} placeholder="e.g. a name or an address" /></label>
      <Toggle label="Keep the last 4 characters of numbers" hint="Like XXXX XXXX 0123, so people can still tell which one it is" checked={mask} onChange={v => { setMask(v); setFound(null) }} />
      {busy && <Progress value={null} />}
      {found && (
        <div className="found">
          {found.hits.length ? <p><b>Found {found.hits.length}</b> on {new Set(found.hits.map(h => h.page)).size} {new Set(found.hits.map(h => h.page)).size === 1 ? 'page' : 'pages'}:</p> : <p>Nothing found.</p>}
          <div className="parts">
            {groups.map(([k, hs]) => hs.slice(0, 30).map((h, i) => <div className="part" key={k + i}><b>{KIND_LABEL[k as Kind]}</b><span>{h.preview} · page {h.page + 1}</span></div>))}
          </div>
          {found.textless > 0 && <p className="note">{found.textless === found.pages ? 'This file has no text, so it’s probably a scan.' : `${found.textless} of ${found.pages} pages have no text, so they’re probably scans.`} Details on scanned pages can’t be found this way. Use Mark up, then Redact, to cover them by hand.</p>}
        </div>
      )}
      <div className="actions">
        <button className="btn" onClick={() => { onClose(); onMarkup() }}><PenLine size={17} />Redact by hand</button>
        {found?.hits.length ? <button className="btn primary danger-bg" onClick={apply}>Redact {found.hits.length}</button>
          : <button className="btn primary" disabled={busy || (!kinds.size && !words.trim())} onClick={find}><ScanText size={17} />Find</button>}
      </div>
    </Sheet>
  )
}

/* ---------------- fill in a form ---------------- */
interface FieldInfo { src: string; name: string; label: string; kind: 'text' | 'check' | 'choice' | 'radio' | 'list' | 'sign'; options: string[]; value: string | boolean; multiline: boolean; max?: number; page: number }

function labelOf(f: PDFField) {
  const tu = f.acroField.dict.lookup(PDFName.of('TU')) as any
  const t = tu?.decodeText?.()
  if (t && t.trim()) return t.trim()
  const last = f.getName().split('.').pop() || f.getName()
  const clean = last.replace(/\[\d+\]/g, '').replace(/[_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim()
  return clean ? clean[0].toUpperCase() + clean.slice(1) : f.getName()
}

async function readFields(): Promise<{ fields: FieldInfo[]; xfa: boolean }> {
  const st = S.getState()
  const out: FieldInfo[] = []
  let xfa = false
  for (const srcId of new Set(st.pages.map(p => p.src))) {
    const src = st.sources[srcId]
    const doc = await PDFDocument.load(src.bytes, { ignoreEncryption: true, updateMetadata: false })
    const form = doc.getForm()
    if (form.hasXFA()) xfa = true
    const refs = doc.getPages().map(p => p.ref)
    for (const f of form.getFields()) {
      if (f.isReadOnly()) continue
      const w = f.acroField.getWidgets()[0]
      const wref = w ? doc.context.getObjectRef(w.dict) : undefined
      const pref = w?.P()
      let pi = pref ? refs.findIndex(r => r.toString() === pref.toString()) : -1
      if (pi < 0 && wref) pi = doc.getPages().findIndex(pg => (pg.node.Annots()?.asArray() ?? []).some(a => a.toString() === wref.toString()))
      const wsPage = st.pages.findIndex(p => p.src === srcId && p.index === pi)
      if (pi >= 0 && wsPage < 0) continue // the page was deleted
      const base = { src: srcId, name: f.getName(), label: labelOf(f), page: wsPage, multiline: false, options: [] as string[] }
      if (f instanceof PDFTextField) out.push({ ...base, kind: 'text', value: f.getText() ?? '', multiline: f.isMultiline(), max: f.getMaxLength() })
      else if (f instanceof PDFCheckBox) out.push({ ...base, kind: 'check', value: f.isChecked() })
      else if (f instanceof PDFDropdown) out.push({ ...base, kind: 'choice', options: f.getOptions(), value: f.getSelected()[0] ?? '' })
      else if (f instanceof PDFOptionList) out.push({ ...base, kind: 'list', options: f.getOptions(), value: f.getSelected()[0] ?? '' })
      else if (f instanceof PDFRadioGroup) out.push({ ...base, kind: 'radio', options: f.getOptions(), value: f.getSelected() ?? '' })
      else if (f instanceof PDFSignature) out.push({ ...base, kind: 'sign', value: '' })
    }
  }
  out.sort((a, b) => (a.page - b.page))
  return { fields: out, xfa }
}

export function FormSheet({ onClose, onMarkup }: { onClose: () => void; onMarkup: (sign: boolean) => void }) {
  const [info, setInfo] = useState<{ fields: FieldInfo[]; xfa: boolean } | null>(null)
  const [vals, setVals] = useState<Record<string, string | boolean>>({})
  const [flatten, setFlatten] = useState(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => { readFields().then(setInfo).catch(e => { toast('Couldn’t read the form: ' + e.message, { err: true }); setInfo({ fields: [], xfa: false }) }) }, [])
  const key = (f: FieldInfo) => f.src + '|' + f.name
  const val = (f: FieldInfo) => (key(f) in vals ? vals[key(f)] : f.value)
  const fillable = info?.fields.filter(f => f.kind !== 'sign') ?? []

  const apply = async () => {
    setBusy(true)
    S.setBusy('Filling in the form…')
    try {
      const st = S.getState()
      const bySrc = new Map<string, FieldInfo[]>()
      for (const f of info!.fields) bySrc.set(f.src, [...(bySrc.get(f.src) ?? []), f])
      for (const [srcId, fs] of bySrc) {
        const doc = await PDFDocument.load(st.sources[srcId].bytes, { ignoreEncryption: true, updateMetadata: false })
        const form = doc.getForm()
        if (form.hasXFA()) form.deleteXFA()
        for (const f of fs) {
          const v = val(f)
          const field = form.getField(f.name)
          try {
            if (field instanceof PDFTextField) field.setText(String(v) || undefined)
            else if (field instanceof PDFCheckBox) v ? field.check() : field.uncheck()
            else if (field instanceof PDFDropdown || field instanceof PDFOptionList) { if (v) field.select(String(v)); else field.clear() }
            else if (field instanceof PDFRadioGroup) { if (v) field.select(String(v)); else field.clear() }
          } catch { /* keep going with the other fields */ }
        }
        try { form.updateFieldAppearances() } catch {
          throw new Error('one of the answers uses letters this form can’t show. Type it on the page with Mark up instead')
        }
        if (flatten) form.flatten()
        await S.replaceSource(srcId, await doc.save({ useObjectStreams: true }))
      }
      toast(flatten ? 'Form filled and locked. Save to keep it.' : 'Form filled. Save to keep it.', { action: { label: 'Undo', run: S.undo } })
      onClose()
    } catch (e: any) { toast('Filling the form didn’t work: ' + e.message, { err: true }) } finally { S.setBusy(null); setBusy(false) }
  }

  if (!info) return <Sheet title="Fill in a form" onClose={onClose}><Progress value={null} /></Sheet>
  if (!fillable.length) return (
    <Sheet title="Fill in a form" onClose={onClose} lede={info.fields.length ? 'This form only has a signature box.' : 'This PDF has no boxes to fill in. You can type anywhere on it instead.'}>
      <div className="actions">
        <button className="btn primary" onClick={() => { onClose(); onMarkup(!!info.fields.length) }}><PenLine size={17} />{info.fields.length ? 'Sign it' : 'Type on the page'}</button>
      </div>
    </Sheet>
  )
  let lastPage = -2
  return (
    <Sheet title="Fill in a form" onClose={onClose} lede={`${fillable.length} ${fillable.length === 1 ? 'box' : 'boxes'} to fill in. Leave any you don’t need empty.`}>
      {info.xfa && <p className="note">This form was made for Adobe Reader’s older form format. papertrail fills in its standard boxes, which most apps show.</p>}
      <div className="form-fields">
        {info.fields.map(f => {
          const head = f.page !== lastPage ? <h4 key={'h' + f.page}>{f.page >= 0 ? `Page ${f.page + 1}` : 'Other boxes'}</h4> : null
          lastPage = f.page
          const id = 'f-' + key(f).replace(/[^a-z0-9]/gi, '-')
          const set = (v: string | boolean) => setVals(s => ({ ...s, [key(f)]: v }))
          let body: React.ReactNode
          if (f.kind === 'text') body = f.multiline
            ? <textarea id={id} className="input area" value={String(val(f))} maxLength={f.max} onChange={e => set(e.target.value)} rows={3} />
            : <input id={id} className="input" value={String(val(f))} maxLength={f.max} onChange={e => set(e.target.value)} />
          else if (f.kind === 'check') return <>{head}<Toggle key={key(f)} label={f.label} checked={!!val(f)} onChange={set} /></>
          else if (f.kind === 'choice' || f.kind === 'list') body = <select id={id} className="input" value={String(val(f))} onChange={e => set(e.target.value)}><option value="">Not chosen</option>{f.options.map(o => <option key={o}>{o}</option>)}</select>
          else if (f.kind === 'radio') body = <div className="chips">{f.options.map(o => <button key={o} className="chip" aria-pressed={val(f) === o} onClick={() => set(val(f) === o ? '' : o)}>{o}</button>)}</div>
          else body = <button className="btn" onClick={() => { onClose(); onMarkup(true) }}><PenLine size={16} />Sign on the page</button>
          return <>{head}<div key={key(f)} className="field"><label htmlFor={id}>{f.label}</label>{body}</div></>
        })}
      </div>
      <Toggle label="Lock the answers" hint="Turns boxes into plain text so answers can’t be changed later" checked={flatten} onChange={setFlatten} />
      <div className="actions"><button className="btn primary" disabled={busy} onClick={apply}>Fill in</button></div>
    </Sheet>
  )
}
