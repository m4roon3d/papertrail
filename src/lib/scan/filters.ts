export type Filter = 'auto' | 'gray' | 'bw' | 'original'

function stretch(d: Uint8ClampedArray, perChannel: boolean) {
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]
  const n = d.length / 4
  const step = Math.max(1, Math.floor(n / 200_000))
  let count = 0
  for (let i = 0; i < n; i += step) { hist[0][d[i * 4]]++; hist[1][d[i * 4 + 1]]++; hist[2][d[i * 4 + 2]]++; count++ }
  const lo = [0, 0, 0], hi = [255, 255, 255]
  for (let c = 0; c < 3; c++) {
    let acc = 0
    for (let v = 0; v < 256; v++) { acc += hist[c][v]; if (acc > count * 0.01) { lo[c] = v; break } }
    acc = 0
    for (let v = 255; v >= 0; v--) { acc += hist[c][v]; if (acc > count * 0.04) { hi[c] = v; break } }
  }
  if (!perChannel) {
    const l = Math.min(...lo), h = Math.max(...hi)
    lo.fill(l); hi.fill(h)
  }
  const lut = [0, 1, 2].map(c => {
    const t = new Uint8ClampedArray(256), span = Math.max(30, hi[c] - lo[c])
    for (let v = 0; v < 256; v++) t[v] = Math.pow(Math.min(1, Math.max(0, (v - lo[c]) / span)), 0.9) * 255
    return t
  })
  for (let i = 0; i < d.length; i += 4) { d[i] = lut[0][d[i]]; d[i + 1] = lut[1][d[i + 1]]; d[i + 2] = lut[2][d[i + 2]] }
}

function toGray(d: Uint8ClampedArray) {
  for (let i = 0; i < d.length; i += 4) {
    const g = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0
    d[i] = d[i + 1] = d[i + 2] = g
  }
}

/** Bradley adaptive threshold: crisp black text on white, even under uneven light. */
function threshold(img: ImageData) {
  const { width: w, height: h, data: d } = img
  const g = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) g[i] = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) | 0
  const integ = new Float64Array((w + 1) * (h + 1))
  for (let y = 1; y <= h; y++) {
    let row = 0
    for (let x = 1; x <= w; x++) { row += g[(y - 1) * w + x - 1]; integ[y * (w + 1) + x] = integ[(y - 1) * (w + 1) + x] + row }
  }
  const r = Math.max(8, Math.round(Math.max(w, h) / 28)), t = 0.13
  for (let y = 0; y < h; y++) {
    const y1 = Math.max(0, y - r), y2 = Math.min(h - 1, y + r)
    for (let x = 0; x < w; x++) {
      const x1 = Math.max(0, x - r), x2 = Math.min(w - 1, x + r)
      const cnt = (x2 - x1 + 1) * (y2 - y1 + 1)
      const sum = integ[(y2 + 1) * (w + 1) + x2 + 1] - integ[y1 * (w + 1) + x2 + 1] - integ[(y2 + 1) * (w + 1) + x1] + integ[y1 * (w + 1) + x1]
      const v = g[y * w + x] * cnt <= sum * (1 - t) ? 0 : 255
      const i = (y * w + x) * 4
      d[i] = d[i + 1] = d[i + 2] = v
    }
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

export function applyFilter(img: ImageData, f: Filter): ImageData {
  if (f === 'original') return img
  if (f === 'auto') { evenLight(img); stretch(img.data, true) }
  else if (f === 'gray') { toGray(img.data); evenLight(img); stretch(img.data, false) }
  else threshold(img)
  return img
}

export const FILTER_LABEL: Record<Filter, string> = { auto: 'Clean colour', gray: 'Grayscale', bw: 'Black & white', original: 'Original' }
