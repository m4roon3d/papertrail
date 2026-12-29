import { diffArrays } from 'diff'

export type R = [number, number, number, number]
export interface WordPage { W: number; H: number; words: { t: string; r: R }[] }
export interface Change { kind: 'added' | 'removed' | 'changed'; before: string; after: string; pageA: number; pageB: number }
export interface Marks { a: { page: number; r: R }[]; b: { page: number; r: R }[] }

const norm = (t: string) => t.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-')

/** Compare the words of two documents in reading order. Moves between pages don't count as changes. */
export function compareWords(A: WordPage[], B: WordPage[]): { changes: Change[]; marks: Marks; same: boolean } {
  const fa = A.flatMap((p, pi) => p.words.map(w => ({ ...w, page: pi })))
  const fb = B.flatMap((p, pi) => p.words.map(w => ({ ...w, page: pi })))
  const parts = diffArrays(fa.map(w => norm(w.t)), fb.map(w => norm(w.t)))
  const changes: Change[] = []
  const marks: Marks = { a: [], b: [] }
  let ia = 0, ib = 0
  for (let k = 0; k < parts.length; k++) {
    const p = parts[k]
    const n = p.count ?? p.value.length
    if (!p.added && !p.removed) { ia += n; ib += n; continue }
    if (p.removed) {
      const next = parts[k + 1]
      const removed = fa.slice(ia, ia + n)
      removed.forEach(w => marks.a.push({ page: w.page, r: w.r }))
      if (next?.added) {
        const m = next.count ?? next.value.length
        const added = fb.slice(ib, ib + m)
        added.forEach(w => marks.b.push({ page: w.page, r: w.r }))
        changes.push({ kind: 'changed', before: removed.map(w => w.t).join(' '), after: added.map(w => w.t).join(' '), pageA: removed[0].page, pageB: added[0].page })
        ia += n; ib += m; k++
      } else {
        changes.push({ kind: 'removed', before: removed.map(w => w.t).join(' '), after: '', pageA: removed[0].page, pageB: fb[Math.min(ib, fb.length - 1)]?.page ?? 0 })
        ia += n
      }
    } else {
      const added = fb.slice(ib, ib + n)
      added.forEach(w => marks.b.push({ page: w.page, r: w.r }))
      changes.push({ kind: 'added', before: '', after: added.map(w => w.t).join(' '), pageA: fa[Math.min(ia, fa.length - 1)]?.page ?? 0, pageB: added[0].page })
      ib += n
    }
  }
  return { changes, marks, same: !changes.length && A.length === B.length }
}
