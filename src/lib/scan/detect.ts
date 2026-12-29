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

/**
 * Find the outline of a document in an image. Works on a downscaled copy.
 * Returns corners in the source's pixel space, or null when nothing page-like is found.
 */
export function detectQuad(cv: any, src: HTMLCanvasElement | ImageData, minArea = 0.18): Quad | null {
  const W = src.width, H = src.height
  const s = Math.min(1, 560 / Math.max(W, H))
  let mat: any, small: any, gray: any, edges: any, contours: any, hier: any, kernel: any
  try {
    mat = src instanceof ImageData ? cv.matFromImageData(src) : cv.imread(src)
    small = new cv.Mat()
    cv.resize(mat, small, new cv.Size(Math.round(W * s), Math.round(H * s)), 0, 0, cv.INTER_AREA)
    gray = new cv.Mat()
    cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY)
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0)
    edges = new cv.Mat()
    cv.Canny(gray, edges, 40, 120)
    kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3))
    cv.dilate(edges, edges, kernel)
    contours = new cv.MatVector()
    hier = new cv.Mat()
    cv.findContours(edges, contours, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE)
    const area = small.rows * small.cols
    const cands: { a: number; i: number }[] = []
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i)
      const a = cv.contourArea(c)
      if (a > area * minArea) cands.push({ a, i })
      c.delete()
    }
    cands.sort((x, y) => y.a - x.a)
    for (const { i } of cands.slice(0, 8)) {
      const c = contours.get(i)
      const hull = new cv.Mat()
      cv.convexHull(c, hull)
      const approx = new cv.Mat()
      const peri = cv.arcLength(hull, true)
      for (const eps of [0.02, 0.03, 0.045]) {
        cv.approxPolyDP(hull, approx, eps * peri, true)
        if (approx.rows === 4) break
      }
      let quad: Quad | null = null
      if (approx.rows === 4) {
        const pts: Pt[] = []
        for (let k = 0; k < 4; k++) pts.push([approx.data32S[k * 2] / s, approx.data32S[k * 2 + 1] / s])
        quad = orderQuad(pts)
      }
      hull.delete(); approx.delete(); c.delete()
      if (quad) return quad
    }
    return null
  } catch (e) {
    console.warn('detect failed', e)
    return null
  } finally {
    for (const m of [mat, small, gray, edges, contours, hier, kernel]) try { m?.delete() } catch { /* */ }
  }
}
