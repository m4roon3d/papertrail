import { useCallback, useEffect, useRef, useState } from 'react'
import * as S from './lib/store'
import { useStore } from './lib/store'
import { Home, type Intent } from './ui/Home'
import { Workspace, type Tool } from './ui/Workspace'
import { Busy, PasswordPrompt, Toasts, askPassword, toast } from './ui/kit'
import { SettingsSheet } from './ui/Settings'
import { AboutSheet, CompressSheet, ImagesSheet, InfoSheet, MoreSheet, Palette, ProtectSheet, SaveSheet, SplitSheet } from './ui/tools'
import { Viewer } from './ui/Viewer'
import { Reader } from './ui/Reader'
import { getSettings } from './lib/settings'
import { Editor } from './ui/Editor'
import { FormSheet, NumbersSheet, RedactSheet, WatermarkSheet } from './ui/tools3'
import { Batch, ConvertSheet, OcrSheet, RecipesSheet } from './ui/tools4'
import { CertSheet, PdfASheet, SmartSheet } from './ui/tools5'
import { Compare } from './ui/Compare'
import type { Recipe } from './lib/recipes'
import { looksScanned } from './lib/render'
import { Scan } from './ui/Scan'
import { onIncoming, onLaunchFiles, takeIncoming, isNative } from './lib/platform'
import { fmtBytes } from './lib/util'

S.setPasswordAsker(askPassword)

export default function App() {
  const hasDoc = useStore(s => s.pages.length > 0)
  const busy = useStore(s => s.busy)
  const [tool, setTool] = useState<Tool | null>(null)
  const [intent, setIntent] = useState<Intent>(null)
  const [view, setView] = useState<string | null>(null)
  const [scan, setScan] = useState<{ at?: number } | null>(null)
  const [edit, setEdit] = useState<string | null>(null)
  const [batch, setBatch] = useState<{ files: File[]; recipe?: Recipe } | null>(null)
  const [compare, setCompare] = useState<{ a: { name: string; bytes: Uint8Array }; b: { name: string; bytes: Uint8Array } } | null>(null)
  const cmpInput = useRef<HTMLInputElement>(null)
  const [about, setAbout] = useState(false)
  const [settings, setSettings] = useState(false)
  const [reading, setReading] = useState<'outside' | 'inside' | null>(null)
  useEffect(() => { const f = () => setSettings(true); window.addEventListener('papertrail:settings', f); return () => window.removeEventListener('papertrail:settings', f) }, [])
  const [dragOver, setDragOver] = useState(false)
  const addInput = useRef<HTMLInputElement>(null)
  const addAt = useRef<number | undefined>(undefined)

  const open = useCallback(async (files: File[], it: Intent = null, at?: number) => {
    const r = await S.addFiles(files, { at })
    console.info(`papertrail: added ${r.added} pages, now ${S.getState().pages.length}, skipped ${r.skipped.length}`)
    if (r.skipped.length) toast(r.skipped.length === 1 ? `Couldn’t open ${r.skipped[0]}` : `Couldn’t open ${r.skipped.length} files`, { err: true })
    if (r.added && it) setIntent(it)
    else if (r.added && at !== undefined) toast(`Added ${r.added} ${r.added === 1 ? 'page' : 'pages'}`, { action: { label: 'Undo', run: S.undo } })
    const st = S.getState()
    if (r.added && !it && at === undefined && st.pages.length) {
      const src = st.sources[st.pages[0].src]
      if (src && /\.pdf$/i.test(src.name) && await looksScanned(src.doc).catch(() => false)) {
        toast('This looks like a scan. Want its text searchable?', { action: { label: 'Read text', run: () => setTool('ocr') }, ms: 8000 })
        return
      }
    }
    if (r.added && st.openedSize > 5 * 1024 * 1024 && !it && at === undefined) {
      toast(`This file is ${fmtBytes(st.openedSize)}. Want it smaller?`, { action: { label: 'Compress', run: () => setTool('compress') } })
    }
  }, [])

  // a single PDF picked in Open with opens for reading
  const readable = (f: File[]) => getSettings().readFirst && f.length === 1 && (/pdf/i.test(f[0].type) || /\.pdf$/i.test(f[0].name))
  const readFile = async (f: File[]) => {
    const st = S.getState()
    if (st.pages.length) {
      if (st.past.length && !confirm(`Close the open file to read ${f[0].name}? Changes you haven’t saved will be lost.`)) { open(f, null, st.pages.length); return }
      S.closeWorkspace()
    }
    setTool(null); setView(null); setEdit(null)
    const r = await S.addFiles(f)
    if (r.added) setReading('outside')
    else toast(`Couldn’t open ${f[0].name}`, { err: true })
  }
  const readerBack = () => { if (reading === 'outside') leave(); else setReading(null) }

  // files shared to the app (Android Share / Open with, desktop file handler)
  useEffect(() => {
    const pull = async () => {
      const { files, view } = await takeIncoming().catch(() => ({ files: [] as File[], view: false }))
      if (!files.length) return
      if (view && readable(files)) { readFile(files); return }
      open(files, null, S.getState().pages.length ? S.getState().pages.length : undefined)
    }
    console.info('papertrail: ready')
    pull()
    const off = onIncoming(pull)
    onLaunchFiles(f => (readable(f) ? readFile(f) : open(f)))
    return off
  }, [open])

  // drop anywhere
  useEffect(() => {
    let n = 0
    const enter = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) { n++; setDragOver(true) } }
    const leave = () => { n = Math.max(0, n - 1); if (!n) setDragOver(false) }
    const over = (e: DragEvent) => e.preventDefault()
    const drop = (e: DragEvent) => {
      e.preventDefault(); n = 0; setDragOver(false)
      const f = [...(e.dataTransfer?.files ?? [])]
      if (f.length && S.getState().pages.length) open(f, null, S.getState().pages.length)
    }
    window.addEventListener('dragenter', enter); window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over); window.addEventListener('drop', drop)
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave); window.removeEventListener('dragover', over); window.removeEventListener('drop', drop) }
  }, [open])

  // paste files
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])]
      if (f.length) open(f, null, S.getState().pages.length || undefined)
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  }, [open])

  // Android back button
  useEffect(() => {
    if (!isNative) return
    let h: any
    import('@capacitor/app').then(({ App: CapApp }) => CapApp.addListener('backButton', () => {
      if (document.querySelector('.scrim')) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return }
      if (reading) { readerBack(); return }
      if (compare) { setCompare(null); return }
      if (batch) { setBatch(null); return }
      if (edit) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return }
      if (scan) { setScan(null); return }
      if (view) { setView(null); return }
      if (S.getState().selected.size) { S.setSelected(new Set()); return }
      if (S.getState().pages.length) { leave(); return }
      CapApp.exitApp()
    }).then(x => (h = x)))
    return () => { h?.remove() }
  })

  const leave = () => {
    const st = S.getState()
    if (st.past.length && !confirm('Close this file? Changes you haven’t saved will be lost.')) return
    S.closeWorkspace()
    setTool(null); setReading(null)
  }
  const onAdd = (at?: number) => { addAt.current = at; addInput.current?.click() }
  const close = useCallback(() => setTool(null), [])
  const markup = useCallback((key?: string) => {
    const st = S.getState()
    setTool(null); setView(null)
    setEdit(key ?? st.pages.find(p => st.selected.has(p.key))?.key ?? st.pages[0]?.key ?? null)
  }, [])
  const openTool = useCallback((t: Tool) => { if (t === 'markup') markup(); else if (t === 'compare') { setTool(null); cmpInput.current?.click() } else setTool(t) }, [markup])
  const startCompare = async (files: File[]) => {
    const pdfs = files.filter(f => /pdf/i.test(f.type) || /\.pdf$/i.test(f.name))
    if (pdfs.length !== 2) { toast('Pick two PDFs to compare: the older one and the newer one.', { err: true }); return }
    const [x, y] = [...pdfs].sort((p, q) => p.lastModified - q.lastModified)
    setCompare({ a: { name: x.name, bytes: new Uint8Array(await x.arrayBuffer()) }, b: { name: y.name, bytes: new Uint8Array(await y.arrayBuffer()) } })
  }

  return (
    <>
      {hasDoc ? (reading ? null :
        <Workspace openTool={openTool} onBack={leave} onRead={() => setReading('inside')} onScan={at => setScan({ at })} onAdd={onAdd} onView={setView} intent={intent} clearIntent={() => setIntent(null)} />
      ) : batch || compare ? null : (
        <Home onFiles={(f, it) => open(f, it ?? null)} onScan={() => setScan({})} onAbout={() => setAbout(true)} onSettings={() => setSettings(true)} onBatch={(files, recipe) => setBatch({ files, recipe })} onCompare={startCompare} />
      )}
      <input ref={addInput} type="file" hidden multiple accept="application/pdf,.pdf,image/*"
        onChange={e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) open(f, null, addAt.current ?? S.getState().pages.length) }} />

      {tool === 'compress' && <CompressSheet onClose={close} />}
      {tool === 'split' && <SplitSheet onClose={close} />}
      {tool === 'images' && <ImagesSheet onClose={close} />}
      {tool === 'protect' && <ProtectSheet onClose={close} />}
      {(tool === 'save' || tool === 'share' || tool === 'extract') && <SaveSheet mode={tool} onClose={close} />}
      {tool === 'more' && <MoreSheet onClose={close} openTool={openTool} onScan={() => setScan({})} onAdd={() => onAdd()} />}
      {tool === 'info' && <InfoSheet onClose={close} />}
      {tool === 'palette' && <Palette onClose={close} openTool={openTool} onScan={() => setScan({})} onAdd={() => onAdd()} />}
      {tool === 'form' && <FormSheet onClose={close} onMarkup={() => markup()} />}
      {tool === 'redact' && <RedactSheet onClose={close} onMarkup={() => markup()} />}
      {tool === 'numbers' && <NumbersSheet onClose={close} />}
      {tool === 'watermark' && <WatermarkSheet onClose={close} />}
      {tool === 'ocr' && <OcrSheet onClose={close} />}
      {(tool === 'word' || tool === 'text') && <ConvertSheet onClose={close} initial={tool === 'word' ? 'docx' : 'txt'} />}
      {tool === 'recipes' && <RecipesSheet onClose={close} />}
      {tool === 'smart' && <SmartSheet onClose={close} onOcr={() => setTool('ocr')} />}
      {tool === 'cert' && <CertSheet onClose={close} />}
      {tool === 'pdfa' && <PdfASheet onClose={close} />}
      {reading && hasDoc && <Reader onBack={readerBack} onEdit={() => setReading(null)} onShare={() => setTool('share')} />}
      {compare && <Compare a={compare.a} b={compare.b} onClose={() => setCompare(null)} />}
      <input ref={cmpInput} type="file" hidden accept="application/pdf,.pdf" onChange={async e => {
        const f = e.target.files?.[0]; e.target.value = ''
        if (!f) return
        const st = S.getState()
        setCompare({ a: { name: st.name + '.pdf', bytes: await S.buildPlain() }, b: { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } })
      }} />
      {batch && <Batch files={batch.files} recipe={batch.recipe} onClose={() => setBatch(null)} />}
      {about && <AboutSheet onClose={() => setAbout(false)} />}
      {settings && <SettingsSheet onClose={() => setSettings(false)} onAbout={() => setAbout(true)} />}

      {view && <Viewer startKey={view} onClose={() => setView(null)} onMarkup={k => markup(k)} />}
      {edit && hasDoc && <Editor startKey={edit} onClose={() => setEdit(null)} />}
      {scan && <Scan onClose={() => setScan(null)} onDone={async (bytes, name) => {
        const at = scan.at
        setScan(null)
        await S.addPdfBytes(name + '.pdf', bytes, at)
        toast('Scan added. Save when you’re ready.')
      }} />}
      {dragOver && hasDoc && <div className="dropzone">Drop to add pages</div>}
      <PasswordPrompt />
      <Busy text={busy} />
      <Toasts />
    </>
  )
}
