/** Finding personal details in text, for one-tap redaction. Pure functions so they can be tested. */

export type Kind = 'id' | 'card' | 'account' | 'email' | 'phone' | 'words'
export interface Hit { kind: Kind; start: number; end: number; /** characters from here on stay visible (the last four) */ keep: number }

export const KIND_LABEL: Record<Kind, string> = {
  id: 'ID numbers',
  card: 'Card numbers',
  account: 'Bank account numbers',
  email: 'Email addresses',
  phone: 'Phone numbers',
  words: 'Your own words'
}

function luhn(digits: string) {
  let s = 0
  for (let i = 0; i < digits.length; i++) {
    let d = +digits[digits.length - 1 - i]
    if (i % 2) { d *= 2; if (d > 9) d -= 9 }
    s += d
  }
  return s % 10 === 0
}

/** Index where the last `n` letters or digits begin, so masking keeps them readable. */
function keepLast(text: string, start: number, end: number, n = 4) {
  let k = end, seen = 0
  while (k > start && seen < n) { k--; if (/[A-Za-z0-9]/.test(text[k])) seen++ }
  return k
}

const ID_PATTERNS: RegExp[] = [
  /(?<![\d])\d{4}[ -]?\d{4}[ -]?\d{4}(?![\d])/g, // Aadhaar (12 digits) and 16-digit VIDs are caught by card/aadhaar patterns
  /(?<![A-Za-z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Za-z0-9])/g, // PAN
  /(?<![A-Za-z0-9])[A-Z]\d{7}(?![A-Za-z0-9])/g, // Indian passport
  /(?<![A-Za-z0-9])[A-Z]{2}[ -]?\d{2}[ -]?(?:19|20)\d{2}[ -]?\d{7}(?![A-Za-z0-9])/g, // driving licence (DL-0420110012345 style)
  /(?<![A-Za-z0-9])[A-Z]{3}\d{7}(?![A-Za-z0-9])/g, // voter ID (EPIC)
  /(?<![\d])\d{3}-\d{2}-\d{4}(?![\d])/g // US social security
]

export function findHits(text: string, kinds: Set<Kind>, words: string[] = []): Hit[] {
  const hits: Hit[] = []
  const add = (kind: Kind, start: number, end: number, mask: boolean) => {
    if (hits.some(h => start < h.end && end > h.start)) return
    hits.push({ kind, start, end, keep: mask ? keepLast(text, start, end) : end })
  }
  if (kinds.has('email')) for (const m of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) add('email', m.index!, m.index! + m[0].length, false)
  if (kinds.has('card')) for (const m of text.matchAll(/(?<![\d])(?:\d[ -]?){12,18}\d(?![\d])/g)) {
    const d = m[0].replace(/\D/g, '')
    if (d.length >= 13 && d.length <= 19 && luhn(d)) add('card', m.index!, m.index! + m[0].length, true)
  }
  if (kinds.has('id')) for (const re of ID_PATTERNS) for (const m of text.matchAll(re)) add('id', m.index!, m.index! + m[0].length, true)
  if (kinds.has('phone')) for (const m of text.matchAll(/(?<![\d+])(?:\+?\d{1,3}[ -]?)?(?:\(?\d{2,5}\)?[ -]?)?\d{3,5}[ -]?\d{4,5}(?![\d])/g)) {
    const d = m[0].replace(/\D/g, '')
    if (d.length >= 10 && d.length <= 13) add('phone', m.index!, m.index! + m[0].length, true)
  }
  if (kinds.has('account')) for (const m of text.matchAll(/(?<![\d])\d{9,18}(?![\d])/g)) add('account', m.index!, m.index! + m[0].length, true)
  if (kinds.has('words')) for (const w of words.map(w => w.trim()).filter(w => w.length >= 2)) {
    const re = new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
    for (const m of text.matchAll(re)) add('words', m.index!, m.index! + m[0].length, false)
  }
  return hits.sort((a, b) => a.start - b.start)
}

/** Show a found number with only its last four characters, for the preview list. */
export function masked(s: string, keepFrom: number) {
  return s.slice(0, keepFrom).replace(/[A-Za-z0-9]/g, '•') + s.slice(keepFrom)
}
