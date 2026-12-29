import { mu } from './mu'

export type Level = 'light' | 'balanced' | 'strong'
export const LEVELS: Record<Level, { maxPx: number; quality: number; label: string; hint: string }> = {
  light: { maxPx: 2400, quality: 0.8, label: 'Light', hint: 'Looks the same, a bit smaller' },
  balanced: { maxPx: 1700, quality: 0.68, label: 'Balanced', hint: 'Good for email and portals' },
  strong: { maxPx: 1150, quality: 0.5, label: 'Strong', hint: 'Smallest, still readable' }
}

const LADDER = [
  [2400, 0.8], [2000, 0.72], [1700, 0.66], [1450, 0.6], [1250, 0.54], [1050, 0.48], [900, 0.42], [760, 0.38], [640, 0.34]
] as const
const FLAT = [[150, 0.6], [120, 0.5], [100, 0.45], [85, 0.4], [72, 0.35], [60, 0.3]] as const

export interface CompressResult {
  bytes: Uint8Array
  reached: boolean
  flattened: boolean
}

export async function compressLevel(bytes: Uint8Array, level: Level, gray: boolean, strip: boolean): Promise<CompressResult> {
  const l = LEVELS[level]
  const out = await mu.compress(bytes, { maxPx: l.maxPx, quality: l.quality, gray, strip })
  return { bytes: out, reached: true, flattened: false }
}

/**
 * Find the gentlest setting that brings the file under `target` bytes.
 * Images are recompressed first; only if that isn't enough are pages turned into pictures
 * (when `allowFlatten`), which loses selectable text.
 */
export async function compressToTarget(
  bytes: Uint8Array, target: number, gray: boolean, strip: boolean, allowFlatten: boolean,
  progress: (step: number, total: number, size?: number) => void
): Promise<CompressResult> {
  if (bytes.length <= target && !gray && !strip) return { bytes, reached: true, flattened: false }
  const total = LADDER.length + (allowFlatten ? FLAT.length : 0)
  let best = bytes
  let bestFlat = false
  // binary search the ladder: sizes shrink as we go down
  let lo = 0, hi = LADDER.length - 1, found: Uint8Array | null = null, step = 0
  const cache = new Map<number, Uint8Array>()
  const at = async (i: number) => {
    if (!cache.has(i)) {
      progress(++step, total)
      cache.set(i, await mu.compress(bytes, { maxPx: LADDER[i][0], quality: LADDER[i][1], gray, strip }))
      progress(step, total, cache.get(i)!.length)
    }
    return cache.get(i)!
  }
  const last = await at(hi)
  if (last.length < best.length) best = last
  if (last.length <= target) {
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      const r = await at(mid)
      if (r.length <= target) { hi = mid; found = r } else lo = mid + 1
    }
    found = await at(lo)
    return { bytes: found, reached: true, flattened: false }
  }
  if (allowFlatten) {
    for (const [dpi, q] of FLAT) {
      progress(++step, total)
      const r = await mu.flatten(bytes, { dpi, quality: q, gray })
      progress(step, total, r.length)
      if (r.length < best.length) { best = r; bestFlat = true }
      if (r.length <= target) return { bytes: r, reached: true, flattened: true }
    }
    return { bytes: best, reached: false, flattened: bestFlat }
  }
  return { bytes: best, reached: false, flattened: false }
}
