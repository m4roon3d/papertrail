// Live camera check: a fake camera films a page on a desk; the scanner should outline it and crop the photo.
import { chromium } from 'playwright'
const URL = process.env.URL || 'http://localhost:4173/'
const CAM = process.env.CAM || '/tmp/cam/page.mjpeg'
const b = await chromium.launch({ executablePath: '/tmp/chromium', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${CAM}`] })
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera'] })
const p = await ctx.newPage()
p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('console', m.text().slice(0, 200)) })
await p.goto(URL)
await p.getByRole('button', { name: 'Scan' }).first().click()
const hint = p.locator('.scan .hint')
await hint.waitFor({ timeout: 20000 })
console.log('hint:', await hint.textContent())
await p.waitForFunction(() => document.querySelector('.scan .hint')?.textContent?.startsWith('Page found'), null, { timeout: 30000 })
console.log('hint:', await hint.textContent())
await p.screenshot({ path: '/tmp/shots/live-found.png' })
const pts = await p.locator('.scan svg.overlay polygon').getAttribute('points')
console.log('outline:', pts)
// the auto shutter takes the photo once the page holds still
await p.getByRole('button', { name: /Review 1 scanned page/ }).waitFor({ timeout: 20000 })
console.log('auto shutter took the photo')
await p.waitForTimeout(3500)
console.log((await p.getByRole('button', { name: /Review 1 scanned page/ }).count()) === 1 ? 'PASS took it only once' : 'FAIL took the same page again')
await p.getByRole('button', { name: /Review 1 scanned page/ }).click()
await p.waitForSelector('.scan .review img', { timeout: 20000 })
const dims = await p.locator('.scan .review img').first().evaluate(i => new Promise(r => { const f = () => r([i.naturalWidth, i.naturalHeight]); i.complete ? f() : i.onload = f }))
console.log('result page:', dims)
await p.screenshot({ path: '/tmp/shots/live-review.png' })
// the camera frame is 720x960 (3:4); a cropped page is narrower and taller, close to A4's 1:1.41
const ratio = dims[1] / dims[0]
console.log(ratio > 1.36 && ratio < 1.5 ? 'PASS cropped to the page' : 'FAIL not cropped, ratio ' + ratio.toFixed(2))
await b.close()
