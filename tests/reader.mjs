// Reading view: open with, continuous pages, find, go to page, zoom, remembers the place.
import { chromium } from 'playwright'
import fs from 'fs'
const URL = process.env.URL || 'http://localhost:4173/'
const SHOTS = process.env.SHOTS || '/tmp/shots'
const b = await chromium.launch({ executablePath: '/tmp/chromium', args: ['--no-sandbox'] })
let fails = 0
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++ }
const errors = []
const pdf = [...fs.readFileSync('tests/fixtures/sample.pdf')]
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
  // stand in for "Open with": the installed app's launch queue hands over one PDF
  await ctx.addInitScript(() => { Object.defineProperty(window, 'launchQueue', { configurable: true, value: { setConsumer(f) { window.__consume = f } } }) })
  const p = await ctx.newPage()
  p.on('pageerror', e => errors.push(e.message))
  await p.goto(URL)
  await p.waitForFunction(() => window.__consume)
  await p.evaluate(bytes => window.__consume({ files: [{ getFile: async () => new File([new Uint8Array(bytes)], 'Sample report.pdf', { type: 'application/pdf' }) }] }), pdf)
  await p.waitForSelector('.reader', { timeout: 15000 })
  ok(true, 'a PDF from Open with opens in the reading view')
  await p.waitForSelector('.rinner img', { timeout: 15000 })
  await p.waitForTimeout(600)
  await p.screenshot({ path: `${SHOTS}/reader-phone.png` })
  ok((await p.locator('.rpage-box').count()) === 6, 'all 6 pages are in one scroll')
  ok((await p.locator('.rpage').innerText()).startsWith('1 / 6'), 'page counter shows 1 / 6')
  // find
  await p.getByRole('button', { name: 'Find in this file' }).click()
  await p.getByRole('textbox', { name: 'Find in this file' }).fill('sample report')
  await p.waitForFunction(() => /of \d+/.test(document.querySelector('.rcount')?.textContent || ''), null, { timeout: 15000 })
  const count = await p.locator('.rcount').innerText()
  console.log('   matches:', count)
  ok(/1 of [6-9]|1 of \d\d/.test(count), 'find counts matches across pages')
  for (let i = 0; i < 3; i++) await p.getByRole('button', { name: 'Next match' }).click()
  await p.waitForTimeout(900)
  ok(await p.locator('.rinner mark.on').count() === 1, 'the current match is highlighted')
  ok(!(await p.locator('.rpage').innerText()).startsWith('1 /'), 'next match scrolls to a later page')
  await p.screenshot({ path: `${SHOTS}/reader-find.png` })
  await p.getByRole('button', { name: 'Close find' }).click()
  // go to page
  await p.locator('.rpage').click()
  await p.getByRole('spinbutton').fill('5')
  await p.getByRole('button', { name: 'Go', exact: true }).click()
  await p.waitForTimeout(1200)
  ok((await p.locator('.rpage').innerText()).startsWith('5 / 6'), 'go to page 5')
  // zoom
  const w0 = await p.locator('.rpage-box').first().evaluate(e => e.offsetWidth)
  await p.getByRole('button', { name: 'Zoom in' }).click(); await p.waitForTimeout(300)
  const w1 = await p.locator('.rpage-box').first().evaluate(e => e.offsetWidth)
  ok(w1 > w0 * 1.2, 'zoom in makes pages bigger')
  await p.getByRole('button', { name: 'Zoom out' }).click(); await p.waitForTimeout(800)
  // edit, then back to reading
  await p.getByRole('button', { name: 'Edit', exact: true }).click()
  await p.waitForSelector('.card[role=option]')
  ok(await p.locator('.reader').count() === 0, 'Edit goes to the page tools')
  await p.getByRole('button', { name: 'Read', exact: true }).click()
  await p.waitForSelector('.reader')
  await p.waitForSelector('.toast', { timeout: 6000 }).catch(() => {})
  const t = await p.locator('.toast').allInnerTexts()
  ok(t.some(x => /Back on page 5/.test(x)), 'reading view remembers page 5')
  await p.waitForTimeout(700)
  ok((await p.locator('.rpage').innerText()).startsWith('5 / 6'), 'and opens there')
  await p.getByRole('button', { name: 'Close reading view' }).click()
  await p.waitForTimeout(300)
  ok(await p.locator('.ws').count() === 1, 'closing a reading view opened from the page tools goes back to them')
  await ctx.close()
}
{
  const p = await (await b.newContext({ viewport: { width: 1280, height: 860 } })).newPage()
  p.on('pageerror', e => errors.push(e.message))
  await p.goto(URL)
  await p.setInputFiles('main.home input[type=file]', 'tests/fixtures/sample.pdf')
  await p.waitForSelector('.card[role=option]')
  await p.getByRole('button', { name: 'Read', exact: true }).click()
  await p.waitForSelector('.rinner img')
  await p.waitForTimeout(500)
  await p.screenshot({ path: `${SHOTS}/reader-desk.png` })
  await p.keyboard.press('Control+f')
  ok(await p.getByRole('textbox', { name: 'Find in this file' }).isVisible(), 'Ctrl+F opens find on a computer')
}
ok(!errors.length, 'no page errors ' + errors.join(' | '))
await b.close()
process.exit(fails ? 1 : 0)
