// Renders launcher icons and splash images for the Android project from the SVG logo.
import { chromium } from 'playwright'
import fs from 'fs'
import path from 'path'
const res = 'android/app/src/main/res'
const svg = fs.readFileSync('public/icon.svg', 'utf8')
const inner = svg.replace(/<rect width="512" height="512" rx="112" fill="#1d1b19"\/>/, '')
const b = await chromium.launch({ executablePath: '/tmp/chromium', args: ['--no-sandbox'] })
const p = await b.newPage()
async function shot(w, h, html, file, transparent = false) {
  await p.setViewportSize({ width: w, height: h })
  await p.setContent(`<style>html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden;${transparent ? 'background:transparent' : ''}}</style>${html}`)
  await p.screenshot({ path: file, omitBackground: transparent })
}
const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
for (const [d, s] of Object.entries(dens)) {
  const L = Math.round(48 * s), F = Math.round(108 * s)
  await shot(L, L, svg.replace('<svg ', `<svg width="${L}" height="${L}" `), `${res}/mipmap-${d}/ic_launcher.png`, true)
  await shot(L, L, `<div style="width:${L}px;height:${L}px;border-radius:50%;overflow:hidden;background:#1d1b19">${svg.replace('<svg ', `<svg width="${L}" height="${L}" `)}</div>`, `${res}/mipmap-${d}/ic_launcher_round.png`, true)
  const inS = Math.round(F * 0.62)
  await shot(F, F, `<div style="width:${F}px;height:${F}px;display:grid;place-items:center">${inner.replace('<svg ', `<svg width="${inS}" height="${inS}" `)}</div>`, `${res}/mipmap-${d}/ic_launcher_foreground.png`, true)
}
for (const f of fs.readdirSync(res).filter(x => x.startsWith('drawable'))) {
  const file = path.join(res, f, 'splash.png')
  if (!fs.existsSync(file)) continue
  const buf = fs.readFileSync(file)
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20)
  const s = Math.round(Math.min(w, h) * 0.22)
  await shot(w, h, `<div style="width:${w}px;height:${h}px;background:#f6f3ee;display:grid;place-items:center">${svg.replace('<svg ', `<svg width="${s}" height="${s}" `)}</div>`, file)
}
await b.close()
console.log('done')
