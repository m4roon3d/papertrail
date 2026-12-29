import type { Lock } from './types'

export interface StructSpan { text: string; bold: boolean; italic: boolean; size: number }
export interface StructPage {
  W: number; H: number
  blocks: ({ type: 'text'; bbox: number[]; lines: { bbox: number[]; spans: StructSpan[] }[] } | { type: 'image'; bbox: number[]; data: Uint8Array; kind: 'png' | 'jpg' })[]
}

let worker: Worker | null = null
let ready: Promise<void> | null = null
let seq = 0
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>()

/** Start the engine. Messages sent before it has loaded would be lost, so wait for its "ready". */
function w(): Promise<Worker> {
  if (!worker || !ready) {
    const wk = new Worker(new URL('./mu.worker.ts', import.meta.url), { type: 'module' })
    worker = wk
    let markReady: () => void
    ready = new Promise<void>(r => (markReady = r))
    wk.onmessage = e => {
      if (e.data?.ready) { markReady(); return }
      const p = pending.get(e.data.id)
      if (!p) return
      pending.delete(e.data.id)
      e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data.result)
    }
    wk.onerror = e => {
      for (const p of pending.values()) p.reject(new Error(e.message || 'The PDF engine stopped'))
      pending.clear()
      worker = null
      ready = null
    }
  }
  const wk = worker
  return ready.then(() => wk)
}

function call<T>(op: string, args: any): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    w().then(wk => wk.postMessage({ id, op, args }), reject)
  })
}

export const mu = {
  unlock: (bytes: Uint8Array, password: string) => call<{ ok: boolean; bytes?: Uint8Array }>('unlock', { bytes: bytes.slice(), password }),
  lock: (bytes: Uint8Array, lock: Lock) => call<Uint8Array>('lock', { bytes, lock }),
  compress: (bytes: Uint8Array, o: { maxPx: number; quality: number; gray: boolean; strip: boolean }) =>
    call<Uint8Array>('compress', { bytes: bytes.slice(), ...o }),
  flatten: (bytes: Uint8Array, o: { dpi: number; quality: number; gray: boolean }) => call<Uint8Array>('flatten', { bytes: bytes.slice(), ...o }),
  strip: (bytes: Uint8Array) => call<Uint8Array>('strip', { bytes: bytes.slice() }),
  warp: (rgba: Uint8ClampedArray, w: number, h: number, points: [number, number][], ow: number, oh: number) =>
    call<{ rgba: Uint8ClampedArray; w: number; h: number }>('warp', { rgba, w, h, points, ow, oh }),
  redact: (bytes: Uint8Array, pages: { index: number; rects: [number, number, number, number][] }[]) => call<Uint8Array>('redact', { bytes: bytes.slice(), pages }),
  findSensitive: (bytes: Uint8Array, o: { kinds: string[]; words: string[]; mask: boolean }) =>
    call<{ hits: { page: number; kind: string; preview: string }[]; textless: number; pages: number }>('findSensitive', { bytes: bytes.slice(), ...o }),
  redactSensitive: (bytes: Uint8Array, o: { kinds: string[]; words: string[]; mask: boolean }) =>
    call<{ bytes: Uint8Array; count: number }>('redactSensitive', { bytes: bytes.slice(), ...o }),
  renderPage: (bytes: Uint8Array, index: number, dpi: number, force: boolean) =>
    call<{ skip?: boolean; png?: Uint8Array; W: number; H: number; scale?: number }>('renderPage', { bytes, index, dpi, force }),
  structure: (bytes: Uint8Array) => call<StructPage[]>('structure', { bytes: bytes.slice() }),
  words: (bytes: Uint8Array) => call<{ W: number; H: number; words: { t: string; r: [number, number, number, number] }[] }[]>('words', { bytes: bytes.slice() }),
  text: (bytes: Uint8Array) => call<string[]>('text', { bytes: bytes.slice() }),
  /** warm the engine up so the first real job is quick */
  warm: () => call<Uint8Array>('strip', { bytes: new Uint8Array(0) }).catch(() => {})
}
