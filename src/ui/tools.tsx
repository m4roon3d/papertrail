import { useEffect, useMemo, useRef, useState } from 'react'
import { zipSync } from 'fflate'
import { Settings, Eye, EyeOff, FilePlus, Signature, ClipboardList, Hash, Droplets, ScanText, FileType2, FileText, ListOrdered, GitCompare, Sparkles, BadgeCheck, Archive, ImageDown, Info, ListChecks, LockKeyhole, Minimize2, Plus, RotateCw, ScanLine, Scissors, Share2, Download, ArrowDownUp, Search } from 'lucide-react'
import * as S from '../lib/store'
import { useStore } from '../lib/store'
import { Progress, Seg, Sheet, Toggle, toast, CountBytes } from './kit'
import { LEVELS, compressLevel, compressToTarget, type Level } from '../lib/compress'
import { fmtBytes, parseRanges } from '../lib/util'
import { openPdf, pageCanvas, pageImage } from '../lib/render'
import { assemble } from '../lib/engine'
import { mu } from '../lib/mu'
import { canShare, saveFile, shareFile } from '../lib/platform'
import { addRecent } from '../lib/recents'
import type { Tool } from './Workspace'

const pdfName = (n: string) => (n || 'document').replace(/[\\/:*?"<>|]+/g, '-') + '.pdf'

/* ---------------- compress ---------------- */
const TARGETS = [100, 200, 500, 1024, 2048]
export function CompressSheet({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<'level' | 'target'>('level')
  const [level, setLevel] = useState<Level>('balanced')
  const [kb, setKb] = useState('200')
  const [unit, setUnit] = useState<'KB' | 'MB'>('KB')
  const [gray, setGray] = useState(false)
  const [strip, setStrip] = useState(true)
  const [flatten, setFlatten] = useState(true)
  const [running, setRunning] = useState<number | null | false>(false)
  const [tried, setTried] = useState<{ before: number; now: number } | null>(null)
  const [res, setRes] = useState<{ before: number; after: Uint8Array; reached: boolean; flattened: boolean; thumb?: string } | null>(null)
  const target = Math.round(parseFloat(kb || '0') * (unit === 'MB' ? 1024 * 1024 : 1024))

  const run = async () => {
    setRunning(null)
    try {
      const before = await S.buildPlain()
      setTried(null)
      const r = mode === 'level'
        ? await compressLevel(before, level, gray, strip)
        : await compressToTarget(before, target, gray, strip, flatten, (i, t, size) => { setRunning(i / t); if (size) setTried({ before: before.length, now: size }) })
      let thumb: string | undefined
      try { const { doc } = await openPdf(r.bytes); thumb = await pageImage(doc, 'preview' + Date.now(), 0, 120) } catch { /* preview optional */ }
      setRes({ before: before.length, after: r.bytes, reached: r.reached, flattened: r.flattened, thumb })
    } catch (e: any) {
      toast('Compressing didn’t work: ' + e.message, { err: true })
    } finally { setRunning(false) }
  }

  if (res) {
    const pct = Math.round((1 - res.after.length / res.before) * 100)
    const same = res.after.length >= res.before * 0.98
    return (
      <Sheet title="Compressed" onClose={onClose}>
        <div className="result">
          {res.thumb ? <img src={res.thumb} alt="First page after compressing" /> : <span />}
          <div>
            <div className="big"><s>{fmtBytes(res.before)}</s><CountBytes from={res.before} value={res.after.length} ms={900} /></div>
            {!same && <div className="delta">{pct}% smaller</div>}
          </div>
        </div>
        {same && <p className="note">This file is already about as small as it can be without losing quality. Most of it is text, which takes little space.</p>}
        {!res.reached && <p className="note warn">I couldn’t get it under {fmtBytes(target)}. This is the smallest version that stays readable.</p>}
        {res.flattened && <p className="note">To reach this size the pages were turned into pictures, so text can’t be selected or searched.</p>}
        <div className="actions">
          <button className="btn" onClick={() => setRes(null)}>Try other settings</button>
          <button className="btn primary" disabled={same} onClick={async () => { await S.replaceAll(res.after); toast(`Now ${fmtBytes(res.after.length)}. Save to keep it.`, { action: { label: 'Undo', run: S.undo } }); onClose() }}>Use this version</button>
        </div>
      </Sheet>
    )
  }
  return (
    <Sheet title="Compress" onClose={onClose} lede="Shrinks the pictures inside the PDF. Text stays sharp.">
      <Seg label="How to compress" value={mode} onChange={setMode} options={[['level', 'Pick a level'], ['target', 'Pick a size']]} />
      {mode === 'level' ? (
        <div className="choices">
          {(Object.keys(LEVELS) as Level[]).map(l => (
            <button key={l} className="choice" aria-pressed={level === l} onClick={() => setLevel(l)}>
              <div><b>{LEVELS[l].label}</b><span>{LEVELS[l].hint}</span></div>
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="chips" role="group" aria-label="Common sizes">
            {TARGETS.map(t => {
              const lbl = t >= 1024 ? `${t / 1024} MB` : `${t} KB`
              const on = (t >= 1024 ? unit === 'MB' && +kb === t / 1024 : unit === 'KB' && +kb === t)
              return <button key={t} className="chip" aria-pressed={on} onClick={() => { if (t >= 1024) { setUnit('MB'); setKb(String(t / 1024)) } else { setUnit('KB'); setKb(String(t)) } }}>Under {lbl}</button>
            })}
          </div>
          <label className="field"><span>Under this size</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <input className="input" inputMode="decimal" value={kb} onChange={e => setKb(e.target.value.replace(/[^\d.]/g, ''))} aria-label="Size" />
              <Seg label="Unit" value={unit} onChange={setUnit} options={[['KB', 'KB'], ['MB', 'MB']]} />
            </div>
          </label>
          <Toggle label="Turn pages into pictures if needed" hint="Reaches very small sizes, but text can’t be selected" checked={flatten} onChange={setFlatten} />
        </>
      )}
      <Toggle label="Black and white" hint="Smaller, good for forms and receipts" checked={gray} onChange={setGray} />
      <Toggle label="Remove hidden details" hint="Author, app names and edit history" checked={strip} onChange={setStrip} />
      {running !== false && <Progress value={running} />}
      {running !== false && tried && <p className="trying" aria-live="polite">Trying a version of <CountBytes from={tried.before} value={tried.now} /> {mode === 'target' ? `for under ${fmtBytes(target)}` : ''}</p>}
      <div className="actions">
        <button className="btn primary" onClick={run} disabled={running !== false || (mode === 'target' && target < 10 * 1024)}>
          {running !== false ? 'Compressing…' : 'Compress'}
        </button>
      </div>
    </Sheet>
  )
}

/* ---------------- split ---------------- */
export function SplitSheet({ onClose }: { onClose: () => void }) {
  const pages = useStore(s => s.pages)
  const name = useStore(s => s.name)
  const [mode, setMode] = useState<'each' | 'every' | 'ranges'>('ranges')
  const [every, setEvery] = useState('2')
  const [ranges, setRanges] = useState(pages.length > 3 ? `1-${Math.ceil(pages.length / 2)}, ${Math.ceil(pages.length / 2) + 1}-${pages.length}` : '1')
  const [busy, setBusy] = useState(false)
  const n = pages.length

  const groups = useMemo((): { g: number[][] } | { err: string } => {
    try {
      if (mode === 'each') return { g: pages.map((_, i) => [i]) }
      if (mode === 'every') {
        const k = Math.max(1, parseInt(every) || 1)
        const g: number[][] = []
        for (let i = 0; i < n; i += k) g.push(Array.from({ length: Math.min(k, n - i) }, (_, j) => i + j))
        return { g }
      }
      return { g: parseRanges(ranges, n) }
    } catch (e: any) { return { err: e.message } }
  }, [mode, every, ranges, n, pages])

  const label = (g: number[]) => g.length === 1 ? `page ${g[0] + 1}` : `pages ${g[0] + 1}-${g[g.length - 1] + 1}`
  const run = async (share: boolean) => {
    if (!('g' in groups)) return
    setBusy(true)
    try {
      const st = S.getState()
      const files: Record<string, Uint8Array> = {}
      for (const g of groups.g) {
        const keys = new Set(g.map(i => st.pages[i].key))
        let b = await S.buildPlain(keys)
        if (st.lock) b = await mu.lock(b, st.lock)
        files[`${name} (${label(g)}).pdf`] = b
      }
      const entries = Object.entries(files)
      const [fname, bytes, mime] = entries.length === 1
        ? [entries[0][0], entries[0][1], 'application/pdf']
        : [`${name} split.zip`, zipSync(files, { level: 0 }), 'application/zip']
      const ok = share ? await shareFile(bytes, fname, mime) : await saveFile(bytes, fname, mime)
      if (ok) { toast(entries.length === 1 ? `Saved ${fname}` : `Saved ${entries.length} files in ${fname}`); onClose() }
    } catch (e: any) { toast('Splitting didn’t work: ' + e.message, { err: true }) } finally { setBusy(false) }
  }

  return (
    <Sheet title="Split" onClose={onClose} lede={`Make separate PDFs from this ${n}-page file. Several files come as one ZIP.`}>
      <Seg label="How to split" value={mode} onChange={setMode} options={[['ranges', 'Ranges'], ['every', 'Every N'], ['each', 'Each page']]} />
      {mode === 'ranges' && <label className="field"><span>Page ranges, one file each</span>
        <input className="input" value={ranges} onChange={e => setRanges(e.target.value)} placeholder="1-3, 4-8, 9" /></label>}
      {mode === 'every' && <label className="field"><span>Pages per file</span>
        <input className="input" inputMode="numeric" value={every} onChange={e => setEvery(e.target.value.replace(/\D/g, ''))} /></label>}
      {'err' in groups ? <p className="note warn" role="alert">{groups.err}</p> : (
        <div className="parts" aria-label="Files that will be made">
          {groups.g.slice(0, 50).map((g, i) => <div className="part" key={i}><b>File {i + 1}</b><span>{label(g)}</span></div>)}
          {groups.g.length > 50 && <div className="part"><span>and {groups.g.length - 50} more</span></div>}
        </div>
      )}
      <div className="actions">
        {canShare() && <button className="btn" disabled={busy || 'err' in groups} onClick={() => run(true)}><Share2 size={17} />Share</button>}
        <button className="btn primary" disabled={busy || 'err' in groups} onClick={() => run(false)}>{busy ? 'Splitting…' : 'Split and save'}</button>
      </div>
    </Sheet>
  )
}

/* ---------------- PDF to images ---------------- */
export function ImagesSheet({ onClose }: { onClose: () => void }) {
  const pages = useStore(s => s.pages)
  const sel = useStore(s => s.selected)
  const name = useStore(s => s.name)
  const [fmt, setFmt] = useState<'jpg' | 'png'>('jpg')
  const [dpi, setDpi] = useState<'96' | '150' | '300'>('150')
  const [which, setWhich] = useState<'all' | 'sel'>(sel.size ? 'sel' : 'all')
  const [prog, setProg] = useState<number | false>(false)
  const run = async (share: boolean) => {
    const st = S.getState()
    const list = which === 'sel' ? st.pages.filter(p => st.selected.has(p.key)) : st.pages
    setProg(0)
    try {
      const files: Record<string, Uint8Array> = {}
      for (let i = 0; i < list.length; i++) {
        const p = list[i]
        const c = await pageCanvas(st.sources[p.src].doc, p.index, +dpi, p.rot)
        const blob: Blob = await new Promise(r => c.toBlob(b => r(b!), fmt === 'png' ? 'image/png' : 'image/jpeg', 0.9))
        c.width = c.height = 0
        files[`${name} page ${st.pages.indexOf(p) + 1}.${fmt}`] = new Uint8Array(await blob.arrayBuffer())
        setProg((i + 1) / list.length)
      }
      const e = Object.entries(files)
      const [fname, bytes, mime] = e.length === 1 ? [e[0][0], e[0][1], fmt === 'png' ? 'image/png' : 'image/jpeg'] : [`${name} images.zip`, zipSync(files, { level: 0 }), 'application/zip']
      const ok = share ? await shareFile(bytes, fname, mime) : await saveFile(bytes, fname, mime)
      if (ok) { toast(`Saved ${e.length === 1 ? fname : e.length + ' images'}`); onClose() }
    } catch (e: any) { toast('Making images didn’t work: ' + e.message, { err: true }) } finally { setProg(false) }
  }
  return (
    <Sheet title="Save as images" onClose={onClose} lede="Each page becomes a picture. Several pages come as one ZIP.">
      <Seg label="Format" value={fmt} onChange={setFmt} options={[['jpg', 'JPG, smaller'], ['png', 'PNG, sharpest']]} />
      <Seg label="Quality" value={dpi} onChange={setDpi} options={[['96', 'Screen'], ['150', 'Standard'], ['300', 'Print']]} />
      {sel.size > 0 && <Seg label="Pages" value={which} onChange={setWhich} options={[['sel', `${sel.size} selected`], ['all', `All ${pages.length}`]]} />}
      {prog !== false && <Progress value={prog} />}
      <div className="actions">
        {canShare() && <button className="btn" disabled={prog !== false} onClick={() => run(true)}><Share2 size={17} />Share</button>}
        <button className="btn primary" disabled={prog !== false} onClick={() => run(false)}>{prog !== false ? 'Making images…' : 'Save images'}</button>
      </div>
    </Sheet>
  )
}

/* ---------------- password ---------------- */
export function ProtectSheet({ onClose }: { onClose: () => void }) {
  const lock = useStore(s => s.lock)
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [show, setShow] = useState(false)
  const [noPrint, setNoPrint] = useState(false)
  const [noCopy, setNoCopy] = useState(false)
  const [noEdit, setNoEdit] = useState(false)
  if (lock) return (
    <Sheet title="Password is on" onClose={onClose} lede="Anyone opening the saved file will need the password.">
      <div className="actions">
        <button className="btn danger" onClick={() => { S.setLock(undefined); toast('Password removed. Save to keep the unlocked file.', { action: { label: 'Undo', run: S.undo } }); onClose() }}>Remove password</button>
        <button className="btn" onClick={() => { S.setLock(undefined) }}>Change password</button>
      </div>
    </Sheet>
  )
  const weak = pw.length > 0 && pw.length < 6
  const mismatch = pw2.length > 0 && pw !== pw2
  const restrict = noPrint || noCopy || noEdit
  return (
    <Sheet title="Add a password" onClose={onClose} lede="Uses AES-256 encryption. The password is added when you save.">
      <form onSubmit={e => {
        e.preventDefault()
        if (!pw || pw !== pw2) return
        const owner = restrict ? crypto.getRandomValues(new Uint32Array(4)).join('') : undefined
        S.setLock({ user: pw, owner, noPrint, noCopy, noEdit })
        toast('Password set. Save to create the locked file.')
        onClose()
      }}>
        <label className="field"><span>Password</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <input className="input" type={show ? 'text' : 'password'} autoComplete="new-password" value={pw} onChange={e => setPw(e.target.value)} />
            <button type="button" className="icon-btn" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={19} /> : <Eye size={19} />}</button>
          </div>
        </label>
        <label className="field"><span>Type it again</span>
          <input className="input" type={show ? 'text' : 'password'} autoComplete="new-password" value={pw2} onChange={e => setPw2(e.target.value)} aria-invalid={mismatch} />
        </label>
        {weak && <p className="note">Short passwords are easy to guess. Eight or more characters is safer.</p>}
        {mismatch && <p className="note warn" role="alert">The two passwords don’t match.</p>}
        <Toggle label="Block printing" checked={noPrint} onChange={setNoPrint} />
        <Toggle label="Block copying text" checked={noCopy} onChange={setNoCopy} />
        <Toggle label="Block changes" checked={noEdit} onChange={setNoEdit} />
        <p className="note">Keep the password somewhere safe. If it’s lost, nobody can open the file, including papertrail.</p>
        <div className="actions"><button className="btn primary" disabled={!pw || pw !== pw2}>Set password</button></div>
      </form>
    </Sheet>
  )
}

/* ---------------- save / share / extract ---------------- */
export function SaveSheet({ onClose, mode }: { onClose: () => void; mode: 'save' | 'share' | 'extract' }) {
  const name = useStore(s => s.name)
  const sel = useStore(s => s.selected)
  const lock = useStore(s => s.lock)
  const openedSize = useStore(s => s.openedSize)
  const count = useStore(s => s.pages.length)
  const [fname, setFname] = useState(mode === 'extract' ? `${name} (extract)` : name)
  const [only, setOnly] = useState(mode === 'extract')
  const [busy, setBusy] = useState(false)
  const go = async (share: boolean) => {
    setBusy(true)
    try {
      const keys = only && sel.size ? sel : undefined
      const bytes = await S.buildFinal(keys)
      const file = pdfName(fname.trim() || name)
      const ok = share ? await shareFile(bytes, file, 'application/pdf') : await saveFile(bytes, file, 'application/pdf')
      if (ok) {
        const was = openedSize && !keys && Math.abs(openedSize - bytes.length) > 1024 ? ` (was ${fmtBytes(openedSize)})` : ''
        toast(`${share ? 'Shared' : 'Saved'} ${file} · ${fmtBytes(bytes.length)}${was}`)
        if (!lock) addRecent(file, bytes, keys ? keys.size : count).catch(() => {})
        onClose()
      }
    } catch (e: any) { toast('Saving didn’t work: ' + e.message, { err: true }) } finally { setBusy(false) }
  }
  const title = mode === 'extract' ? 'Extract pages' : mode === 'share' ? 'Share' : 'Save'
  return (
    <Sheet title={title} onClose={onClose} lede={mode === 'extract' ? `Make a new PDF from the ${sel.size} selected ${sel.size === 1 ? 'page' : 'pages'}. This file stays as it is.` : 'A new copy is saved. Your original file isn’t changed.'}>
      <form onSubmit={e => { e.preventDefault(); go(mode === 'share') }}>
        <label className="field"><span>File name</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><input className="input" value={fname} onChange={e => setFname(e.target.value)} /><span style={{ color: 'var(--muted)' }}>.pdf</span></div>
        </label>
        {mode !== 'extract' && sel.size > 0 && <Toggle label={`Only the ${sel.size} selected ${sel.size === 1 ? 'page' : 'pages'}`} checked={only} onChange={setOnly} />}
        {lock && <p className="note"><LockKeyhole size={13} style={{ verticalAlign: -2 }} /> The saved file will need its password to open.</p>}
        <div className="actions">
          {mode !== 'share' && canShare() && <button type="button" className="btn" disabled={busy} onClick={() => go(true)}><Share2 size={17} />Share</button>}
          <button className="btn primary" disabled={busy}>{busy ? 'Working…' : mode === 'share' ? <><Share2 size={17} />Share</> : <><Download size={17} />Save</>}</button>
        </div>
      </form>
    </Sheet>
  )
}

/* ---------------- more (phones) ---------------- */
export function MoreSheet({ onClose, openTool, onScan, onAdd }: { onClose: () => void; openTool: (t: Tool) => void; onScan: () => void; onAdd: () => void }) {
  const pages = useStore(s => s.pages)
  const items: [any, string, () => void][] = [
    [ScanText, 'Make text searchable', () => openTool('ocr')],
    [FileType2, 'PDF to Word', () => openTool('word')],
    [FileText, 'PDF to text', () => openTool('text')],
    [ListOrdered, 'Recipes', () => openTool('recipes')],
    [GitCompare, 'Compare with another version', () => openTool('compare')],
    [Sparkles, 'Summary and questions', () => openTool('smart')],
    [BadgeCheck, 'Certificate signature', () => openTool('cert')],
    [Archive, 'Archive copy (PDF/A)', () => openTool('pdfa')],
    [LockKeyhole, 'Password', () => openTool('protect')],
    [ClipboardList, 'Fill in a form', () => openTool('form')],
    [EyeOff, 'Redact personal details', () => openTool('redact')],
    [Hash, 'Page numbers', () => openTool('numbers')],
    [Droplets, 'Watermark', () => openTool('watermark')],
    [ImageDown, 'Save as images', () => openTool('images')],
    [FilePlus, 'Add a blank page at the end', () => { S.insertBlank(pages.length - 1); onClose() }],
    [RotateCw, 'Turn all pages right', () => { S.rotate(new Set(pages.map(p => p.key)), 90); onClose() }],
    [ArrowDownUp, 'Reverse page order', () => { S.reverse(new Set(pages.map(p => p.key))); onClose() }],
    [ListChecks, 'Select pages', () => { S.setSelected(new Set([pages[0].key])); onClose(); toast('Tap pages to select them. Long-press and drag to move.') }],
    [Plus, 'Add files', () => { onClose(); onAdd() }],
    [ScanLine, 'Scan more pages', () => { onClose(); onScan() }],
    [Info, 'File details', () => openTool('info')],
    [Settings, 'Settings', () => { onClose(); window.dispatchEvent(new Event('papertrail:settings')) }]
  ]
  return (
    <Sheet title="More" onClose={onClose}>
      <div className="choices">
        {items.map(([Icon, label, run]) => <button key={label} className="choice" onClick={run}><Icon size={19} /><b>{label}</b></button>)}
      </div>
    </Sheet>
  )
}

export function InfoSheet({ onClose }: { onClose: () => void }) {
  const st = useStore(s => s)
  const [size, setSize] = useState<number | null>(null)
  useEffect(() => { assemble(st.pages, st.sources).then(b => setSize(b.length)).catch(() => {}) }, [st.pages, st.sources])
  const first = st.pages[0] && st.sources[st.pages[0].src].sizes[st.pages[0].index]
  const paper = first ? (Math.abs(first.w - 595) < 4 && Math.abs(first.h - 842) < 4 ? 'A4' : Math.abs(first.w - 612) < 4 && Math.abs(first.h - 792) < 4 ? 'Letter' : `${Math.round(first.w / 72 * 25.4)} × ${Math.round(first.h / 72 * 25.4)} mm`) : '-'
  const rows: [string, string][] = [
    ['Pages', String(st.pages.length)],
    ['Size now', size == null ? 'Working out…' : fmtBytes(size)],
    ['Size when opened', st.openedSize ? fmtBytes(st.openedSize) : '-'],
    ['First page', paper],
    ['Password', st.lock ? 'On' : 'Off'],
    ['Files combined', String(new Set(st.pages.map(p => p.src)).size)]
  ]
  return (
    <Sheet title="File details" onClose={onClose}>
      <div className="parts">{rows.map(([k, v]) => <div className="part" key={k}><b>{k}</b><span>{v}</span></div>)}</div>
    </Sheet>
  )
}

export function AboutSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="About papertrail" onClose={onClose}>
      <p>papertrail does all its work on this device. Your files are never uploaded, and nothing is tracked.</p>
      <p className="note">Free and open source under the GNU AGPL-3.0. Built with MuPDF (Artifex, AGPL), PDF.js (Mozilla, Apache-2.0), pdf-lib (MIT), OpenCV (Apache-2.0), fflate (MIT), Tesseract.js (Apache-2.0), docx (MIT), node-forge (BSD), jsdiff (BSD), Liberation Sans (SIL OFL), heic2any (MIT), dnd kit (MIT), Lucide icons (ISC), and the Great Vibes and Dancing Script fonts (SIL Open Font License).</p>
      <p style={{ fontSize: 13, color: 'var(--muted)' }}>Source code: github.com/m4roon3d/papertrail · Version {__APP_VERSION__}</p>
    </Sheet>
  )
}

/* ---------------- command palette ---------------- */
export function Palette({ onClose, openTool, onScan, onAdd }: { onClose: () => void; openTool: (t: Tool) => void; onScan: () => void; onAdd: () => void }) {
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const st = S.getState()
  const all = (sel: boolean) => (sel && st.selected.size ? st.selected : new Set(st.pages.map(p => p.key)))
  const cmds: { icon: any; label: string; keys?: string; run: () => void }[] = [
    { icon: Download, label: 'Save', keys: 'Ctrl S', run: () => openTool('save') },
    { icon: Signature, label: 'Sign and mark up', run: () => openTool('markup') },
    { icon: ScanText, label: 'Make text searchable (OCR)', run: () => openTool('ocr') },
    { icon: FileType2, label: 'PDF to Word', run: () => openTool('word') },
    { icon: FileText, label: 'PDF to text', run: () => openTool('text') },
    { icon: ListOrdered, label: 'Run a recipe', run: () => openTool('recipes') },
    { icon: GitCompare, label: 'Compare with another version', run: () => openTool('compare') },
    { icon: Sparkles, label: 'Summary and questions', run: () => openTool('smart') },
    { icon: BadgeCheck, label: 'Certificate signature', run: () => openTool('cert') },
    { icon: Archive, label: 'Archive copy (PDF/A)', run: () => openTool('pdfa') },
    { icon: ClipboardList, label: 'Fill in a form', run: () => openTool('form') },
    { icon: EyeOff, label: 'Redact personal details', run: () => openTool('redact') },
    { icon: Hash, label: 'Page numbers', run: () => openTool('numbers') },
    { icon: Droplets, label: 'Watermark', run: () => openTool('watermark') },
    { icon: Minimize2, label: 'Compress', run: () => openTool('compress') },
    { icon: Scissors, label: 'Split into files', run: () => openTool('split') },
    { icon: LockKeyhole, label: 'Password', run: () => openTool('protect') },
    { icon: ImageDown, label: 'Save as images', run: () => openTool('images') },
    { icon: Plus, label: 'Add files', keys: 'Ctrl O', run: () => { onClose(); onAdd() } },
    { icon: Settings, label: 'Settings', run: () => { onClose(); window.dispatchEvent(new Event('papertrail:settings')) } },
    { icon: ScanLine, label: 'Scan pages', run: () => { onClose(); onScan() } },
    { icon: RotateCw, label: 'Turn right', keys: 'R', run: () => { S.rotate(all(true), 90); onClose() } },
    { icon: ArrowDownUp, label: 'Reverse order', run: () => { S.reverse(all(true)); onClose() } },
    { icon: FilePlus, label: 'Blank page', run: () => { S.insertBlank(st.pages.length - 1); onClose() } },
    { icon: ListChecks, label: 'Select all', keys: 'Ctrl A', run: () => { S.setSelected(all(false)); onClose() } },
    { icon: Info, label: 'File details', run: () => openTool('info') }
  ]
  const list = cmds.filter(c => c.label.toLowerCase().includes(q.toLowerCase().trim()))
  return (
    <div className="scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="palette" role="dialog" aria-label="Search tools">
        <div style={{ display: 'flex', alignItems: 'center', paddingLeft: 16 }}>
          <Search size={18} color="var(--muted)" />
          <input ref={ref} value={q} placeholder="Search tools…" aria-label="Search tools"
            onChange={e => { setQ(e.target.value); setI(0) }}
            onKeyDown={e => {
              if (e.key === 'Escape') onClose()
              if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(i + 1, list.length - 1)) }
              if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(i - 1, 0)) }
              if (e.key === 'Enter' && list[i]) list[i].run()
            }} />
        </div>
        <ul role="listbox">
          {list.map((c, k) => <li key={c.label}><button aria-selected={k === i} onMouseEnter={() => setI(k)} onClick={c.run}><c.icon size={18} />{c.label}{c.keys && <kbd>{c.keys}</kbd>}</button></li>)}
          {!list.length && <li style={{ padding: 14, color: 'var(--muted)' }}>No tool matches “{q}”</li>}
        </ul>
      </div>
    </div>
  )
}
