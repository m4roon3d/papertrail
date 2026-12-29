import { get, set } from 'idb-keyval'
import { mu } from './mu'
import { compressLevel, compressToTarget, type Level } from './compress'
import { addPageNumbers, addWatermark } from './marks'
import { ocrPdf } from './ocr'
import { toDocx, toText } from './convert'
import { uid } from './util'

export type Step =
  | { t: 'ocr'; langs: string[] }
  | { t: 'compress'; mode: 'level'; level: Level; gray: boolean }
  | { t: 'compress'; mode: 'target'; kb: number; gray: boolean }
  | { t: 'numbers' }
  | { t: 'watermark'; text: string }
  | { t: 'redact'; kinds: string[] }
  | { t: 'strip' }
  | { t: 'password' }
  | { t: 'output'; as: 'docx' | 'txt' }

export interface Recipe { id: string; name: string; steps: Step[]; builtIn?: boolean }

export const STEP_NAMES: Record<Step['t'], string> = {
  ocr: 'Make text searchable', compress: 'Compress', numbers: 'Add page numbers', watermark: 'Add a watermark',
  redact: 'Redact ID numbers', strip: 'Remove hidden details', password: 'Add a password', output: 'Turn into'
}

export function describe(s: Step): string {
  switch (s.t) {
    case 'ocr': return s.langs.length > 1 ? `Make text searchable (${s.langs.length} languages)` : 'Make text searchable'
    case 'compress': return s.mode === 'target' ? `Compress under ${s.kb >= 1024 ? s.kb / 1024 + ' MB' : s.kb + ' KB'}` : `Compress, ${s.level}`
    case 'watermark': return `Watermark “${s.text}”`
    case 'output': return s.as === 'docx' ? 'Turn into a Word file' : 'Turn into plain text'
    default: return STEP_NAMES[s.t]
  }
}

/** Steps as one sentence: “Remove hidden details, then compress under 200 KB”. */
export function summary(steps: Step[]) {
  return steps.map((s, i) => { const d = describe(s); return i ? d[0].toLowerCase() + d.slice(1) : d }).join(', then ')
}

export const BUILT_IN: Recipe[] = [
  { id: 'portal', name: 'Ready for a portal', builtIn: true, steps: [{ t: 'strip' }, { t: 'compress', mode: 'target', kb: 200, gray: false }] },
  { id: 'scan', name: 'Searchable scan under 1 MB', builtIn: true, steps: [{ t: 'ocr', langs: ['eng'] }, { t: 'compress', mode: 'target', kb: 1024, gray: false }] },
  { id: 'share', name: 'Safe to share', builtIn: true, steps: [{ t: 'redact', kinds: ['id', 'card'] }, { t: 'strip' }] },
  { id: 'word', name: 'Scan to Word', builtIn: true, steps: [{ t: 'ocr', langs: ['eng'] }, { t: 'output', as: 'docx' }] }
]

const KEY = 'papertrail.recipes'
export async function listRecipes(): Promise<Recipe[]> {
  const own = (await get<Recipe[]>(KEY).catch(() => undefined)) ?? []
  const hidden = new Set((await get<string[]>(KEY + '.hidden').catch(() => undefined)) ?? [])
  return [...own, ...BUILT_IN.filter(r => !hidden.has(r.id))]
}
export async function saveRecipe(r: Recipe) {
  const own = (await get<Recipe[]>(KEY).catch(() => undefined)) ?? []
  const next = r.builtIn ? { ...r, id: uid('r'), builtIn: false } : r
  const i = own.findIndex(x => x.id === next.id)
  if (i >= 0) own[i] = next; else own.unshift(next)
  await set(KEY, own)
  if (r.builtIn) await hideBuiltIn(r.id)
  return next
}
export async function deleteRecipe(r: Recipe) {
  if (r.builtIn) return hideBuiltIn(r.id)
  const own = (await get<Recipe[]>(KEY).catch(() => undefined)) ?? []
  await set(KEY, own.filter(x => x.id !== r.id))
}
async function hideBuiltIn(id: string) {
  const h = (await get<string[]>(KEY + '.hidden').catch(() => undefined)) ?? []
  await set(KEY + '.hidden', [...new Set([...h, id])])
}
export async function restoreBuiltIns() { await set(KEY + '.hidden', []) }

export interface RunOutput { bytes: Uint8Array; ext: 'pdf' | 'docx' | 'txt'; mime: string; notes: string[] }

/** Run a recipe's steps, in order, on one PDF. */
export async function runRecipe(bytes: Uint8Array, steps: Step[], o: { password?: string; progress?: (msg: string) => void; cancelled?: () => boolean } = {}): Promise<RunOutput> {
  let b = bytes
  const notes: string[] = []
  const lockAtEnd = steps.some(s => s.t === 'password')
  for (const s of steps) {
    if (o.cancelled?.()) throw new Error('Stopped')
    o.progress?.(describe(s) + '…')
    switch (s.t) {
      case 'ocr': {
        const r = await ocrPdf(b, s.langs, {}, (_d, _t, m) => m && o.progress?.(m), o.cancelled)
        b = r.bytes
        if (!r.read) notes.push('already had text')
        break
      }
      case 'compress': {
        const r = s.mode === 'target' ? await compressToTarget(b, s.kb * 1024, s.gray, false, true, () => {}) : await compressLevel(b, s.level, s.gray, false)
        if (s.mode === 'target' && !r.reached) notes.push(`couldn’t get under ${s.kb} KB`)
        if (r.flattened) notes.push('pages turned into pictures to fit the size')
        b = r.bytes
        break
      }
      case 'numbers': b = await addPageNumbers(b, { pos: 'bc', format: 'page-n-of', start: 1, from: 1, size: 11 }); break
      case 'watermark': b = await addWatermark(b, { text: s.text, size: 60, opacity: 0.3, angle: 45, tiled: false, color: [0.45, 0.45, 0.45] }); break
      case 'redact': {
        const r = await mu.redactSensitive(b, { kinds: s.kinds, words: [], mask: true })
        b = r.bytes
        notes.push(r.count ? `${r.count} redacted` : 'nothing to redact')
        break
      }
      case 'strip': b = await mu.strip(b); break
      case 'password': break // done last, so other steps can still read the file
      case 'output': {
        if (s.as === 'txt') { const t = await toText(b); return { bytes: new TextEncoder().encode(t.text), ext: 'txt', mime: 'text/plain', notes: t.empty ? [...notes, 'no text found'] : notes } }
        const d = await toDocx(b, 'Document')
        return { bytes: d.bytes, ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', notes: d.empty ? [...notes, 'no text found'] : notes }
      }
    }
  }
  if (lockAtEnd && o.password) b = await mu.lock(b, { user: o.password })
  return { bytes: b, ext: 'pdf', mime: 'application/pdf', notes }
}
