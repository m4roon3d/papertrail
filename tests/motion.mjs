// Pull to refresh and start-up splash on a phone-sized screen.
import { chromium } from 'playwright'
import fs from 'fs'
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
  // saving shows a tick that draws itself
  const sctx = await b.newContext({ viewport: { width: 1280, height: 820 }, acceptDownloads: true })
  await sctx.addInitScript(() => { delete window.showSaveFilePicker })
  const p = await sctx.newPage()
  await p.goto(URL)
  await p.setInputFiles('main.home input[type=file]', 'tests/fixtures/sample.pdf')
  await p.waitForSelector('.card[role=option]')
  await p.getByRole('button', { name: 'Save' }).first().click()
  await Promise.all([p.waitForEvent('download'), p.getByRole('dialog').getByRole('button', { name: 'Save' }).click()])
  await p.waitForSelector('.toast .tick', { timeout: 8000 })
  ok(true, 'saving shows a tick that draws itself')
  await p.waitForTimeout(700)
  await p.locator('.toasts').screenshot({ path: '/tmp/shots/tick.png' })
  // the compress sheet counts the size down
  await p.locator('.rail').getByRole('button', { name: 'Compress' }).click()
  await p.getByRole('button', { name: 'Pick a size' }).click()
  await p.getByRole('button', { name: 'Under 200 KB' }).click()
  await p.getByRole('dialog').getByRole('button', { name: /^Compress/ }).last().click()
  await p.waitForSelector('.result .count', { timeout: 60000 })
  ok(true, 'the compressed size counts down')
  await p.waitForTimeout(1200)
  await p.getByRole('dialog').screenshot({ path: '/tmp/shots/compress-count.png' })
  await p.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await p.waitForTimeout(80)
  ok(await p.locator('.scrim.leaving').count() === 1, 'a closing panel slides away')
  await p.waitForTimeout(400)
  ok(await p.locator('.scrim').count() === 0, 'and then it is gone')
  await p.context().close()
}
{
  // swipe a recent file away, then Undo
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
  const p = await ctx.newPage()
  await p.goto(URL)
  await p.evaluate(async bytes => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('keyval-store'); r.onupgradeneeded = () => r.result.createObjectStore('keyval'); r.onsuccess = () => res(r.result); r.onerror = rej })
    const tx = db.transaction('keyval', 'readwrite'), st = tx.objectStore('keyval')
    st.put(new Uint8Array(bytes), 'file:r1'); st.put(new Uint8Array(bytes), 'file:r2')
    st.put([{ id: 'r1', name: 'Bank letter.pdf', size: bytes.length, pages: 6, at: Date.now() - 3e5 }, { id: 'r2', name: 'Lease.pdf', size: bytes.length, pages: 6, at: Date.now() - 9e6 }], 'recents-v1')
    await new Promise(r => (tx.oncomplete = r))
  }, [...fs.readFileSync('tests/fixtures/sample.pdf')])
  await p.reload()
  await p.waitForSelector('.recent', { timeout: 8000 })
  await p.waitForTimeout(900)
  const before = await p.locator('.recent').count()
  await p.locator('.swipe-fg').first().scrollIntoViewIfNeeded(); await p.waitForTimeout(300)
  const box = await p.locator('.swipe-fg').first().boundingBox()
  const cdp = await ctx.newCDPSession(p)
  const y = box.y + box.height / 2
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width - 20, y }] })
  for (let x = box.x + box.width - 30; x > box.x + 20; x -= 25) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] }); await p.waitForTimeout(12) }
  await p.screenshot({ path: '/tmp/shots/swipe.png' })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await p.waitForTimeout(800)
  ok(await p.locator('.recent').count() === before - 1, 'swiping a recent file removes it')
  await p.getByRole('button', { name: 'Undo' }).click()
  await p.waitForTimeout(600)
  ok(await p.locator('.recent').count() === before, 'Undo brings it back')
  await ctx.close()
}
{
  const p = await (await b.newContext({ viewport: { width: 1280, height: 820 } })).newPage()
  await p.goto(URL); await p.waitForTimeout(150)
  ok(await p.locator('#splash').count() === 0, 'no splash in a browser tab')
}
await b.close()
process.exit(fails ? 1 : 0)
