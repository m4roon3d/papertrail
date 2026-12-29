// Pull to refresh and start-up splash on a phone-sized screen.
import { chromium } from 'playwright'
const URL = process.env.URL || 'http://localhost:4173/'
const b = await chromium.launch({ executablePath: '/tmp/chromium', args: ['--no-sandbox'] })
let fails = 0
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++ }
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
  // pretend to be the installed app, so the splash plays
  await ctx.addInitScript(() => { const mm = window.matchMedia.bind(window); window.matchMedia = q => q.includes('display-mode: standalone') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : mm(q) })
  const p = await ctx.newPage()
  await p.goto(URL)
  await p.waitForTimeout(250)
  ok(await p.locator('#splash').isVisible(), 'splash shows at start')
  await p.screenshot({ path: '/tmp/shots/splash.png' })
  await p.waitForTimeout(1500)
  ok(await p.locator('#splash').count() === 0, 'splash is gone after a moment')
  await p.screenshot({ path: '/tmp/shots/home-after-splash.png' })
  const cdp = await ctx.newCDPSession(p)
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 195, y }] })
  await touch('touchStart', 150)
  for (let y = 160; y <= 420; y += 20) { await touch('touchMove', y); await p.waitForTimeout(16) }
  await p.waitForTimeout(100)
  await p.screenshot({ path: '/tmp/shots/pull.png' })
  ok(await p.locator('.ptr.pulling').count() === 1, 'pulling shows the refresh circle')
  await touch('touchEnd', 420)
  await p.waitForTimeout(150)
  ok(await p.locator('.ptr.busy').count() === 1, 'letting go refreshes')
  await p.waitForSelector('.ptr.done', { timeout: 4000 })
  ok(true, 'refresh finishes with a tick')
  await p.waitForTimeout(800)
  ok(await p.locator('.ptr.idle').count() === 1, 'circle tucks away again')
  await ctx.close()
}
{
  const p = await (await b.newContext({ viewport: { width: 1280, height: 820 } })).newPage()
  await p.goto(URL); await p.waitForTimeout(150)
  ok(await p.locator('#splash').count() === 0, 'no splash in a browser tab')
}
await b.close()
process.exit(fails ? 1 : 0)
