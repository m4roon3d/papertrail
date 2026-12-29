let n = 0
export const uid = (p = 'k') => `${p}${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 6)}`

export function fmtBytes(b: number): string {
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`
  return `${(b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

export function baseName(name: string): string {
  return name.replace(/\.(pdf|jpe?g|png|webp|heic|heif|gif|bmp|tiff?)$/i, '')
}

/** "1-3, 5, 8-" -> groups of 0-based page indexes. Throws Error with a readable message. */
export function parseRanges(text: string, total: number): number[][] {
  const parts = text.split(/[,;]+/).map(s => s.trim()).filter(Boolean)
  if (!parts.length) throw new Error('Type the pages, like 1-3, 5')
  return parts.map(part => {
    const m = part.match(/^(\d+)?\s*(?:(-|–|to)\s*(\d+)?)?$/i)
    if (!m || (!m[1] && !m[3])) throw new Error(`“${part}” isn’t a page range`)
    const a = m[1] ? +m[1] : 1
    const b = m[2] ? (m[3] ? +m[3] : total) : a
    if (a < 1 || b < 1 || a > total || b > total) throw new Error(`This file has ${total} pages, so “${part}” is out of range`)
    const out: number[] = []
    if (a <= b) for (let i = a; i <= b; i++) out.push(i - 1)
    else for (let i = a; i >= b; i--) out.push(i - 1)
    return out
  })
}

export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export function isImageFile(f: { type: string; name: string }) {
  return f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(f.name)
}
export function isPdfFile(f: { type: string; name: string }) {
  return f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
}
