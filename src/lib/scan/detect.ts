export type Pt = [number, number]
export type Quad = [Pt, Pt, Pt, Pt] // TL, TR, BR, BL

let cvp: Promise<{ cv: any }> | null = null
/** OpenCV's module object is "thenable", so it is wrapped in a box to stop promises from unwrapping it. */
export function loadCv(): Promise<{ cv: any }> {
  if (!cvp) {
    cvp = import('./cvbox').then(m => new Promise<{ cv: any }>((resolve, reject) => {
      const mod: any = m.box.cv
      const done = (cv: any) => resolve({ cv })
      if (mod.Mat && typeof mod.Mat === 'function') { try { new mod.Mat().delete(); done(mod); return } catch { /* not ready */ } }
      if (mod instanceof Promise) { mod.then((x: any) => done(x), reject); return }
      const prev = mod.onRuntimeInitialized
      mod.onRuntimeInitialized = () => { prev?.(); done(mod) }
      setTimeout(() => { if (mod.Mat) done(mod) }, 4000)
    }))
    cvp.catch(() => { cvp = null })
  }
  return cvp
}

export function fullQuad(w: number, h: number): Quad {
  return [[0, 0], [w, 0], [w, h], [0, h]]
}

export function orderQuad(pts: Pt[]): Quad {
  const s = pts.map(p => p[0] + p[1]), d = pts.map(p => p[1] - p[0])
  const tl = pts[s.indexOf(Math.min(...s))], br = pts[s.indexOf(Math.max(...s))]
  const tr = pts[d.indexOf(Math.min(...d))], bl = pts[d.indexOf(Math.max(...d))]
  return [tl, tr, br, bl]
}

export function quadSize(q: Quad): { w: number; h: number } {
  const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
  return { w: Math.max(dist(q[0], q[1]), dist(q[3], q[2])), h: Math.max(dist(q[0], q[3]), dist(q[1], q[2])) }
}

interface Cand { q: Quad; score: number }

const angleOk = (q: Quad) => q.every((p, i) => {
  const a = q[(i + 3) % 4], b = q[(i + 1) % 4]
  const v1 = [a[0] - p[0], a[1] - p[1]], v2 = [b[0] - p[0], b[1] - p[1]]
  const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2) || 1)
  return Math.abs(cos) < 0.62 // corners between about 52 and 128 degrees
})
const polyArea = (q: Pt[]) => Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % q.length]; return s + p[0] * n[1] - n[0] * p[1] }, 0)) / 2
const convex = (q: Quad) => {
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4]
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
    if (Math.abs(z) < 1e-6) continue
    if (!sign) sign = Math.sign(z); else if (Math.sign(z) !== sign) return false
  }
  return true
}

/** Turn a contour into a four-cornered outline, if it has one. */
function toQuad(cv: any, contour: any): Quad | null {
  const hull = new cv.Mat()
  const approx = new cv.Mat()
  try {
    cv.convexHull(contour, hull)
    const peri = cv.arcLength(hull, true)
    for (const eps of [0.015, 0.025, 0.035, 0.05, 0.07, 0.09]) {
      cv.approxPolyDP(hull, approx, eps * peri, true)
      if (approx.rows === 4) {
        const pts: Pt[] = []
        for (let k = 0; k < 4; k++) pts.push([approx.data32S[k * 2], approx.data32S[k * 2 + 1]])
        return orderQuad(pts)
      }
      if (approx.rows < 4) break
    }
    // a page whose corners are rounded or partly hidden: use its tightest rectangle if it fills it
    const r = cv.minAreaRect(hull)
    const box = cv.RotatedRect.points(r) as { x: number; y: number }[]
    const q = orderQuad(box.map(p => [p.x, p.y] as Pt))
    return cv.contourArea(hull) / Math.max(1, polyArea(q)) > 0.9 ? q : null
  } finally { hull.delete(); approx.delete() }
}

/**
 * Find the outline of a document in an image. Works on a downscaled copy.
 * Several views of the picture are tried (edges, and how white and unsaturated each part is),
 * and every four-cornered shape is scored by how well real edges run along its sides,
 * how much brighter it is than its surroundings, and its size.
 * Returns corners in the source's pixel space, or null when nothing page-like is found.
 */
export function detectQuad(cv: any, src: HTMLCanvasElement | ImageData, minArea = 0.05): Quad | null {
  const W = src.width, H = src.height
  // always work at one size, so the filters below fit a page whatever the input size
  const s = 560 / Math.max(W, H)
  const keep: any[] = []
  const mk = <T,>(m: T) => { keep.push(m); return m }
  try {
    const mat = mk(src instanceof ImageData ? cv.matFromImageData(src) : cv.imread(src))
    const small = mk(new cv.Mat())
    cv.resize(mat, small, new cv.Size(Math.round(W * s), Math.round(H * s)), 0, 0, cv.INTER_AREA)
    const w = small.cols, h = small.rows, n = w * h, px = small.data as Uint8Array
    // grey, and "whiteness": paper is bright in every channel
    const grayA = new Uint8Array(n), whiteA = new Uint8Array(n)
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const r = px[j], g = px[j + 1], b = px[j + 2]
      grayA[i] = (r * 77 + g * 150 + b * 29) >> 8
      whiteA[i] = Math.min(r, g, b)
    }
    const gray = mk(cv.matFromArray(h, w, cv.CV_8UC1, grayA))
    const white = mk(cv.matFromArray(h, w, cv.CV_8UC1, whiteA))
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0)
    // close away dark text so a page reads as one bright sheet; its outline stays put
    const kText = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(11, 11)); keep.push(kText)
    cv.morphologyEx(white, white, cv.MORPH_CLOSE, kText)
    cv.GaussianBlur(white, white, new cv.Size(5, 5), 0)
    // edges with thresholds that follow the picture's own brightness
    const sorted = Uint8Array.from(gray.data as Uint8Array).sort()
    const med = sorted[sorted.length >> 1]
    const edges = mk(new cv.Mat())
    cv.Canny(gray, edges, Math.max(10, 0.4 * med), Math.max(30, Math.min(255, 1.0 * med)))
    const edgesW = mk(new cv.Mat())
    cv.Canny(white, edgesW, 15, 45)
    cv.bitwise_or(edges, edgesW, edges)
    const support = mk(new cv.Mat())
    cv.dilate(edges, support, cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)))
    const sup = support.data as Uint8Array

    // views to look for page shapes in
    const views: any[] = []
    const closed = mk(new cv.Mat())
    cv.morphologyEx(edges, closed, cv.MORPH_CLOSE, cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)))
    views.push(closed)
    const bin = mk(new cv.Mat())
    cv.threshold(white, bin, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU)
    const k9 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9)); keep.push(k9)
    cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, k9)
    cv.morphologyEx(bin, bin, cv.MORPH_OPEN, k9)
    views.push(bin)
    // brighter-than-surroundings, for white pages on white tables
    const local = mk(new cv.Mat())
    cv.adaptiveThreshold(white, local, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY, (Math.round(Math.min(w, h) / 6) | 1), -4)
    cv.morphologyEx(local, local, cv.MORPH_CLOSE, k9)
    cv.morphologyEx(local, local, cv.MORPH_OPEN, k9)
    views.push(local)

    const wd = white.data as Uint8Array
    const pct = (vals: number[], p: number) => { if (!vals.length) return -1; vals.sort((x, y) => x - y); return vals[Math.min(vals.length - 1, Math.floor(vals.length * p))] }
    const centre = (q: Quad) => [q.reduce((a, p) => a + p[0], 0) / 4, q.reduce((a, p) => a + p[1], 0) / 4]
    /** Paper is bright with dark text on it, so compare the bright part of the inside with the middle of the outside. */
    const contrastOf = (q: Quad) => {
      const [cx, cy] = centre(q)
      const inside: number[] = []
      for (let k = 0; k < 220; k++) {
        const u = ((k * 37) % 220) / 220, v = ((k * 53) % 220) / 220
        const top = [q[0][0] + (q[1][0] - q[0][0]) * u, q[0][1] + (q[1][1] - q[0][1]) * u]
        const bot = [q[3][0] + (q[2][0] - q[3][0]) * u, q[3][1] + (q[2][1] - q[3][1]) * u]
        const x = cx + (top[0] + (bot[0] - top[0]) * v - cx) * 0.9, y = cy + (top[1] + (bot[1] - top[1]) * v - cy) * 0.9
        if (x >= 0 && y >= 0 && x < w && y < h) inside.push(wd[(y | 0) * w + (x | 0)])
      }
      const inner = pct(inside, 0.75)
      // with the text closed away, a page is one even sheet; a patterned cloth or a cluttered desk isn't
      const even = inside.length ? inside.filter(v => v >= inner - 28).length / inside.length : 0
      let total = 0, sides = 0, low = 1
      for (let i = 0; i < 4; i++) {
        const a = q[i], b = q[(i + 1) % 4]
        if (onFrame(a, b)) continue
        const outside: number[] = [], strip: number[] = []
        for (let t = 0.08; t < 0.95; t += 0.06) {
          const x0 = a[0] + (b[0] - a[0]) * t, y0 = a[1] + (b[1] - a[1]) * t
          const dx = x0 - cx, dy = y0 - cy, d = Math.hypot(dx, dy) || 1
          for (const off of [0.035, 0.06].map(f => f * Math.min(w, h))) {
            const x = x0 + (dx / d) * off, y = y0 + (dy / d) * off
            if (x >= 0 && y >= 0 && x < w && y < h) outside.push(wd[(y | 0) * w + (x | 0)])
            const xi = x0 - (dx / d) * off, yi = y0 - (dy / d) * off
            if (xi >= 0 && yi >= 0 && xi < w && yi < h) strip.push(wd[(yi | 0) * w + (xi | 0)])
          }
        }
        if (outside.length < 4) continue
        // what's just outside a side against what's just inside it: across a real page edge they differ,
        // across a line of text in the middle of the page they don't
        const here = Math.max(pct(strip, 0.75), inner - 60)
        const c = Math.max(-0.5, Math.min(1, (here - pct(outside, 0.75)) / 40))
        total += c; sides++; low = Math.min(low, c)
      }
      return sides ? { mean: total / sides, min: low, even } : { mean: 0.3, min: 0.3, even }
    }
    const onFrame = (a: Pt, b: Pt) => (a[0] <= 3 && b[0] <= 3) || (a[1] <= 3 && b[1] <= 3) || (a[0] >= w - 4 && b[0] >= w - 4) || (a[1] >= h - 4 && b[1] >= h - 4)
    /** How much of each side has a real edge under it. Sides that run along the frame get partial credit. */
    const edgeFit = (q: Quad): { mean: number; min: number; frame: number } => {
      const fits: number[] = []
      let frame = 0
      for (let i = 0; i < 4; i++) {
        const a = q[i], b = q[(i + 1) % 4]
        if (onFrame(a, b)) { frame++; fits.push(0.6); continue }
        const len = Math.hypot(b[0] - a[0], b[1] - a[1])
        const steps = Math.max(12, Math.round(len / 3))
        let on = 0, all = 0
        for (let k = 1; k < steps; k++) {
          const x = Math.round(a[0] + (b[0] - a[0]) * k / steps), y = Math.round(a[1] + (b[1] - a[1]) * k / steps)
          if (x < 0 || y < 0 || x >= w || y >= h) continue
          all++
          if (sup[y * w + x]) on++
        }
        fits.push(all ? on / all : 0.5)
      }
      return { mean: fits.reduce((a, b) => a + b, 0) / 4, min: Math.min(...fits), frame }
    }
    const cands: Cand[] = []
    const area = w * h
    const consider = (q: Quad | null, fill: number, src: number) => {
      if (!q || !convex(q) || !angleOk(q)) return
      const qa = polyArea(q)
      // a page can run off the picture at one corner or two; it must still mostly be in view
      const out = q.filter(p => p[0] < -2 || p[1] < -2 || p[0] > w + 2 || p[1] > h + 2).length
      if (out > 2 || qa < area * minArea || qa > area * (out ? 1.5 : 0.97)) return
      const sides = q.map((p, k) => Math.hypot(q[(k + 1) % 4][0] - p[0], q[(k + 1) % 4][1] - p[1]))
      if (Math.min(...sides) < Math.min(w, h) * 0.1) return
      const fit = edgeFit(q)
      if (fit.frame >= 3 || fit.min < 0.35) return
      const con = contrastOf(q), contrast = con.mean
      if (contrast < 0.1 || con.min < 0.05 || con.even < 0.55) return
      const score = fit.mean * 2.5 + fit.min * 0.8 + contrast * 0.8 + con.min * 1.2 + con.even * 1.2 + (qa / area) * 0.5 + fill * 0.3
      cands.push({ q, score, ...({ v: src, fit: +fit.mean.toFixed(2), fmin: +fit.min.toFixed(2), contrast: +contrast.toFixed(2), af: +(qa / area).toFixed(2), fill: +fill.toFixed(2) } as any) })
    }
    for (const v of views) {
      const contours = new cv.MatVector(), hier = new cv.Mat()
      cv.findContours(v, contours, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE)
      const list: { a: number; i: number }[] = []
      for (let i = 0; i < contours.size(); i++) {
        const c = contours.get(i)
        const a = cv.contourArea(c)
        if (a > area * minArea * 0.8 && a < area * 0.995) list.push({ a, i })
        c.delete()
      }
      list.sort((x, y) => y.a - x.a)
      for (const { i } of list.slice(0, 12)) {
        const c = contours.get(i)
        const q = toQuad(cv, c)
        const ca = cv.contourArea(c)
        c.delete()
        consider(q, Math.min(1, ca / Math.max(1, q ? polyArea(q) : 1)), views.indexOf(v))
      }
      contours.delete(); hier.delete()
    }
    // straight lines, which cope with clutter that touches the page; text is smoothed away first
    const smooth = mk(new cv.Mat())
    cv.medianBlur(white, smooth, 5)
    const pEdges = mk(new cv.Mat())
    cv.Canny(smooth, pEdges, 12, 36)
    const lines = mk(new cv.Mat())
    cv.HoughLinesP(pEdges, lines, 1, Math.PI / 360, 30, Math.min(w, h) * 0.18, 16)
    type L = { a: Pt; b: Pt; ang: number; len: number }
    const hor: L[] = [], ver: L[] = []
    for (let i = 0; i < lines.data32S.length / 4; i++) {
      const d = lines.data32S
      const a: Pt = [d[i * 4], d[i * 4 + 1]], b: Pt = [d[i * 4 + 2], d[i * 4 + 3]]
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0])
      const l = { a, b, ang, len: Math.hypot(b[0] - a[0], b[1] - a[1]) }
      ;(Math.abs(Math.cos(ang)) > 0.7 ? hor : ver).push(l)
    }
    const dedupe = (ls: L[]) => {
      ls.sort((x, y) => y.len - x.len)
      const out: L[] = []
      for (const l of ls) {
        const mx = (l.a[0] + l.b[0]) / 2, my = (l.a[1] + l.b[1]) / 2
        if (out.some(o => { const dist = Math.abs((o.b[1] - o.a[1]) * mx - (o.b[0] - o.a[0]) * my + o.b[0] * o.a[1] - o.b[1] * o.a[0]) / o.len; return dist < 10 && Math.abs(Math.sin(o.ang - l.ang)) < 0.08 })) continue
        out.push(l)
        if (out.length >= 12) break
      }
      return out
    }
    const H2 = dedupe(hor), V2 = dedupe(ver)
    if ((globalThis as any).__detectDebug) (globalThis as any).__lines = { rows: lines.rows, H: H2.map(l => [l.a, l.b].map(p => p.map(v => v / s | 0))), V: V2.map(l => [l.a, l.b].map(p => p.map(v => v / s | 0))) }
    const cross = (p: L, q: L): Pt | null => {
      const x1 = p.a[0], y1 = p.a[1], x2 = p.b[0], y2 = p.b[1], x3 = q.a[0], y3 = q.a[1], x4 = q.b[0], y4 = q.b[1]
      const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
      if (Math.abs(den) < 1e-6) return null
      const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den
      return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)]
    }
    const inFrame = (p: Pt | null): p is Pt => !!p && p[0] > -w * 0.25 && p[1] > -h * 0.25 && p[0] < w * 1.25 && p[1] < h * 1.25
    for (let i = 0; i < H2.length; i++) for (let j = i + 1; j < H2.length; j++) {
      const [t, b] = (H2[i].a[1] + H2[i].b[1]) < (H2[j].a[1] + H2[j].b[1]) ? [H2[i], H2[j]] : [H2[j], H2[i]]
      for (let k = 0; k < V2.length; k++) for (let m = k + 1; m < V2.length; m++) {
        const [l, r] = (V2[k].a[0] + V2[k].b[0]) < (V2[m].a[0] + V2[m].b[0]) ? [V2[k], V2[m]] : [V2[m], V2[k]]
        const c = [cross(t, l), cross(t, r), cross(b, r), cross(b, l)]
        if (!c.every(inFrame)) continue
        consider(c as Quad, 0.9, 9)
      }
    }
    if ((globalThis as any).__detectDebug) (globalThis as any).__detectDebug = []
    if (!cands.length) return null
    cands.sort((a, b) => b.score - a.score)
    if ((globalThis as any).__detectDebug) (globalThis as any).__detectDebug = cands.map(c => ({ ...c, q: c.q.map(p => [p[0] / s | 0, p[1] / s | 0]) }))
    const best = cands[0]
    if (best.score < 2.6) return null
    return best.q.map(p => [Math.max(0, Math.min(W, p[0] / s)), Math.max(0, Math.min(H, p[1] / s))]) as Quad
  } catch (e) {
    console.warn('detect failed', e)
    return null
  } finally {
    for (const m of keep) try { m?.delete?.() } catch { /* already freed */ }
  }
}
