// Draw realistic phone photos of pages with known corners, to measure page finding.
export async function makeCases(p) {
  return p.evaluate(async () => {
    const W = 1200, H = 1600
    const rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647 })()
    const cases = []
    const page = (x, pts, opts) => {
      // paper
      x.save()
      x.beginPath(); pts.forEach((p, i) => (i ? x.lineTo(...p) : x.moveTo(...p))); x.closePath()
      x.shadowColor = `rgba(0,0,0,${opts.shadow ?? 0.25})`; x.shadowBlur = 30; x.shadowOffsetY = 8
      x.fillStyle = opts.paper || '#f3f1ec'; x.fill()
      x.shadowColor = 'transparent'
      x.clip()
      // text lines, following the page's top edge direction
      const [a, b, , d] = pts
      const ux = [(b[0] - a[0]), (b[1] - a[1])], vy = [(d[0] - a[0]), (d[1] - a[1])]
      x.fillStyle = '#2a2a2a'
      for (let l = 0; l < (opts.lines ?? 26); l++) {
        const t = 0.08 + l * (0.84 / (opts.lines ?? 26))
        for (let w = 0.08; w < 0.88;) {
          const len = 0.03 + rnd() * 0.08
          const p0 = [a[0] + ux[0] * w + vy[0] * t, a[1] + ux[1] * w + vy[1] * t]
          x.save(); x.translate(...p0); x.rotate(Math.atan2(ux[1], ux[0]))
          x.fillRect(0, 0, Math.hypot(...ux) * len, opts.thin ? 2 : Math.max(5, Math.hypot(...vy) * 0.012))
          x.restore()
          w += len + 0.015
        }
      }
      if (opts.glare) { const g = x.createRadialGradient(W * .6, H * .3, 10, W * .6, H * .3, 700); g.addColorStop(0, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H) }
      x.restore()
    }
    const bg = (x, kind) => {
      if (kind === 'wood') { x.fillStyle = '#8a5a35'; x.fillRect(0, 0, W, H); for (let i = 0; i < 300; i++) { x.strokeStyle = `rgba(${60 + rnd() * 60},${30 + rnd() * 30},10,.35)`; x.lineWidth = 2 + rnd() * 6; x.beginPath(); x.moveTo(0, rnd() * H); x.bezierCurveTo(W / 3, rnd() * H, W * 2 / 3, rnd() * H, W, rnd() * H); x.stroke() } }
      else if (kind === 'grey') { x.fillStyle = '#c9c6c0'; x.fillRect(0, 0, W, H) }
      else if (kind === 'white') { x.fillStyle = '#e4e2de'; x.fillRect(0, 0, W, H) }
      else if (kind === 'dark') { x.fillStyle = '#2b2d33'; x.fillRect(0, 0, W, H) }
      else if (kind === 'cloth') { x.fillStyle = '#4b6a8a'; x.fillRect(0, 0, W, H); for (let i = 0; i < 4000; i++) { x.fillStyle = `rgba(255,255,255,${rnd() * .08})`; x.fillRect(rnd() * W, rnd() * H, 3, 3) } }
      // uneven room light
      const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(0,0,0,.28)'); x.fillStyle = g; x.fillRect(0, 0, W, H)
    }
    const clutter = (x, n) => {
      for (let i = 0; i < n; i++) {
        const t = rnd()
        x.save(); x.translate(rnd() * W, rnd() * H); x.rotate(rnd() * 6)
        if (t < 0.3) { x.fillStyle = `hsl(${rnd() * 360},40%,${25 + rnd() * 40}%)`; x.fillRect(-20, -160, 40 + rnd() * 60, 320) } // pen, phone
        else if (t < 0.55) { x.fillStyle = `hsl(${rnd() * 360},30%,${30 + rnd() * 50}%)`; x.beginPath(); x.arc(0, 0, 60 + rnd() * 80, 0, 7); x.fill(); x.strokeStyle = 'rgba(0,0,0,.4)'; x.lineWidth = 6; x.stroke() } // mug
        else if (t < 0.8) { x.fillStyle = '#ecebe6'; x.fillRect(-140, -200, 280, 400); x.fillStyle = '#333'; for (let k = 0; k < 12; k++) x.fillRect(-110, -170 + k * 28, 180 + rnd() * 40, 6) } // other paper
        else { x.strokeStyle = `rgba(0,0,0,.5)`; x.lineWidth = 3; x.beginPath(); x.moveTo(-200, 0); x.lineTo(200, 40); x.stroke() } // cable
        x.restore()
      }
    }
    const hand = (x, at) => { x.save(); x.fillStyle = '#c58c6a'; x.beginPath(); x.ellipse(at[0], at[1], 150, 90, 0.6, 0, 7); x.fill(); for (let k = 0; k < 4; k++) { x.beginPath(); x.ellipse(at[0] - 60 + k * 40, at[1] - 90, 22, 70, 0.3, 0, 7); x.fill() } x.restore() }
    const defs = [
      ['wood, tilted', 'wood', [[260, 240], [980, 320], [930, 1380], [180, 1290]], {}],
      ['grey desk, low contrast', 'grey', [[200, 220], [1010, 200], [1050, 1400], [170, 1420]], { shadow: 0.12 }],
      ['white table, very low contrast', 'white', [[220, 260], [990, 240], [1010, 1350], [200, 1380]], { shadow: 0.1 }],
      ['dark desk, perspective', 'dark', [[330, 260], [880, 250], [1080, 1460], [130, 1470]], {}],
      ['blue cloth, glare', 'cloth', [[180, 200], [1000, 260], [960, 1450], [140, 1390]], { glare: true }],
      ['fills the frame', 'grey', [[60, 70], [1150, 50], [1170, 1540], [40, 1560]], { shadow: 0.1 }],
      ['narrow receipt', 'wood', [[480, 180], [760, 200], [730, 1430], [450, 1410]], { lines: 40 }],
      ['corner cut off', 'dark', [[-60, 300], [900, 200], [1000, 1500], [120, 1650]], {}],
      ['cluttered wooden desk', 'wood', [[300, 380], [960, 420], [920, 1300], [260, 1260]], { before: x => clutter(x, 14) }],
      ['cluttered grey desk', 'grey', [[280, 300], [940, 330], [960, 1280], [250, 1300]], { shadow: 0.15, before: x => clutter(x, 16) }],
      ['other papers around', 'white', [[300, 350], [900, 330], [920, 1250], [320, 1270]], { shadow: 0.12, before: x => { for (let i = 0; i < 4; i++) clutter(x, 3) } }],
      ['held in a hand', 'cloth', [[230, 250], [980, 300], [950, 1400], [200, 1360]], { after: x => hand(x, [260, 1340]) }],
      ['page touching the top', 'wood', [[220, 0], [1000, 0], [990, 1350], [210, 1380]], {}],
      ['small page far away', 'wood', [[470, 620], [760, 600], [780, 1010], [480, 1030]], { thin: true }],
      ['turned 25 degrees', 'dark', [[420, 130], [1080, 440], [760, 1430], [100, 1110]], {}],
      ['thin real-size text', 'grey', [[230, 240], [980, 260], [960, 1360], [210, 1340]], { thin: true, lines: 46, shadow: 0.12 }],
      ['shadow across the page', 'wood', [[240, 260], [980, 280], [960, 1380], [220, 1360]], { after: x => { const g = x.createLinearGradient(0, 0, 700, 0); g.addColorStop(0, 'rgba(0,0,0,.45)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 700, 1600) } }],
      ['page with a photo on it', 'grey', [[220, 240], [990, 230], [1000, 1380], [210, 1390]], { shadow: 0.15, after: x => { x.fillStyle = '#3c4a3a'; x.fillRect(330, 500, 560, 420) } }],
      ['warm light, cream paper', 'wood', [[250, 230], [970, 260], [950, 1370], [230, 1340]], { paper: '#e9dcbc' }],
      ['no page: cluttered desk', 'wood', null, { before: x => clutter(x, 10) }],
      ['no page: patterned cloth', 'cloth', null, { before: x => { x.fillStyle = 'rgba(240,230,200,.5)'; for (let i = 0; i < 40; i++) for (let j = 0; j < 30; j++) if ((i + j) % 2) x.fillRect(i * 32, j * 56, 32, 56) } }],
      ['patterned table cloth', 'cloth', [[260, 260], [960, 240], [990, 1350], [240, 1380]], { before: x => { x.fillStyle = 'rgba(240,230,200,.5)'; for (let i = 0; i < 40; i++) for (let j = 0; j < 30; j++) if ((i + j) % 2) x.fillRect(i * 32, j * 56, 32, 56) } }]
    ]
    for (const [name, b, pts, o] of defs) {
      const c = document.createElement('canvas'); c.width = W; c.height = H
      const x = c.getContext('2d')
      bg(x, b); o.before?.(x); if (pts) page(x, pts, o); o.after?.(x)
      // camera softness and noise
      const c2 = document.createElement('canvas'); c2.width = W; c2.height = H
      const y = c2.getContext('2d'); y.filter = 'blur(1.4px)'; y.drawImage(c, 0, 0)
      const id = y.getImageData(0, 0, W, H); for (let i = 0; i < id.data.length; i += 4) { const n = (rnd() - .5) * 18; id.data[i] += n; id.data[i + 1] += n; id.data[i + 2] += n } y.putImageData(id, 0, 0)
      cases.push({ name, pts, url: c2.toDataURL('image/jpeg', 0.85) })
    }
    return cases
  })
}
/** How well two quads overlap (0 to 1), using corner distance relative to the page size. */
export function score(q, pts, W = 1200, H = 1600) {
  if (!pts) return q ? 0 : 1
  if (!q) return 0
  const clip = p => [Math.max(0, Math.min(W, p[0])), Math.max(0, Math.min(H, p[1]))]
  const d = Math.max(...q.map((p, i) => Math.hypot(p[0] - clip(pts[i])[0], p[1] - clip(pts[i])[1])))
  return Math.max(0, 1 - d / 120)
}
