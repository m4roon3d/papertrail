export type Filter = 'auto' | 'gray' | 'bw' | 'original'

function toGray(d: Uint8ClampedArray) {
  for (let i = 0; i < d.length; i += 4) {
    const g = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0
    d[i] = d[i + 1] = d[i + 2] = g
  }
}

/** Even out uneven lighting: divide by a blurred estimate of the paper's brightness. */
function evenLight(img: ImageData) {
  if (typeof document === 'undefined') return
  const { width: w, height: h, data: d } = img
  const full = document.createElement('canvas')
  full.width = w; full.height = h
  full.getContext('2d')!.putImageData(img, 0, 0)
  const sw = Math.max(8, Math.round(w / 28)), sh = Math.max(8, Math.round(h / 28))
  const small = document.createElement('canvas')
  small.width = sw; small.height = sh
  const sc = small.getContext('2d')!
  sc.imageSmoothingQuality = 'high'
  sc.drawImage(full, 0, 0, sw, sh)
  // push the estimate towards the paper colour, not the ink: keep the brightest of each pixel and its neighbours
  const sd = sc.getImageData(0, 0, sw, sh)
  const src = new Uint8ClampedArray(sd.data)
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const i = (y * sw + x) * 4
    for (let k = 0; k < 3; k++) {
      let m = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = Math.min(sw - 1, Math.max(0, x + dx)), yy = Math.min(sh - 1, Math.max(0, y + dy))
        m = Math.max(m, src[(yy * sw + xx) * 4 + k])
      }
      sd.data[i + k] = m
    }
  }
  sc.putImageData(sd, 0, 0)
  const bg = document.createElement('canvas')
  bg.width = w; bg.height = h
  const bc = bg.getContext('2d')!
  bc.filter = `blur(${Math.max(4, Math.round(w / 90))}px)`
  bc.imageSmoothingQuality = 'high'
  bc.drawImage(small, 0, 0, w, h)
  const b = bc.getImageData(0, 0, w, h).data
  for (let i = 0; i < d.length; i += 4) {
    for (let k = 0; k < 3; k++) d[i + k] = Math.min(255, (d[i + k] * 245) / Math.max(40, b[i + k]))
  }
  full.width = full.height = small.width = small.height = bg.width = bg.height = 0
}

/** Blur a copy of the picture (the browser does this fast); used for sharpening. */
function blurred(img: ImageData, px: number): Uint8ClampedArray | null {
  if (typeof document === 'undefined') return null
  const a = document.createElement('canvas'); a.width = img.width; a.height = img.height
  a.getContext('2d')!.putImageData(img, 0, 0)
  const b = document.createElement('canvas'); b.width = img.width; b.height = img.height
  const bc = b.getContext('2d', { willReadFrequently: true })!
  bc.filter = `blur(${px}px)`
  bc.drawImage(a, 0, 0)
  const out = bc.getImageData(0, 0, img.width, img.height).data
  a.width = a.height = b.width = b.height = 0
  return out
}

/** Unsharp mask: phone photos of paper are a little soft; this brings the letters' edges back. */
function sharpen(img: ImageData, amount: number) {
  const r = Math.max(1, Math.round(Math.max(img.width, img.height) / 1500))
  const b = blurred(img, r)
  if (!b) return
  const d = img.data
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) d[i + k] = d[i + k] + amount * (d[i + k] - b[i + k])
}

function lumaHist(d: Uint8ClampedArray) {
  const h = new Uint32Array(256)
  const n = d.length / 4, step = Math.max(1, Math.floor(n / 300_000))
  let count = 0
  for (let i = 0; i < n; i += step) { h[(d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8]++; count++ }
  const pct = (p: number) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += h[v]; if (acc >= count * p) return v } return 255 }
  return { h, count, pct }
}

/** Paper to pure white and ink to deep black, with the greys between kept smooth so letters don't turn bold. */
function levels(img: ImageData, sat: number) {
  const d = img.data
  const { pct } = lumaHist(d)
  // after evening out the light the paper sits near 245; anything near it becomes white, which also wipes out sensor noise
  const white = Math.max(150, Math.min(228, pct(0.55) - 12))
  const black = Math.min(white - 60, Math.max(0, pct(0.01) + 10))
  const span = white - black
  const lut = new Uint8ClampedArray(256)
  for (let v = 0; v < 256; v++) { const t = Math.min(1, Math.max(0, (v - black) / span)); lut[v] = 255 * Math.pow(t, 0.85) }
  for (let i = 0; i < d.length; i += 4) {
    let r = lut[d[i]], g = lut[d[i + 1]], b = lut[d[i + 2]]
    if (sat !== 1) { const l = (r * 77 + g * 150 + b * 29) >> 8; r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat }
    d[i] = r; d[i + 1] = g; d[i + 2] = b
  }
}

/** Black and white: after levels the paper is white and the ink near black, so cut halfway. */
function inkOnly(img: ImageData) {
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const l = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8
    d[i] = d[i + 1] = d[i + 2] = l < 150 ? 0 : 255
  }
}

export function applyFilter(img: ImageData, f: Filter): ImageData {
  if (f === 'original') return img
  evenLight(img)
  if (f === 'gray' || f === 'bw') toGray(img.data)
  sharpen(img, f === 'bw' ? 0.6 : 0.85)
  levels(img, f === 'auto' ? 1.15 : 1)
  if (f === 'bw') inkOnly(img)
  return img
}

export const FILTER_LABEL: Record<Filter, string> = { auto: 'Clean colour', gray: 'Grayscale', bw: 'Black & white', original: 'Original' }
