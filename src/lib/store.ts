import { useSyncExternalStore } from 'react'
import type { Lock, Page, Rot, Snapshot, Source } from './types'
import { NeedsPassword, openPdf } from './render'
import { mu } from './mu'
import { assemble, blankPdf, imagesToPdf, prepareImage, type PaperChoice } from './engine'
import { baseName, isImageFile, isPdfFile, uid } from './util'

export interface State {
  name: string
  sources: Record<string, Source>
  pages: Page[]
  lock?: Lock
  selected: Set<string>
  past: Snapshot[]
  future: Snapshot[]
  busy: string | null
  /** size of the file as first opened, for before/after messages */
  openedSize: number
}

const empty = (): State => ({ name: '', sources: {}, pages: [], selected: new Set(), past: [], future: [], busy: null, openedSize: 0 })

let state: State = empty()
const subs = new Set<() => void>()
function emit() { subs.forEach(f => f()) }
function setState(p: Partial<State>) { state = { ...state, ...p }; emit() }

export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(cb => { subs.add(cb); return () => subs.delete(cb) }, () => sel(state))
}
export const getState = () => state

type PasswordAsk = (fileName: string, retry: boolean) => Promise<string | null>
let askPassword: PasswordAsk = async () => null
export function setPasswordAsker(f: PasswordAsk) { askPassword = f }

function snap(): Snapshot { return { pages: state.pages, lock: state.lock, name: state.name } }
function commit(p: Partial<State>) {
  const past = [...state.past, snap()].slice(-60)
  setState({ ...p, past, future: [] })
}

export function undo() {
  const prev = state.past[state.past.length - 1]
  if (!prev) return
  setState({ ...prev, past: state.past.slice(0, -1), future: [snap(), ...state.future], selected: new Set() })
}
export function redo() {
  const next = state.future[0]
  if (!next) return
  setState({ ...next, future: state.future.slice(1), past: [...state.past, snap()], selected: new Set() })
}

export function closeWorkspace() {
  for (const s of Object.values(state.sources)) (s.doc as any).loadingTask?.destroy?.()?.catch?.(() => {})
  state = empty()
  emit()
}

async function makeSource(name: string, bytes: Uint8Array): Promise<Source> {
  const { doc, sizes } = await openPdf(bytes)
  return { id: uid('s'), name, bytes, doc, count: doc.numPages, sizes }
}

/** Open a PDF, asking for its password when needed. Returns null if the person gives up. */
async function loadPdfFile(name: string, bytes: Uint8Array): Promise<{ src: Source; password?: string } | null> {
  try {
    return { src: await makeSource(name, bytes) }
  } catch (e) {
    if (!(e instanceof NeedsPassword)) throw e
  }
  let retry = false
  for (;;) {
    setState({ busy: null })
    const pw = await askPassword(name, retry)
    if (pw == null) return null
    setState({ busy: 'Unlocking…' })
    const r = await mu.unlock(bytes, pw)
    if (r.ok && r.bytes) return { src: await makeSource(name, r.bytes), password: pw }
    retry = true
  }
}

export interface AddOptions { paper?: PaperChoice; margin?: number; at?: number }

/** Add PDFs and photos. Photos in one batch become pages of one new source. */
export async function addFiles(files: File[], opts: AddOptions = {}): Promise<{ added: number; skipped: string[] }> {
  const skipped: string[] = []
  const newPages: Page[] = []
  const newSources: Record<string, Source> = {}
  let lock: Lock | undefined = state.lock
  let firstName = ''
  let openedSize = 0
  try {
    const imgs = files.filter(isImageFile)
    const pdfs = files.filter(f => isPdfFile(f) && !isImageFile(f))
    for (const f of files) if (!isImageFile(f) && !isPdfFile(f)) skipped.push(f.name)
    for (const f of pdfs) {
      setState({ busy: `Opening ${f.name}…` })
      const bytes = new Uint8Array(await f.arrayBuffer())
      try {
        const r = await loadPdfFile(f.name, bytes)
        if (!r) { skipped.push(f.name); continue }
        newSources[r.src.id] = r.src
        for (let i = 0; i < r.src.count; i++) newPages.push({ key: uid(), src: r.src.id, index: i, rot: 0 })
        if (!firstName) firstName = baseName(f.name)
        openedSize += bytes.length
        if (r.password && !state.pages.length && !lock) lock = { user: r.password }
      } catch {
        skipped.push(f.name)
      }
    }
    if (imgs.length) {
      const prepared = []
      for (let i = 0; i < imgs.length; i++) {
        setState({ busy: imgs.length > 1 ? `Adding photo ${i + 1} of ${imgs.length}…` : 'Adding photo…' })
        try { prepared.push(await prepareImage(imgs[i])) } catch { skipped.push(imgs[i].name) }
      }
      if (prepared.length) {
        const bytes = await imagesToPdf(prepared, opts.paper ?? 'a4', opts.margin ?? 0)
        const src = await makeSource(imgs.length === 1 ? imgs[0].name : 'Photos', bytes)
        newSources[src.id] = src
        for (let i = 0; i < src.count; i++) newPages.push({ key: uid(), src: src.id, index: i, rot: 0 })
        if (!firstName) firstName = imgs.length === 1 ? baseName(imgs[0].name) : 'Photos'
      }
    }
    if (!newPages.length) return { added: 0, skipped }
    const at = opts.at ?? state.pages.length
    const pages = [...state.pages.slice(0, at), ...newPages, ...state.pages.slice(at)]
    const wasEmpty = !state.pages.length
    commit({
      sources: { ...state.sources, ...newSources },
      pages,
      lock,
      name: wasEmpty ? firstName || 'Untitled' : state.name,
      openedSize: wasEmpty ? openedSize : state.openedSize,
      selected: new Set(newPages.length && !wasEmpty ? newPages.map(p => p.key) : [])
    })
    if (wasEmpty) setState({ past: [] })
    return { added: newPages.length, skipped }
  } finally {
    setState({ busy: null })
  }
}

/** Add already-built pages (e.g. from the scanner) as one source. */
export async function addPdfBytes(name: string, bytes: Uint8Array, at?: number) {
  const src = await makeSource(name, bytes)
  const newPages = Array.from({ length: src.count }, (_, i) => ({ key: uid(), src: src.id, index: i, rot: 0 as Rot }))
  const wasEmpty = !state.pages.length
  const pos = at ?? state.pages.length
  commit({
    sources: { ...state.sources, [src.id]: src },
    pages: [...state.pages.slice(0, pos), ...newPages, ...state.pages.slice(pos)],
    name: wasEmpty ? baseName(name) : state.name,
    openedSize: wasEmpty ? bytes.length : state.openedSize
  })
  if (wasEmpty) setState({ past: [] })
}

export function setPages(pages: Page[]) { commit({ pages }) }
export function rename(name: string) { if (name.trim() && name !== state.name) commit({ name: name.trim() }) }
export function setLock(lock: Lock | undefined) { commit({ lock }) }

export function rotate(keys: Set<string>, delta: 90 | -90) {
  commit({ pages: state.pages.map(p => keys.has(p.key) ? { ...p, rot: (((p.rot + delta) % 360 + 360) % 360) as Rot } : p) })
}
export function remove(keys: Set<string>) {
  commit({ pages: state.pages.filter(p => !keys.has(p.key)), selected: new Set() })
}
export function duplicate(keys: Set<string>) {
  const pages: Page[] = []
  const added = new Set<string>()
  for (const p of state.pages) {
    pages.push(p)
    if (keys.has(p.key)) { const k = uid(); added.add(k); pages.push({ ...p, key: k }) }
  }
  commit({ pages, selected: added })
}
export function reverse(keys: Set<string>) {
  const idx = state.pages.map((p, i) => keys.has(p.key) ? i : -1).filter(i => i >= 0)
  const vals = idx.map(i => state.pages[i]).reverse()
  const pages = [...state.pages]
  idx.forEach((i, k) => { pages[i] = vals[k] })
  commit({ pages })
}
export async function insertBlank(afterIndex: number) {
  const ref = state.pages[Math.max(0, Math.min(afterIndex, state.pages.length - 1))]
  const size = ref ? state.sources[ref.src].sizes[ref.index] : { w: 595.28, h: 841.89 }
  const rotated = ref && (ref.rot === 90 || ref.rot === 270)
  const bytes = await blankPdf(rotated ? size.h : size.w, rotated ? size.w : size.h)
  const src = await makeSource('Blank page', bytes)
  const page: Page = { key: uid(), src: src.id, index: 0, rot: 0 }
  const pages = [...state.pages]
  pages.splice(afterIndex + 1, 0, page)
  commit({ sources: { ...state.sources, [src.id]: src }, pages, selected: new Set([page.key]) })
}

export function setSelected(sel: Set<string>) { setState({ selected: sel }) }
export function setBusy(busy: string | null) { setState({ busy }) }

/** Replace every page with a new version of the whole document (after compressing). */
export async function replaceAll(bytes: Uint8Array) {
  const src = await makeSource(state.name + '.pdf', bytes)
  commit({
    sources: { ...state.sources, [src.id]: src },
    pages: Array.from({ length: src.count }, (_, i) => ({ key: uid(), src: src.id, index: i, rot: 0 as Rot })),
    selected: new Set()
  })
}

/** Bytes of the current document (or a subset), without the password. */
export async function buildPlain(keys?: Set<string>): Promise<Uint8Array> {
  const pages = keys ? state.pages.filter(p => keys.has(p.key)) : state.pages
  return assemble(pages, state.sources, keys ? undefined : state.name)
}

/** Bytes ready to save: assembled, then locked if a password is set. */
export async function buildFinal(keys?: Set<string>): Promise<Uint8Array> {
  const plain = await buildPlain(keys)
  return state.lock ? mu.lock(plain, state.lock) : plain
}

export function pagesOf(keys: Set<string>) { return state.pages.filter(p => keys.has(p.key)) }

/** Swap some pages for new one-page versions (after marking them up). Keeps their place and key. */
export async function replacePages(next: Map<string, Uint8Array>) {
  const sources = { ...state.sources }
  const repl = new Map<string, Page>()
  for (const [key, bytes] of next) {
    const src = await makeSource(state.pages.find(p => p.key === key)?.src ? sources[state.pages.find(p => p.key === key)!.src].name : 'Page', bytes)
    sources[src.id] = src
    repl.set(key, { key, src: src.id, index: 0, rot: 0 })
  }
  commit({ sources, pages: state.pages.map(p => repl.get(p.key) ?? p) })
}

/** Swap a whole source for a new version with the same pages (after filling its form). */
export async function replaceSource(oldId: string, bytes: Uint8Array) {
  const old = state.sources[oldId]
  const src = await makeSource(old?.name ?? 'Form', bytes)
  commit({ sources: { ...state.sources, [src.id]: src }, pages: state.pages.map(p => p.src === oldId ? { ...p, src: src.id } : p) })
}
