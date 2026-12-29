import { useEffect, useRef, useState } from 'react'
import { FilePlus2, ScanLine, Combine, Minimize2, Images, Scissors, LockKeyhole, ImageDown, FileText, Trash2, Signature, ClipboardList, EyeOff, ScanText, FileType2, Layers, ChevronRight, GitCompare, Settings } from 'lucide-react'
import { listRecipes, summary, type Recipe } from '../lib/recipes'
import { listRecents, loadRecent, removeRecent, type Recent } from '../lib/recents'
import { fmtBytes } from '../lib/util'
import { usePullToRefresh, PullIndicator } from './Pull'
import { isNative } from '../lib/platform'

export type Intent = 'compress' | 'split' | 'protect' | 'images' | 'markup' | 'form' | 'redact' | 'ocr' | 'word' | 'compare' | null

const QUICK: { id: string; icon: any; title: string; sub: string; accept: string; multi: boolean; intent: Intent }[] = [
  { id: 'merge', icon: Combine, title: 'Merge PDFs', sub: 'Join files, then reorder pages', accept: 'application/pdf,.pdf', multi: true, intent: null },
  { id: 'compress', icon: Minimize2, title: 'Compress', sub: 'Shrink to a size, like 200 KB', accept: 'application/pdf,.pdf', multi: false, intent: 'compress' },
  { id: 'photos', icon: Images, title: 'Photos to PDF', sub: 'JPG, PNG, HEIC, WebP', accept: 'image/*', multi: true, intent: null },
  { id: 'sign', icon: Signature, title: 'Sign and mark up', sub: 'Sign, highlight, stamp, add text', accept: 'application/pdf,.pdf,image/*', multi: false, intent: 'markup' },
  { id: 'form', icon: ClipboardList, title: 'Fill in a form', sub: 'Type into a PDF form’s boxes', accept: 'application/pdf,.pdf', multi: false, intent: 'form' },
  { id: 'redact', icon: EyeOff, title: 'Redact', sub: 'Hide ID numbers for good', accept: 'application/pdf,.pdf', multi: false, intent: 'redact' },
  { id: 'ocr', icon: ScanText, title: 'Searchable scan', sub: 'Read the text on scanned pages', accept: 'application/pdf,.pdf,image/*', multi: true, intent: 'ocr' },
  { id: 'word', icon: FileType2, title: 'PDF to Word', sub: 'An editable .docx, or plain text', accept: 'application/pdf,.pdf', multi: false, intent: 'word' },
  { id: 'compare', icon: GitCompare, title: 'Compare two PDFs', sub: 'See what changed between versions', accept: 'application/pdf,.pdf', multi: true, intent: 'compare' },
  { id: 'split', icon: Scissors, title: 'Split', sub: 'By range or every page', accept: 'application/pdf,.pdf', multi: false, intent: 'split' },
  { id: 'protect', icon: LockKeyhole, title: 'Password', sub: 'Lock or unlock a PDF', accept: 'application/pdf,.pdf', multi: false, intent: 'protect' },
  { id: 'images', icon: ImageDown, title: 'PDF to images', sub: 'Every page as JPG or PNG', accept: 'application/pdf,.pdf', multi: false, intent: 'images' }
]

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export function Home({ onFiles, onScan, onAbout, onSettings, onBatch, onCompare }: { onFiles: (f: File[], intent?: Intent) => void; onScan: () => void; onAbout: () => void; onSettings: () => void; onBatch: (f: File[], r?: Recipe) => void; onCompare: (f: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [pick, setPick] = useState<{ accept: string; multi: boolean; intent: Intent }>({ accept: 'application/pdf,.pdf,image/*', multi: true, intent: null })
  const [over, setOver] = useState(false)
  const [recents, setRecents] = useState<Recent[]>([])
  useEffect(() => { listRecents().then(setRecents) }, [])
  const [recipes, setRecipes] = useState<Recipe[]>([])
  useEffect(() => { listRecipes().then(setRecipes) }, [])
  const { pull, state } = usePullToRefresh(async () => {
    const [r, rc] = await Promise.all([listRecents(), listRecipes()])
    setRecents(r); setRecipes(rc)
    // on the website, also look for a newer version of the app
    if (!isNative) await navigator.serviceWorker?.getRegistration().then(g => g?.update()).catch(() => {})
  })
  const batchInput = useRef<HTMLInputElement>(null)
  const batchRecipe = useRef<Recipe | undefined>(undefined)

  const open = (accept: string, multi: boolean, intent: Intent) => {
    setPick({ accept, multi, intent })
    setTimeout(() => input.current?.click(), 0)
  }

  return (
    <>
    <PullIndicator pull={pull} state={state} />
    <main className={'home' + (state !== 'pulling' ? ' pulled' : '')} style={pull ? { transform: `translateY(${pull * 0.75}px)` } : undefined}>
      <div className="topline">
        <div className="brand"><img src="./icon.svg" alt="" /><span>papertrail<span className="dot">.</span></span></div>
        <span className="badge" title="Your files are processed on this device and never uploaded"><span className="pulse" />On this device</span>
        <button className="icon-btn gear" onClick={onSettings} aria-label="Settings"><Settings size={20} /></button>
      </div>
      <section className="hero">
        <h1>Every PDF job,<br />right on your device.</h1>
        <p>Merge, split, compress, scan and lock PDFs. Nothing is uploaded, there’s no sign-in, and it works offline.</p>
      </section>
      <div
        className={'drop' + (over ? ' over' : '')}
        onDragOver={e => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); const f = [...e.dataTransfer.files]; if (f.length) onFiles(f) }}
      >
        <div className="row">
          <button className="btn primary" onClick={() => open('application/pdf,.pdf,image/*', true, null)}><FilePlus2 size={18} />Open files</button>
          <button className="btn" onClick={onScan}><ScanLine size={18} />Scan</button>
        </div>
        <small>or drop PDFs and photos here</small>
      </div>
      <input ref={input} type="file" hidden accept={pick.accept} multiple={pick.multi}
        onChange={e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) { if (pick.intent === 'compare') onCompare(f); else onFiles(f, pick.intent) } }} />

      <div className="quick">
        {QUICK.map((q, i) => (
          <button key={q.id} style={{ '--i': i } as any} onClick={() => open(q.accept, q.multi, q.intent)}>
            <span className="ic"><q.icon size={18} /></span>
            <b>{q.title}</b><span>{q.sub}</span>
          </button>
        ))}
      </div>

      <div className="section-h"><h2>Many files at once</h2></div>
      <div className="recipes">
        <button className="recipe-card main" onClick={() => { batchRecipe.current = undefined; batchInput.current?.click() }}>
          <span className="ic"><Layers size={18} /></span><span className="meta"><b>Do the same to many files</b><span>Pick files, then a recipe. Results come as one ZIP.</span></span><ChevronRight size={18} />
        </button>
        {recipes.slice(0, 4).map(r => (
          <button key={r.id} className="recipe-card" onClick={() => { batchRecipe.current = r; batchInput.current?.click() }}>
            <span className="meta"><b>{r.name}</b><span>{summary(r.steps)}</span></span><ChevronRight size={18} />
          </button>
        ))}
      </div>
      <input ref={batchInput} type="file" hidden multiple accept="application/pdf,.pdf,image/*"
        onChange={e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) onBatch(f, batchRecipe.current) }} />

      {recents.length > 0 && <>
        <div className="section-h"><h2>Recent</h2></div>
        <div className="recents">
          {recents.map(r => (
            <div key={r.id} style={{ display: 'flex', gap: 6 }}>
              <button className="recent" onClick={async () => {
                const b = await loadRecent(r.id)
                if (b) onFiles([new File([b as BlobPart], r.name.endsWith('.pdf') ? r.name : r.name + '.pdf', { type: 'application/pdf' })])
              }}>
                <FileText size={20} color="var(--muted)" />
                <span className="meta"><b>{r.name}</b><span>{r.pages} {r.pages === 1 ? 'page' : 'pages'} · {fmtBytes(r.size)} · {ago(r.at)}</span></span>
              </button>
              <button className="icon-btn" aria-label={`Remove ${r.name} from recent`} onClick={async () => { await removeRecent(r.id); setRecents(await listRecents()) }}><Trash2 size={17} /></button>
            </div>
          ))}
        </div>
      </>}

      <footer className="foot">
        <span>No uploads · No sign-in · No ads · No limits</span>
        <button className="link" onClick={onAbout}>About papertrail</button>
      </footer>
    </main>
    </>
  )
}
