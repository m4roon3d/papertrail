/**
 * Summary, questions and file names, worked out on the device with no AI service and no cost.
 * Where the browser has its own on-device AI (Chrome's built-in Gemini Nano), that can be used instead, still free and offline.
 */

const STOP = new Set(('a an and are as at be been but by for from had has have he her his i if in into is it its of on or our she so that the their them they this to was we were what when which who will with you your not no yes do does did can could would should may might must shall than then there these those about above after again all also any because before being below between both each few more most other over same some such only own very just too up down out off under until while how why where here once further during against am me my myself ours ourselves yours yourself yourselves him himself hers herself itself theirs themselves whom whose per via etc').split(' '))
const words = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(w => w.length > 1 && !STOP.has(w))

export interface Sentence { text: string; page: number }

export function sentences(pages: string[]): Sentence[] {
  const out: Sentence[] = []
  pages.forEach((t, page) => {
    const flat = t.replace(/-\n(?=\p{Ll})/gu, '').replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim()
    for (const s of flat.split(/(?<=[.!?।])\s+(?=[\p{Lu}\p{N}"'(\u0900-\u0DFF])/u)) {
      const x = s.trim()
      if (x.length > 25 && words(x).length >= 4) out.push({ text: x.length > 400 ? x.slice(0, 400) + '…' : x, page })
    }
  })
  return out
}

/** The few sentences that best cover what the document is about, in their original order. */
export function summarize(pages: string[], n = 5): Sentence[] {
  const ss = sentences(pages)
  if (ss.length <= n) return ss
  const tf = new Map<string, number>()
  for (const s of ss) for (const w of new Set(words(s.text))) tf.set(w, (tf.get(w) || 0) + 1)
  const scored = ss.map((s, i) => {
    const ws = words(s.text)
    const score = ws.reduce((a, w) => a + Math.log(1 + (tf.get(w) || 0)), 0) / Math.sqrt(ws.length + 4)
    return { s, i, score: score * (i < 3 ? 1.25 : 1) }
  })
  const picked: typeof scored = []
  for (const c of scored.sort((a, b) => b.score - a.score)) {
    // skip sentences that say nearly the same as one already picked
    const cw = new Set(words(c.s.text))
    if (picked.some(p => { const pw = words(p.s.text); return pw.filter(w => cw.has(w)).length / Math.max(1, Math.min(pw.length, cw.size)) > 0.6 })) continue
    picked.push(c)
    if (picked.length >= n) break
  }
  return picked.sort((a, b) => a.i - b.i).map(p => p.s)
}

export interface Passage { text: string; page: number; score: number }

/** Find the passages that answer a question best (BM25 over short chunks). */
export function search(pages: string[], q: string, k = 3): Passage[] {
  const ss = sentences(pages)
  const chunks: Passage[] = []
  for (let i = 0; i < ss.length; i += 2) chunks.push({ text: ss.slice(i, i + 3).map(s => s.text).join(' '), page: ss[i].page, score: 0 })
  const qw = [...new Set(words(q))]
  if (!qw.length || !chunks.length) return []
  const docs = chunks.map(c => words(c.text))
  const avg = docs.reduce((a, d) => a + d.length, 0) / docs.length
  const df = new Map(qw.map(w => [w, docs.filter(d => d.some(x => x === w || (w.length > 4 && x.startsWith(w.slice(0, -1))))).length]))
  chunks.forEach((c, i) => {
    const d = docs[i]
    c.score = qw.reduce((s, w) => {
      const f = d.filter(x => x === w || (w.length > 4 && x.startsWith(w.slice(0, -1)))).length
      if (!f) return s
      const idf = Math.log(1 + (chunks.length - df.get(w)! + 0.5) / (df.get(w)! + 0.5))
      return s + idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.length / avg))
    }, 0)
  })
  return chunks.filter(c => c.score > 0).sort((a, b) => b.score - a.score).slice(0, k)
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
/** A tidy file name from the document's own title and date. */
export function suggestName(pages: string[]): string {
  const first = (pages[0] || '').split('\n').map(l => l.trim()).filter(l => l.length > 3 && /\p{L}{3}/u.test(l))
  let title = first.find(l => l.length < 70 && !/^(page|date|to|from|ref)\b/i.test(l)) || first[0] || 'Document'
  title = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  if (title === title.toUpperCase()) title = title.toLowerCase().replace(/(^|\s)\p{L}/gu, m => m.toUpperCase())
  const all = pages.slice(0, 2).join(' ')
  let date = ''
  const iso = all.match(/\b(20\d\d)[-/.](\d{1,2})[-/.](\d{1,2})\b/)
  const dmy = all.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d\d)\b/)
  const named = all.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(20\d\d)\b/i)
  if (iso) date = `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`
  else if (dmy) date = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`
  else if (named) date = `${named[3]}-${String(MONTHS.indexOf(named[2].toLowerCase()) + 1).padStart(2, '0')}-${named[1].padStart(2, '0')}`
  return date && !title.includes(date) ? `${title} ${date}` : title
}

/* ---------- the browser's own on-device AI, where there is one ---------- */
type Avail = 'available' | 'downloadable' | 'downloading' | 'unavailable'
export async function onDeviceAI(): Promise<Avail> {
  const g = globalThis as any
  try {
    if (!g.LanguageModel?.availability) return 'unavailable'
    return await g.LanguageModel.availability({ expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] })
  } catch { return 'unavailable' }
}

export async function aiSummary(text: string, progress?: (p: number) => void): Promise<string> {
  const g = globalThis as any
  const s = await g.LanguageModel.create({ monitor(m: any) { m.addEventListener('downloadprogress', (e: any) => progress?.(e.loaded)) } })
  try {
    return await s.prompt(`Summarise this document in 5 short bullet points, in plain English. Only use what the document says.\n\n${text.slice(0, 12000)}`)
  } finally { s.destroy?.() }
}

export async function aiAnswer(question: string, passages: Passage[]): Promise<string> {
  const g = globalThis as any
  const s = await g.LanguageModel.create()
  try {
    const ctx = passages.map(p => `[page ${p.page + 1}] ${p.text}`).join('\n\n')
    return await s.prompt(`Answer the question using only these passages from a document. Say which page. If they don't answer it, say you couldn't find it.\n\n${ctx}\n\nQuestion: ${question}`)
  } finally { s.destroy?.() }
}
