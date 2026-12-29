import { getSettings } from '../lib/settings'
import { useEffect, useRef, useState } from 'react'
import { zipSync } from 'fflate'
import { ArrowDown, ArrowUp, Check, FileText, FileType2, Play, Plus, Share2, Trash2, Download, X, ScanText } from 'lucide-react'
import * as S from '../lib/store'
import { useStore } from '../lib/store'
import { Progress, Seg, Sheet, Toggle, toast } from './kit'
import { LANGS, hasLang, ocrPdf } from '../lib/ocr'
import { toDocx, toText } from '../lib/convert'
import { BUILT_IN, STEP_NAMES, deleteRecipe, describe, listRecipes, summary, restoreBuiltIns, runRecipe, saveRecipe, type Recipe, type Step } from '../lib/recipes'
import { canShare, saveFile, shareFile } from '../lib/platform'
import { imagesToPdf, prepareImage } from '../lib/engine'
import { fmtBytes, isImageFile, uid } from '../lib/util'
import { looksScanned, openPdf } from '../lib/render'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

/* ---------------- language picker ---------------- */
export function LangPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [have, setHave] = useState<Record<string, boolean>>({ eng: true })
  useEffect(() => { Promise.all(LANGS.map(async l => [l.code, await hasLang(l.code)] as const)).then(r => setHave(Object.fromEntries(r))) }, [])
  return (
    <div className="field">
      <span>Languages on the page</span>
      <div className="chips" role="group" aria-label="Languages">
        {LANGS.map(l => (
          <button key={l.code} className="chip" aria-pressed={value.includes(l.code)} lang={l.code === 'eng' ? 'en' : undefined}
            onClick={() => { const on = value.includes(l.code); const n = on ? value.filter(x => x !== l.code) : [...value, l.code].slice(-3); onChange(n.length ? n : ['eng']) }}>
            {l.code === 'eng' ? l.name : `${l.native} · ${l.name}`}{!have[l.code] && <small className="dl"> ↓</small>}
          </button>
        ))}
      </div>
      <small className="hint">Pick up to three. Languages marked ↓ download once (about 2 to 10 MB), then work offline.</small>
    </div>
  )
}

/* ---------------- OCR ---------------- */
export function OcrSheet({ onClose }: { onClose: () => void }) {
  const selCount = useStore(s => s.selected.size)
  const [langs, setLangs] = useState<string[]>(() => getSettings().ocrLangs)
  const [force, setForce] = useState(false)
  const [only, setOnly] = useState(false)
  const [prog, setProg] = useState<{ v: number | null; msg: string } | null>(null)
  const stop = useRef(false)
  const run = async () => {
    stop.current = false
    setProg({ v: null, msg: 'Getting ready…' })
    try {
      const st = S.getState()
      const pages = only && st.selected.size ? new Set(st.pages.map((p, i) => (st.selected.has(p.key) ? i : -1)).filter(i => i >= 0)) : undefined
      const r = await ocrPdf(await S.buildPlain(), langs, { force, pages }, (d, t, msg) => setProg({ v: t ? d / t : null, msg: msg || '' }), () => stop.current)
      if (!r.read) { toast(r.skipped ? 'Every page already has text you can search. Turn on “Read pages that already have text” to read them anyway.' : 'No text was found.'); onClose(); return }
      await S.replaceAll(r.bytes)
      toast(`Read ${r.read} ${r.read === 1 ? 'page' : 'pages'}, ${r.words} words. You can now search and copy the text. Save to keep it.`, { action: { label: 'Undo', run: S.undo }, ms: 7000 })
      onClose()
    } catch (e: any) {
      if (e.message !== 'Stopped') toast('Reading the text didn’t work: ' + e.message, { err: true })
    } finally { setProg(null) }
  }
  return (
    <Sheet title="Make text searchable" onClose={() => { stop.current = true; onClose() }} lede="Reads the words on scanned pages and adds them as an invisible layer, so you can search, select and copy. The pages look exactly the same.">
      <LangPicker value={langs} onChange={setLangs} />
      <Toggle label="Read pages that already have text" hint="Only needed if the text there is wrong or garbled" checked={force} onChange={setForce} />
      {selCount > 0 && <Toggle label={`Only the ${selCount} selected ${selCount === 1 ? 'page' : 'pages'}`} checked={only} onChange={setOnly} />}
      {prog && <><Progress value={prog.v} /><p className="note" aria-live="polite">{prog.msg}</p></>}
      <div className="actions">
        {prog ? <button className="btn" onClick={() => { stop.current = true }}>Stop</button>
          : <button className="btn primary" onClick={run}><ScanText size={17} />Read the text</button>}
      </div>
    </Sheet>
  )
}

/* ---------------- PDF to Word / text ---------------- */
export function ConvertSheet({ onClose, initial = 'docx' }: { onClose: () => void; initial?: 'docx' | 'txt' }) {
  const name = useStore(s => s.name)
  const [as, setAs] = useState<'docx' | 'txt'>(initial)
  const [scanned, setScanned] = useState<boolean | null>(null)
  const [readFirst, setReadFirst] = useState(true)
  const [langs, setLangs] = useState<string[]>(() => getSettings().ocrLangs)
  const [prog, setProg] = useState<string | null>(null)
  useEffect(() => { (async () => { const { doc } = await openPdf(await S.buildPlain()); setScanned(await looksScanned(doc)); (doc as any).destroy?.() })().catch(() => setScanned(false)) }, [])
  const go = async (share: boolean) => {
    setProg('Getting ready…')
    try {
      let b = await S.buildPlain()
      if (scanned && readFirst) b = (await ocrPdf(b, langs, {}, (d, t, m) => setProg(m || `Reading page ${d + 1} of ${t}…`))).bytes
      setProg(as === 'docx' ? 'Building the Word file…' : 'Collecting the text…')
      const r = as === 'docx' ? await toDocx(b, name) : await (async () => { const t = await toText(b); return { bytes: new TextEncoder().encode(t.text), empty: t.empty } })()
      if (r.empty) { toast('No text was found in this file. If it’s a scan, turn on “Read scanned pages first”.', { err: true }); return }
      const fname = `${name}.${as}`, mime = as === 'docx' ? DOCX : 'text/plain'
      const ok = share ? await shareFile(r.bytes, fname, mime) : await saveFile(r.bytes, fname, mime)
      if (ok) { toast(`Saved ${fname} · ${fmtBytes(r.bytes.length)}`); onClose() }
    } catch (e: any) { toast('Converting didn’t work: ' + e.message, { err: true }) } finally { setProg(null) }
  }
  return (
    <Sheet title={as === 'docx' ? 'PDF to Word' : 'PDF to text'} onClose={onClose} lede={as === 'docx' ? 'Makes an editable Word file with headings, bold, italics and pictures kept. Complex layouts and tables come out as plain paragraphs.' : 'Saves all the words as a plain text file, page by page.'}>
      <Seg label="Make" value={as} onChange={setAs} options={[['docx', 'Word (.docx)'], ['txt', 'Text (.txt)']]} />
      {scanned && <>
        <p className="note">This looks like a scan, so its words need reading first.</p>
        <Toggle label="Read scanned pages first" checked={readFirst} onChange={setReadFirst} />
        {readFirst && <LangPicker value={langs} onChange={setLangs} />}
      </>}
      {prog && <><Progress value={null} /><p className="note" aria-live="polite">{prog}</p></>}
      <div className="actions">
        {canShare() && <button className="btn" disabled={!!prog || scanned == null} onClick={() => go(true)}><Share2 size={17} />Share</button>}
        <button className="btn primary" disabled={!!prog || scanned == null} onClick={() => go(false)}>{as === 'docx' ? <FileType2 size={17} /> : <FileText size={17} />}Save {as === 'docx' ? 'Word file' : 'text'}</button>
      </div>
    </Sheet>
  )
}

/* ---------------- recipes ---------------- */
const ADDABLE: { make: () => Step; label: string }[] = [
  { make: () => ({ t: 'ocr', langs: ['eng'] }), label: STEP_NAMES.ocr },
  { make: () => ({ t: 'compress', mode: 'target', kb: 500, gray: false }), label: 'Compress under a size' },
  { make: () => ({ t: 'compress', mode: 'level', level: 'balanced', gray: false }), label: 'Compress by level' },
  { make: () => ({ t: 'redact', kinds: ['id', 'card'] }), label: STEP_NAMES.redact },
  { make: () => ({ t: 'strip' }), label: STEP_NAMES.strip },
  { make: () => ({ t: 'numbers' }), label: STEP_NAMES.numbers },
  { make: () => ({ t: 'watermark', text: 'CONFIDENTIAL' }), label: STEP_NAMES.watermark },
  { make: () => ({ t: 'password' }), label: STEP_NAMES.password },
  { make: () => ({ t: 'output', as: 'docx' }), label: 'Turn into a Word file' },
  { make: () => ({ t: 'output', as: 'txt' }), label: 'Turn into plain text' }
]

function StepOptions({ s, set }: { s: Step; set: (s: Step) => void }) {
  if (s.t === 'compress' && s.mode === 'target') return <div className="chips">{[100, 200, 500, 1024, 2048].map(kb => <button key={kb} className="chip" aria-pressed={s.kb === kb} onClick={() => set({ ...s, kb })}>{kb >= 1024 ? kb / 1024 + ' MB' : kb + ' KB'}</button>)}</div>
  if (s.t === 'compress' && s.mode === 'level') return <div className="chips">{(['light', 'balanced', 'strong'] as const).map(l => <button key={l} className="chip" aria-pressed={s.level === l} onClick={() => set({ ...s, level: l })}>{l[0].toUpperCase() + l.slice(1)}</button>)}</div>
  if (s.t === 'watermark') return <input className="input" value={s.text} onChange={e => set({ ...s, text: e.target.value })} aria-label="Watermark words" />
  if (s.t === 'ocr') return <div className="chips">{LANGS.slice(0, 7).map(l => <button key={l.code} className="chip" aria-pressed={s.langs.includes(l.code)} onClick={() => { const on = s.langs.includes(l.code); const n = on ? s.langs.filter(x => x !== l.code) : [...s.langs, l.code].slice(-3); set({ ...s, langs: n.length ? n : ['eng'] }) }}>{l.name}</button>)}</div>
  if (s.t === 'password') return <small className="hint">You’ll type the password each time the recipe runs. It’s never saved.</small>
  return null
}

export function RecipeEditor({ recipe, onClose, onSaved }: { recipe?: Recipe; onClose: () => void; onSaved: (r: Recipe) => void }) {
  const [name, setName] = useState(recipe?.name ?? '')
  const [steps, setSteps] = useState<Step[]>(recipe?.steps ?? [])
  const [adding, setAdding] = useState(!recipe)
  const outIdx = steps.findIndex(s => s.t === 'output')
  const add = (s: Step) => {
    // a conversion is always the last step
    const rest = steps.filter(x => x.t !== 'output')
    setSteps(s.t === 'output' ? [...rest, s] : outIdx >= 0 ? [...rest, s, steps[outIdx]] : [...steps, s])
    setAdding(false)
  }
  const move = (i: number, d: number) => { const n = [...steps]; const j = i + d; if (j < 0 || j >= n.length || n[j].t === 'output' || n[i].t === 'output') return; [n[i], n[j]] = [n[j], n[i]]; setSteps(n) }
  return (
    <Sheet title={recipe ? 'Edit recipe' : 'New recipe'} onClose={onClose} lede="A recipe runs the same steps, in order, on any file. Use it on the file you have open or on many files at once.">
      <label className="field"><span>Name</span><input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Bills for the tax folder" /></label>
      <ol className="steps">
        {steps.map((s, i) => (
          <li key={i} className="step">
            <div className="step-h">
              <b>{i + 1}. {describe(s)}</b>
              <span>
                <button className="icon-btn sm" onClick={() => move(i, -1)} disabled={i === 0 || s.t === 'output'} aria-label="Move up"><ArrowUp size={16} /></button>
                <button className="icon-btn sm" onClick={() => move(i, 1)} disabled={i >= steps.length - 1 || s.t === 'output' || steps[i + 1]?.t === 'output'} aria-label="Move down"><ArrowDown size={16} /></button>
                <button className="icon-btn sm" onClick={() => setSteps(steps.filter((_, k) => k !== i))} aria-label={`Remove ${describe(s)}`}><Trash2 size={16} /></button>
              </span>
            </div>
            <StepOptions s={s} set={n => setSteps(steps.map((x, k) => (k === i ? n : x)))} />
          </li>
        ))}
      </ol>
      {adding ? (
        <div className="choices">
          {ADDABLE.map(a => <button key={a.label} className="choice" onClick={() => add(a.make())}><Plus size={17} /><b>{a.label}</b></button>)}
        </div>
      ) : <button className="btn block" onClick={() => setAdding(true)}><Plus size={17} />Add a step</button>}
      <div className="actions">
        <button className="btn primary" disabled={!name.trim() || !steps.length} onClick={async () => { const r = await saveRecipe({ id: recipe?.id ?? uid('r'), name: name.trim(), steps, builtIn: recipe?.builtIn }); toast('Recipe saved'); onSaved(r) }}><Check size={17} />Save recipe</button>
      </div>
    </Sheet>
  )
}

function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <label className="field"><span>Password for the finished files</span><input className="input" type="password" autoComplete="new-password" value={value} onChange={e => onChange(e.target.value)} /></label>
}

/** Pick and run a recipe on the open file. */
export function RecipesSheet({ onClose }: { onClose: () => void }) {
  const name = useStore(s => s.name)
  const [list, setList] = useState<Recipe[] | null>(null)
  const [edit, setEdit] = useState<Recipe | 'new' | null>(null)
  const [pick, setPick] = useState<Recipe | null>(null)
  const [pw, setPw] = useState('')
  const [prog, setProg] = useState<string | null>(null)
  const reload = () => listRecipes().then(setList)
  useEffect(() => { reload() }, [])
  if (edit) return <RecipeEditor recipe={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload() }} />
  const run = async (r: Recipe) => {
    setProg('Starting…')
    try {
      const out = await runRecipe(await S.buildPlain(), r.steps, { password: pw, progress: setProg })
      if (out.ext === 'pdf') {
        await S.replaceAll(out.bytes)
        if (out.notes.length) toast(`${r.name}: done. Now ${fmtBytes(out.bytes.length)}, ${out.notes.join(', ')}.`, { action: { label: 'Undo', run: S.undo }, ms: 7000 })
        else toast(`${r.name}: done. Now ${fmtBytes(out.bytes.length)}. Save to keep it.`, { action: { label: 'Undo', run: S.undo } })
      } else {
        const fname = `${name}.${out.ext}`
        if (await saveFile(out.bytes, fname, out.mime)) toast(`Saved ${fname}`)
      }
      onClose()
    } catch (e: any) { toast(`${r.name} didn’t finish: ` + e.message, { err: true }) } finally { setProg(null) }
  }
  const needsPw = pick?.steps.some(s => s.t === 'password')
  return (
    <Sheet title="Recipes" onClose={onClose} lede="Run a saved set of steps on this file.">
      {!list ? <Progress value={null} /> : (
        <div className="choices">
          {list.map(r => (
            <div key={r.id} className="recipe">
              <button className="choice" aria-pressed={pick?.id === r.id} onClick={() => setPick(r)}>
                <div><b>{r.name}</b><span>{summary(r.steps)}</span></div>
              </button>
              <button className="icon-btn sm" onClick={() => setEdit(r)} aria-label={`Edit ${r.name}`}><FileText size={16} /></button>
              <button className="icon-btn sm" onClick={async () => { await deleteRecipe(r); reload() }} aria-label={`Delete ${r.name}`}><Trash2 size={16} /></button>
            </div>
          ))}
        </div>
      )}
      {list && list.filter(r => r.builtIn).length < BUILT_IN.length && <button className="link" onClick={async () => { await restoreBuiltIns(); reload() }}>Bring back the starter recipes</button>}
      {needsPw && <PasswordField value={pw} onChange={setPw} />}
      {prog && <><Progress value={null} /><p className="note" aria-live="polite">{prog}</p></>}
      <div className="actions">
        <button className="btn" onClick={() => setEdit('new')}><Plus size={17} />New recipe</button>
        <button className="btn primary" disabled={!pick || !!prog || (needsPw && !pw)} onClick={() => pick && run(pick)}><Play size={17} />Run</button>
      </div>
    </Sheet>
  )
}

/* ---------------- batch: many files, one recipe ---------------- */
interface Job { id: string; file: File; status: 'waiting' | 'working' | 'done' | 'failed'; msg?: string; out?: { name: string; bytes: Uint8Array; mime: string } }

export function Batch({ files: initial, recipe: initialRecipe, onClose }: { files: File[]; recipe?: Recipe; onClose: () => void }) {
  const [jobs, setJobs] = useState<Job[]>(() => initial.map(f => ({ id: uid('j'), file: f, status: 'waiting' })))
  const [list, setList] = useState<Recipe[]>([])
  const [pick, setPick] = useState<Recipe | null>(initialRecipe ?? null)
  const [edit, setEdit] = useState<Recipe | 'new' | null>(null)
  const [pw, setPw] = useState('')
  const [running, setRunning] = useState(false)
  const stop = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const reload = () => listRecipes().then(l => { setList(l); setPick(p => p ? l.find(x => x.id === p.id) ?? p : l[0] ?? null) })
  useEffect(() => { reload() }, [])
  const upd = (id: string, p: Partial<Job>) => setJobs(js => js.map(j => (j.id === id ? { ...j, ...p } : j)))
  const run = async () => {
    if (!pick) return
    stop.current = false
    setRunning(true)
    for (const j of jobs) {
      if (stop.current) break
      if (j.status === 'done') continue
      upd(j.id, { status: 'working', msg: 'Opening…' })
      try {
        let bytes: Uint8Array
        if (isImageFile(j.file)) bytes = await imagesToPdf([await prepareImage(j.file)], 'a4', 0)
        else bytes = new Uint8Array(await j.file.arrayBuffer())
        const out = await runRecipe(bytes, pick.steps, { password: pw, progress: m => upd(j.id, { msg: m }), cancelled: () => stop.current })
        const baseName = j.file.name.replace(/\.[^.]+$/, '')
        upd(j.id, { status: 'done', msg: [fmtBytes(out.bytes.length), ...out.notes].join(' · '), out: { name: `${baseName}.${out.ext}`, bytes: out.bytes, mime: out.mime } })
      } catch (e: any) {
        upd(j.id, { status: 'failed', msg: e.message === 'Stopped' ? 'Stopped' : /password|encrypt/i.test(e.message) ? 'This file has a password. Open it on its own first.' : 'Didn’t work: ' + e.message })
      }
    }
    setRunning(false)
  }
  const done = jobs.filter(j => j.out)
  const saveAll = async (share: boolean) => {
    if (!done.length) return
    let name: string, bytes: Uint8Array, mime: string
    if (done.length === 1) ({ name, bytes, mime } = done[0].out!)
    else {
      const used = new Set<string>()
      const files: Record<string, Uint8Array> = {}
      for (const j of done) { let n = j.out!.name; let k = 2; while (used.has(n)) n = j.out!.name.replace(/(\.\w+)$/, ` (${k++})$1`); used.add(n); files[n] = j.out!.bytes }
      name = `${pick?.name ?? 'papertrail'}.zip`; bytes = zipSync(files, { level: 0 }); mime = 'application/zip'
    }
    const ok = share ? await shareFile(bytes, name, mime) : await saveFile(bytes, name, mime)
    if (ok) toast(done.length === 1 ? `Saved ${name}` : `Saved ${done.length} files in ${name}`)
  }
  if (edit) return <RecipeEditor recipe={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSaved={r => { setEdit(null); setPick(r); reload() }} />
  const needsPw = pick?.steps.some(s => s.t === 'password')
  return (
    <div className="batch" role="dialog" aria-label="Do the same to many files">
      <header className="bar">
        <button className="icon-btn" onClick={() => { stop.current = true; onClose() }} aria-label="Close"><X size={21} /></button>
        <div className="title"><b style={{ fontWeight: 650 }}>Many files at once</b><span>{jobs.length} {jobs.length === 1 ? 'file' : 'files'}</span></div>
      </header>
      <div className="batch-body">
        <section>
          <h3>1. Pick a recipe</h3>
          <div className="choices">
            {list.map(r => (
              <button key={r.id} className="choice" aria-pressed={pick?.id === r.id} onClick={() => setPick(r)} disabled={running}>
                <div><b>{r.name}</b><span>{summary(r.steps)}</span></div>
              </button>
            ))}
          </div>
          <div className="row" style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={() => setEdit('new')} disabled={running}><Plus size={17} />New recipe</button>
            {pick && <button className="btn ghost" onClick={() => setEdit(pick)} disabled={running}>Edit this one</button>}
          </div>
          {needsPw && <PasswordField value={pw} onChange={setPw} />}
        </section>
        <section>
          <h3>2. Files</h3>
          <div className="jobs">
            {jobs.map(j => (
              <div key={j.id} className={'job ' + j.status}>
                <span className="dot" aria-hidden="true">{j.status === 'done' ? <Check size={14} /> : j.status === 'working' ? <span className="spin" /> : j.status === 'failed' ? '!' : ''}</span>
                <div><b>{j.file.name}</b><span>{j.msg ?? fmtBytes(j.file.size)}</span></div>
                {!running && j.status !== 'done' && <button className="icon-btn sm" onClick={() => setJobs(jobs.filter(x => x.id !== j.id))} aria-label={`Remove ${j.file.name}`}><Trash2 size={15} /></button>}
              </div>
            ))}
          </div>
          {!running && <button className="btn" onClick={() => input.current?.click()}><Plus size={17} />Add files</button>}
          <input ref={input} type="file" hidden multiple accept="application/pdf,.pdf,image/*" onChange={e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; setJobs(js => [...js, ...f.map(file => ({ id: uid('j'), file, status: 'waiting' as const }))]) }} />
        </section>
      </div>
      <nav className="dock batch-dock" aria-label="Batch actions">
        {running ? <button onClick={() => { stop.current = true }}><X size={20} />Stop</button>
          : <button onClick={run} disabled={!pick || !jobs.length || (needsPw && !pw) || jobs.every(j => j.status === 'done')} className="go"><Play size={20} />Run on {jobs.filter(j => j.status !== 'done').length || jobs.length}</button>}
        {done.length > 0 && !running && <>
          <button onClick={() => saveAll(false)}><Download size={20} />Save {done.length > 1 ? 'all' : ''}</button>
          {canShare() && <button onClick={() => saveAll(true)}><Share2 size={20} />Share</button>}
        </>}
      </nav>
    </div>
  )
}

