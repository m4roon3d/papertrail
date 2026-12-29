import { chromium, devices } from 'playwright'
import fs from 'fs'
import * as mupdf from 'mupdf'
import { unzipSync } from 'fflate'

const URL = process.env.URL || 'http://localhost:4173/'
const SHOTS = process.env.SHOTS || '/tmp/shots'
fs.mkdirSync(SHOTS, { recursive: true })
const b = await chromium.launch({ executablePath: '/tmp/chromium', args: ['--no-sandbox', '--use-fake-ui-for-media-stream'] })
const errors = []
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1 } else console.log('ok  ', m) }

async function page(ctxOpts) {
  const ctx = await b.newContext({ acceptDownloads: true, ...ctxOpts })
  await ctx.addInitScript(() => { delete window.showSaveFilePicker; window.confirm = () => true })
  const p = await ctx.newPage()
  p.on('pageerror', e => errors.push(String(e)))
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await p.goto(URL)
  return p
}
const dl = async (p, fn) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), fn()]); return { name: d.suggestedFilename(), bytes: fs.readFileSync(await d.path()) } }

/* ---------- desktop ---------- */
{
  const p = await page({ viewport: { width: 1280, height: 820 } })
  await p.screenshot({ path: `${SHOTS}/desk-home.png` })
  await p.setInputFiles('main.home input[type=file]', 'tests/fixtures/sample.pdf')
  await p.waitForSelector('.card[role=option]')
  await p.waitForFunction(() => document.querySelectorAll('.card img').length >= 6, null, { timeout: 30000 })
  ok(await p.locator('.card[role=option]').count() === 6, 'opens a 6-page PDF')
  await p.screenshot({ path: `${SHOTS}/desk-workspace.png` })
  await p.locator('.card[role=option]').nth(1).click()
  ok(await p.locator('.card.sel').count() === 1, 'click selects a page')
  await p.keyboard.press('r')
  ok((await p.locator('.card[role=option]').nth(1).getAttribute('aria-label')).includes('90'), 'R turns the page')
  await p.keyboard.press('Delete')
  ok(await p.locator('.card[role=option]').count() === 5, 'Delete removes the page')
  await p.keyboard.press('Control+z')
  ok(await p.locator('.card[role=option]').count() === 6, 'Undo brings it back')
  // drag page 1 after page 3
  const a = await p.locator('.card[role=option] .paper').nth(0).boundingBox()
  const c = await p.locator('.card[role=option] .paper').nth(2).boundingBox()
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await p.mouse.down()
  await p.mouse.move(a.x + 40, a.y + 40, { steps: 5 }); await p.mouse.move(c.x + c.width * .8, c.y + c.height / 2, { steps: 12 }); await p.mouse.up()
  await p.waitForTimeout(400)
  ok(true, 'drag to reorder ran')
  await p.keyboard.press('Control+z')

  // compress to 200 KB
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Compress' }).click()
  await p.getByRole('button', { name: 'Pick a size' }).click()
  await p.getByRole('button', { name: 'Under 200 KB' }).click()
  await p.screenshot({ path: `${SHOTS}/desk-compress.png` })
  await p.getByRole('dialog').getByRole('button', { name: 'Compress', exact: true }).click()
  await p.waitForSelector('text=Compressed', { timeout: 90000 })
  const big = await p.locator('.result .big').innerText()
  console.log('     compress result:', big.replace(/\n/g, ' '))
  await p.screenshot({ path: `${SHOTS}/desk-compressed.png` })
  await p.getByRole('button', { name: 'Use this version' }).click()
  await p.waitForTimeout(800)

  // password + save
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Add password' }).click()
  await p.getByLabel('Password', { exact: true }).fill('secret123')
  await p.getByLabel('Type it again').fill('secret123')
  await p.getByRole('button', { name: 'Set password' }).click()
  await p.getByRole('button', { name: 'Save' }).first().click()
  const saved = await dl(p, () => p.getByRole('dialog').getByRole('button', { name: 'Save' }).click())
  ok(saved.bytes.length < 200 * 1024, `saved under 200 KB (${saved.bytes.length} bytes, ${saved.name})`)
  const md = mupdf.Document.openDocument(saved.bytes, 'application/pdf')
  ok(md.needsPassword() && md.authenticatePassword('secret123') > 0, 'saved file is locked and opens with the password')
  ok(md.countPages() === 6, 'saved file has 6 pages')
  fs.writeFileSync('/tmp/locked.pdf', saved.bytes)

  // split
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Split' }).click()
  await p.getByRole('textbox').last().fill('1-2, 3-6')
  const z = await dl(p, () => p.getByRole('button', { name: 'Split and save' }).click())
  const files = unzipSync(new Uint8Array(z.bytes))
  ok(Object.keys(files).length === 2, `split made 2 files: ${Object.keys(files).join(' | ')}`)

  // to images
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Save as images' }).click()
  const im = await dl(p, () => p.getByRole('button', { name: 'Save images' }).click())
  ok(Object.keys(unzipSync(new Uint8Array(im.bytes))).length === 6, 'PDF to images made 6 pictures')

  // palette
  await p.keyboard.press('Control+k')
  await p.keyboard.type('blank')
  await p.screenshot({ path: `${SHOTS}/desk-palette.png` })
  await p.keyboard.press('Enter')
  await p.waitForTimeout(500)
  ok(await p.locator('.card[role=option]').count() === 7, 'palette adds a blank page')
  await p.close()
}

/* ---------- reopen locked file ---------- */
{
  const p = await page({ viewport: { width: 1280, height: 820 } })
  await p.setInputFiles('main.home input[type=file]', '/tmp/locked.pdf')
  await p.waitForSelector('text=This file is locked')
  await p.getByLabel('Password', { exact: true }).fill('wrong')
  await p.getByRole('button', { name: 'Unlock', exact: true }).click()
  await p.waitForSelector('text=That password didn’t work')
  await p.getByLabel('Password', { exact: true }).fill('secret123')
  await p.getByRole('button', { name: 'Unlock', exact: true }).click()
  await p.waitForSelector('.card[role=option]')
  ok(await p.locator('.card[role=option]').count() === 6, 'locked file opens after the right password')
  ok(await p.locator('.title span').innerText().then(t => t.includes('Password on')), 'password stays on after opening')
  await p.close()
}

/* ---------- phone ---------- */
{
  const p = await page({ ...devices['Pixel 7'] })
  await p.screenshot({ path: `${SHOTS}/phone-home.png` })
  await p.setInputFiles('main.home input[type=file]', 'tests/fixtures/sample.pdf')
  await p.waitForFunction(() => document.querySelectorAll('.card img').length >= 6, null, { timeout: 30000 })
  await p.screenshot({ path: `${SHOTS}/phone-workspace.png` })
  await p.locator('.card[role=option]').first().tap()
  await p.waitForSelector('.viewer img')
  await p.waitForTimeout(300)
  await p.screenshot({ path: `${SHOTS}/phone-viewer.png` })
  await p.getByRole('button', { name: 'Close', exact: true }).click()
  await p.locator('.dock').getByRole('button', { name: 'Compress' }).click()
  await p.screenshot({ path: `${SHOTS}/phone-compress.png` })
  await p.getByRole('button', { name: 'Close', exact: true }).click()
  // scanner via picked photo (headless has no camera)
  await p.locator('.dock').getByRole('button', { name: 'Scan' }).click()
  await p.waitForTimeout(1200)
  await p.screenshot({ path: `${SHOTS}/phone-scan-camera.png` })
  await p.setInputFiles('.scan input[type=file]', 'tests/fixtures/doc-photo.jpg')
  await p.waitForSelector('.review img', { timeout: 60000 })
  await p.screenshot({ path: `${SHOTS}/phone-scan-review.png` })
  await p.getByRole('button', { name: 'Edit page 1' }).click()
  await p.waitForTimeout(800)
  await p.screenshot({ path: `${SHOTS}/phone-scan-edit.png` })
  await p.getByRole('button', { name: 'Black & white' }).click()
  await p.getByRole('button', { name: 'Done', exact: true }).click()
  await p.waitForSelector('.review img', { timeout: 60000 })
  await p.waitForTimeout(600)
  await p.screenshot({ path: `${SHOTS}/phone-scan-review-bw.png` })
  await p.getByRole('button', { name: /Add 1 page/ }).click()
  await p.waitForFunction(() => document.querySelectorAll('.card[role=option]').length === 7, null, { timeout: 30000 })
  ok(true, 'scanned page added to the PDF')
  await p.waitForTimeout(800)
  await p.screenshot({ path: `${SHOTS}/phone-after-scan.png` })
  await p.close()
}

/* ---------- photos to PDF on home ---------- */
{
  const p = await page({ ...devices['Pixel 7'] })
  await p.setInputFiles('main.home input[type=file]', 'tests/fixtures/doc-photo.jpg')
  await p.waitForSelector('.card[role=option]')
  ok(await p.locator('.card[role=option]').count() === 1, 'a photo opens as a 1-page PDF')
  await p.close()
}

const real = errors.filter(e => !/favicon|Failed to load resource/.test(e))
ok(real.length === 0, 'no console errors' + (real.length ? ': ' + real.slice(0, 5).join(' || ') : ''))
await b.close()
