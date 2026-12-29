import { useEffect, useState } from 'react'
import { get, set } from 'idb-keyval'
import { Sheet, Seg, Toggle, toast } from './kit'
import { LangPicker } from './tools4'
import { setSetting, useSettings } from '../lib/settings'
import { clearRecents, listRecents } from '../lib/recents'
import { hasLang, LANGS, removeLang } from '../lib/ocr'
import { detectQuad, loadCv } from '../lib/scan/detect'
import { FILTER_LABEL, type Filter } from '../lib/scan/filters'
import { fmtBytes } from '../lib/util'

/** A made-up photo of a page on a desk, to check the page finder works on this device. */
function testPhoto() {
  const c = document.createElement('canvas')
  c.width = 600; c.height = 800
  const x = c.getContext('2d')!
  x.fillStyle = '#5b4636'; x.fillRect(0, 0, 600, 800)
  const p = [[130, 120], [470, 150], [450, 660], [110, 630]]
  x.fillStyle = '#f3f1ec'; x.beginPath(); p.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); x.fill()
  x.fillStyle = '#333'
  for (let i = 0; i < 16; i++) x.fillRect(150 + i * 1.2, 180 + i * 28, 250 - (i % 3) * 30, 6)
  return c
}

export function SettingsSheet({ onClose, onAbout }: { onClose: () => void; onAbout: () => void }) {
  const st = useSettings()
  const [recentCount, setRecentCount] = useState(0)
  const [sigs, setSigs] = useState(0)
  const [langs, setLangs] = useState<string[]>([])
  const [used, setUsed] = useState<number | null>(null)
  const [finder, setFinder] = useState<string | null>(null)
  const refresh = async () => {
    setRecentCount((await listRecents()).length)
    setSigs(((await get<unknown[]>('papertrail.signatures').catch(() => [])) ?? []).length)
    const have = await Promise.all(LANGS.filter(l => l.code !== 'eng').map(async l => (await hasLang(l.code)) ? l.code : ''))
    setLangs(have.filter(Boolean))
    const e = await navigator.storage?.estimate?.().catch(() => null)
    setUsed(e?.usage ?? null)
  }
  useEffect(() => { refresh() }, [])

  const checkFinder = async () => {
    setFinder('Checking…')
    const t = performance.now()
    try {
      const { cv } = await loadCv()
      const ready = performance.now() - t
      const t2 = performance.now()
      const q = detectQuad(cv, testPhoto())
      const ms = performance.now() - t2
      setFinder(q ? `Working. It started in ${(ready / 1000).toFixed(1)} s and found the test page in ${ms.toFixed(0)} ms.` : 'It started, but it didn’t find the test page.')
    } catch (e: any) {
      setFinder(`It couldn’t start on this device (${String(e?.message || e).slice(0, 80)}).`)
    }
  }

  return (
    <Sheet title="Settings" onClose={onClose}>
      <div className="field">
        <span>Look</span>
        <Seg label="Look" value={st.theme} onChange={v => setSetting('theme', v)} options={[['auto', 'Match phone'], ['light', 'Light'], ['dark', 'Dark']]} />
      </div>

      <h3 className="set-h">Scanning</h3>
      <Toggle label="Find and crop the page by itself" hint="Outlines the page in the camera and crops each photo to it. You can still adjust the corners." checked={st.autoCrop} onChange={v => setSetting('autoCrop', v)} />
      <Toggle label="Take the photo by itself" hint="When the page has been steady for a moment, the scanner takes the photo. You can also turn this off with Auto in the scanner." checked={st.autoShutter} onChange={v => setSetting('autoShutter', v)} />
      <div className="field">
        <span>Clean-up for documents</span>
        <Seg label="Clean-up for documents" value={st.scanFilter} onChange={v => setSetting('scanFilter', v)}
          options={(['auto', 'gray', 'bw', 'original'] as Filter[]).map(f => [f, FILTER_LABEL[f]] as [Filter, string])} />
      </div>
      <div className="field">
        <span>Page size for scans</span>
        <Seg label="Page size for scans" value={st.scanPaper} onChange={v => setSetting('scanPaper', v)} options={[['a4', 'A4'], ['letter', 'Letter'], ['fit', 'Fit photo']]} />
      </div>
      <div className="field">
        <button className="btn" onClick={checkFinder}>Check the page finder</button>
        {finder && <small className="hint" role="status">{finder}</small>}
      </div>

      <h3 className="set-h">Reading text</h3>
      <LangPicker value={st.ocrLangs} onChange={v => setSetting('ocrLangs', v)} />
      {langs.length > 0 && (
        <div className="field">
          <span>Downloaded languages</span>
          <div className="chips">
            {langs.map(code => (
              <button key={code} className="chip" onClick={async () => { await removeLang(code); if (st.ocrLangs.includes(code)) setSetting('ocrLangs', st.ocrLangs.filter(x => x !== code).length ? st.ocrLangs.filter(x => x !== code) : ['eng']); refresh(); toast('Language removed. It downloads again when you need it.') }}>
                Remove {LANGS.find(l => l.code === code)?.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <h3 className="set-h">Files</h3>
      <Toggle label="Open PDFs from other apps for reading" hint="When you pick papertrail in Open with, the file opens in the reading view. Tap Edit there for the page tools." checked={st.readFirst} onChange={v => setSetting('readFirst', v)} />
      <Toggle label="Keep recent files" hint="Shows your last saved files on the home screen, stored only on this device." checked={st.recents} onChange={v => setSetting('recents', v)} />
      <div className="row" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
        <button className="btn" disabled={!recentCount} onClick={async () => { await clearRecents(); refresh(); toast('Recent files cleared') }}>Clear recent files{recentCount ? ` (${recentCount})` : ''}</button>
        <button className="btn" disabled={!sigs} onClick={async () => { await set('papertrail.signatures', []); refresh(); toast('Saved signatures removed') }}>Remove saved signatures{sigs ? ` (${sigs})` : ''}</button>
      </div>
      {used != null && <p className="note">papertrail is using {fmtBytes(used)} on this device, for the app itself, downloads and saved items.</p>}

      <button className="link" onClick={() => { onClose(); onAbout() }}>About papertrail · Version {__APP_VERSION__}</button>
    </Sheet>
  )
}
