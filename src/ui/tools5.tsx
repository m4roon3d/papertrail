import { useEffect, useState } from 'react'
import { BadgeCheck, Copy, FileKey2, Plus, ShieldAlert, ShieldCheck, Sparkles, Trash2, Archive } from 'lucide-react'
import * as S from '../lib/store'
import { useStore } from '../lib/store'
import { Progress, Seg, Sheet, Toggle, toast } from './kit'
import { mu } from '../lib/mu'
import { aiAnswer, aiSummary, onDeviceAI, search, suggestName, summarize, type Passage, type Sentence } from '../lib/smart'
import { certSign, checkSignatures, createIdentity, importIdentity, listIdentities, removeIdentity, type Identity, type SigCheck } from '../lib/cert'
import { toPdfA } from '../lib/pdfa'
import { saveFile } from '../lib/platform'
import { fmtBytes } from '../lib/util'

/* ---------------- summary and questions ---------------- */
export function SmartSheet({ onClose, onOcr }: { onClose: () => void; onOcr: () => void }) {
  const [pages, setPages] = useState<string[] | null>(null)
  const [tab, setTab] = useState<'sum' | 'ask' | 'name'>('sum')
  const [sum, setSum] = useState<Sentence[]>([])
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Passage[] | null>(null)
  const [ai, setAi] = useState<'available' | 'downloadable' | 'downloading' | 'unavailable'>('unavailable')
  const [useAi, setUseAi] = useState(false)
  const [aiText, setAiText] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    S.buildPlain().then(b => mu.text(b)).then(p => { setPages(p); setSum(summarize(p)) }).catch(() => setPages([]))
    onDeviceAI().then(setAi)
  }, [])
  const empty = pages && !pages.join('').replace(/\s+/g, '')
  const runAi = async () => {
    if (!pages) return
    setBusy(true); setAiText(null)
    try { setAiText(tab === 'sum' ? await aiSummary(pages.join('\n\n')) : await aiAnswer(q, hits ?? search(pages, q, 4))) }
    catch (e: any) { toast('The on-device AI didn’t answer: ' + e.message, { err: true }) } finally { setBusy(false) }
  }
  const ask = () => { if (pages && q.trim()) { setHits(search(pages, q)); setAiText(null) } }
  const name = pages ? suggestName(pages) : ''
  return (
    <Sheet title="Summary and questions" onClose={onClose} lede="Worked out on this device. Nothing is sent anywhere.">
      {!pages ? <Progress value={null} /> : empty ? (
        <>
          <p className="note">This file has no text yet, so it’s probably a scan. Read its text first, then come back.</p>
          <div className="actions"><button className="btn primary" onClick={() => { onClose(); onOcr() }}>Read the text</button></div>
        </>
      ) : <>
        <Seg label="Show" value={tab} onChange={t => { setTab(t); setAiText(null) }} options={[['sum', 'Summary'], ['ask', 'Ask'], ['name', 'File name']]} />
        {(ai === 'available' || ai === 'downloadable') && tab !== 'name' && (
          <Toggle label="Use the browser’s on-device AI" hint={ai === 'available' ? 'Free, and stays on this device' : 'Free and on this device, but Chrome downloads its model first (a few GB)'} checked={useAi} onChange={v => { setUseAi(v); setAiText(null) }} />
        )}
        {tab === 'sum' && <>
          {useAi ? (aiText ? <div className="answer">{aiText}</div> : <button className="btn block" disabled={busy} onClick={runAi}><Sparkles size={17} />{busy ? 'Thinking…' : 'Write a summary'}</button>)
            : <>
              <p className="hint">The sentences that best sum up the file, in the order they appear.</p>
              <ul className="sum">{sum.map((s, i) => <li key={i}>{s.text} <small>p. {s.page + 1}</small></li>)}</ul>
            </>}
          <div className="actions"><button className="btn" onClick={() => { navigator.clipboard?.writeText(aiText ?? sum.map(s => '• ' + s.text).join('\n')); toast('Summary copied') }}><Copy size={16} />Copy</button></div>
        </>}
        {tab === 'ask' && <>
          <form onSubmit={e => { e.preventDefault(); ask() }} style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <input className="input" value={q} onChange={e => setQ(e.target.value)} placeholder="e.g. When is the rent due?" aria-label="Your question" />
            <button className="btn primary" disabled={!q.trim()}>Ask</button>
          </form>
          {hits && !hits.length && <p className="note">I couldn’t find anything about that in this file.</p>}
          {useAi && hits && hits.length > 0 && (aiText ? <div className="answer">{aiText}</div> : <button className="btn block" disabled={busy} onClick={runAi}><Sparkles size={17} />{busy ? 'Thinking…' : 'Answer in a sentence'}</button>)}
          {hits && hits.length > 0 && <div className="passages">{hits.map((h, i) => <blockquote key={i}>{h.text}<small>Page {h.page + 1}</small></blockquote>)}</div>}
        </>}
        {tab === 'name' && <>
          <p className="hint">A name from the file’s own title and date.</p>
          <div className="answer"><b>{name}.pdf</b></div>
          <div className="actions"><button className="btn primary" onClick={() => { S.rename(name); toast(`Renamed to ${name}`); onClose() }}>Use this name</button></div>
        </>}
      </>}
    </Sheet>
  )
}

/* ---------------- certificate signatures ---------------- */
export function CertSheet({ onClose }: { onClose: () => void }) {
  const count = useStore(s => s.pages.length)
  const [mode, setMode] = useState<'sign' | 'check'>('sign')
  const [ids, setIds] = useState<Identity[] | null>(null)
  const [pick, setPick] = useState<Identity | null>(null)
  const [make, setMake] = useState<'new' | 'import' | null>(null)
  const [f, setF] = useState({ name: '', email: '', pw: '', pw2: '', file: null as Uint8Array | null })
  const [pw, setPw] = useState('')
  const [reason, setReason] = useState('')
  const [visible, setVisible] = useState(true)
  const [busy, setBusy] = useState(false)
  const [checks, setChecks] = useState<SigCheck[] | null>(null)
  const load = () => listIdentities().then(l => { setIds(l); setPick(p => (p && l.find(x => x.id === p.id)) || l[0] || null); if (!l.length) setMake('new') })
  useEffect(() => { load() }, [])
  useEffect(() => { if (mode === 'check') { setChecks(null); S.buildFinal().then(checkSignatures).then(setChecks).catch(() => setChecks([])) } }, [mode])

  const create = async () => {
    setBusy(true)
    try {
      const id = make === 'new' ? await createIdentity(f.name.trim(), f.email.trim(), f.pw) : await importIdentity(f.file!, f.pw)
      toast(make === 'new' ? 'Signing identity made. It stays on this device.' : `Added ${id.name}`)
      setMake(null); setF({ name: '', email: '', pw: '', pw2: '', file: null }); await load(); setPick(id)
    } catch (e: any) { toast(e.message, { err: true }) } finally { setBusy(false) }
  }
  const sign = async () => {
    if (!pick) return
    setBusy(true)
    try {
      if (S.getState().lock) throw new Error('remove the password first. You can add it again after signing')
      const out = await certSign(await S.buildPlain(), { identity: pick, password: pw, reason: reason.trim() || undefined, page: count - 1, visible })
      const name = S.getState().name + ' (signed).pdf'
      if (await saveFile(out, name, 'application/pdf')) toast(`Saved ${name}. Any change to it from now on breaks the signature.`, { ms: 7000 })
      onClose()
    } catch (e: any) { toast('Signing didn’t work: ' + e.message, { err: true }) } finally { setBusy(false) }
  }
  return (
    <Sheet title="Certificate signature" onClose={onClose} lede="A digital seal that proves who signed and shows if anything changed afterwards. It’s different from drawing your signature.">
      <Seg label="What to do" value={mode} onChange={setMode} options={[['sign', 'Sign'], ['check', 'Check signatures']]} />
      {mode === 'check' && (
        !checks ? <Progress value={null} /> : !checks.length ? <p className="note">This file has no certificate signatures.</p> : (
          <div className="sigchecks">
            {checks.map((c, i) => {
              const good = c.intact && !c.problem
              return <div key={i} className={'sigcheck ' + (good ? 'good' : 'bad')}>
                {good ? <ShieldCheck size={22} /> : <ShieldAlert size={22} />}
                <div>
                  <b>{c.signer}</b>
                  <span>{c.problem ? c.problem : !c.intact ? 'The file was changed after it was signed, or the seal is broken.' : c.wholeFile ? 'Not changed since it was signed.' : 'The signed part is unchanged, but something was added later, such as another signature or a comment.'}</span>
                  {c.when && <span>Signed {c.when.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}{c.reason ? ` · ${c.reason}` : ''}</span>}
                  <span>{c.selfMade ? 'The signer made this certificate themselves, so no authority vouches for who they are.' : `Certificate from ${c.issuer}. papertrail can’t check whether that authority is trusted.`}{c.expired ? ' The certificate had expired when it was used.' : ''}</span>
                </div>
              </div>
            })}
          </div>
        )
      )}
      {mode === 'sign' && <>
        {make ? (
          <div className="mkid">
            <Seg label="Identity" value={make} onChange={setMake} options={[['new', 'Make one'], ['import', 'Use a .p12 or .pfx file']]} />
            {make === 'new' ? <>
              <label className="field"><span>Your name, as it should appear</span><input className="input" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoComplete="name" /></label>
              <label className="field"><span>Email (optional)</span><input className="input" type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} autoComplete="email" /></label>
            </> : (
              <label className="btn" style={{ width: '100%', marginBottom: 14 }}><FileKey2 size={18} />{f.file ? 'Picked. Pick another file' : 'Pick your .p12 or .pfx file'}
                <input type="file" hidden accept=".p12,.pfx,application/x-pkcs12" onChange={async e => { const x = e.target.files?.[0]; e.target.value = ''; if (x) setF({ ...f, file: new Uint8Array(await x.arrayBuffer()) }) }} />
              </label>
            )}
            <label className="field"><span>{make === 'new' ? 'Choose a password to lock it' : 'The file’s password'}</span><input className="input" type="password" autoComplete={make === 'new' ? 'new-password' : 'current-password'} value={f.pw} onChange={e => setF({ ...f, pw: e.target.value })} /></label>
            {make === 'new' && <label className="field"><span>Type the password again</span><input className="input" type="password" autoComplete="new-password" value={f.pw2} onChange={e => setF({ ...f, pw2: e.target.value })} /></label>}
            {make === 'new' && <p className="note">Others will see your name on the signature, but no authority has checked it. For signatures that offices must trust, use a certificate from a certifying authority, as a .p12 or .pfx file.</p>}
            <div className="actions">
              {!!ids?.length && <button className="btn" onClick={() => setMake(null)}>Back</button>}
              <button className="btn primary" disabled={busy || (make === 'new' ? !f.name.trim() || f.pw.length < 6 || f.pw !== f.pw2 : !f.file || !f.pw)} onClick={create}>{busy ? 'Working…' : make === 'new' ? 'Make my identity' : 'Add it'}</button>
            </div>
          </div>
        ) : <>
          <div className="choices">
            {ids?.map(i => (
              <div key={i.id} className="recipe">
                <button className="choice" aria-pressed={pick?.id === i.id} onClick={() => setPick(i)}><BadgeCheck size={19} /><div><b>{i.name}</b><span>{i.own ? 'Made on this device' : `From ${i.issuer}`} · valid until {i.until}</span></div></button>
                <button className="icon-btn sm" onClick={async () => { if (confirm(`Remove ${i.name} from this device?`)) { await removeIdentity(i.id); load() } }} aria-label={`Remove ${i.name}`}><Trash2 size={16} /></button>
              </div>
            ))}
          </div>
          <button className="link" onClick={() => setMake('new')}><Plus size={13} /> Add another identity</button>
          <label className="field" style={{ marginTop: 12 }}><span>Password for {pick?.name}</span><input className="input" type="password" autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} /></label>
          <label className="field"><span>Reason (optional)</span><input className="input" value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. I approve this document" /></label>
          <Toggle label="Show a signature box on the last page" checked={visible} onChange={setVisible} />
          <p className="note">The signed copy is saved as a new file. Sign last: any change to it afterwards breaks the signature.</p>
          <div className="actions"><button className="btn primary" disabled={busy || !pick || !pw} onClick={sign}>{busy ? 'Signing…' : 'Sign and save'}</button></div>
        </>}
      </>}
    </Sheet>
  )
}

/* ---------------- archive copy (PDF/A) ---------------- */
export function PdfASheet({ onClose }: { onClose: () => void }) {
  const name = useStore(s => s.name)
  const lock = useStore(s => s.lock)
  const [prog, setProg] = useState<string | null>(null)
  const go = async () => {
    setProg('Starting…')
    try {
      const r = await toPdfA(await S.buildPlain(), name, setProg)
      const fname = `${name} (archive).pdf`
      if (await saveFile(r.bytes, fname, 'application/pdf')) toast(`Saved ${fname} · ${fmtBytes(r.bytes.length)}${r.notes.length ? '. ' + r.notes.join('. ') : ''}`, { ms: 8000 })
      onClose()
    } catch (e: any) { toast('Making the archive copy didn’t work: ' + e.message, { err: true }) } finally { setProg(null) }
  }
  return (
    <Sheet title="Archive copy (PDF/A)" onClose={onClose} lede="Saves a copy in PDF/A-2b, the format courts, government offices and libraries ask for so files still open the same way in decades.">
      <ul className="sum">
        <li>Fonts are stored inside the file. Pages whose fonts can’t be stored become pictures with searchable text.</li>
        <li>Scripts and attached files are removed.</li>
        {lock && <li>Archive copies can’t have a password, so this copy won’t have one.</li>}
      </ul>
      {prog && <><Progress value={null} /><p className="note" aria-live="polite">{prog}</p></>}
      <div className="actions"><button className="btn primary" disabled={!!prog} onClick={go}><Archive size={17} />Save archive copy</button></div>
    </Sheet>
  )
}
