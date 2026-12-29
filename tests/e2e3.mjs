// Phase 3 checks: mark up, sign, stamp, notes, redaction, page numbers, watermark and forms.
import { chromium, devices } from 'playwright'
import fs from 'fs'
import * as mupdf from 'mupdf'
import { PDFDocument } from 'pdf-lib'

const URL = process.env.URL || 'http://localhost:4173/'
const SHOTS = process.env.SHOTS || '/tmp/shots'
fs.mkdirSync(SHOTS, { recursive: true })
const b = await chromium.launch({ executablePath: process.env.CHROME || '/tmp/chromium', args: ['--no-sandbox'] })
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
const dl = async (p, fn) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), fn()]); return fs.readFileSync(await d.path()) }
const save = async p => {
  await p.getByRole('button', { name: 'Save', exact: true }).first().click()
  return dl(p, () => p.getByRole('dialog').getByRole('button', { name: 'Save' }).last().click())
}
const text = bytes => {
  const d = mupdf.Document.openDocument(bytes, 'application/pdf')
  const out = []
  for (let i = 0; i < d.countPages(); i++) out.push(d.loadPage(i).toStructuredText('preserve-whitespace').asText())
  return out
}
/** page point (view points, y down) to screen point on the editor's page */
async function at(p, x, y) {
  const box = await p.locator('.ed-page svg').boundingBox()
  const vb = await p.locator('.ed-page svg').getAttribute('viewBox')
  const [, , W, H] = vb.split(' ').map(Number)
  return [box.x + (x / W) * box.width, box.y + (y / H) * box.height]
}
async function dragOn(p, x1, y1, x2, y2) {
  const [a, b2] = await at(p, x1, y1), [c, d] = await at(p, x2, y2)
  await p.mouse.move(a, b2); await p.mouse.down(); await p.mouse.move(c, d, { steps: 10 }); await p.mouse.up()
}
const tool = (p, name) => p.getByRole('navigation', { name: 'Markup tools' }).getByRole('button', { name, exact: true }).click()

/* ---------- desktop: mark up and redact by hand ---------- */
{
  const p = await page({ viewport: { width: 1280, height: 860 } })
  await p.setInputFiles('main.home input[type=file]', 'tests/fixtures/ids.pdf')
  await p.waitForSelector('.card[role=option]')
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Sign and mark up' }).click()
  await p.waitForSelector('.ed-page img')
  await p.waitForTimeout(300)
  // highlight the Aadhaar line (baseline at 841.89 - 708 = 134 from the top)
  await tool(p, 'Highlight')
  await dragOn(p, 55, 128, 300, 130)
  ok(await p.locator('.ed-page svg rect[fill^="rgba(255"]').count() >= 1, 'highlight snaps to the text line')
  // redact the name line
  await tool(p, 'Redact')
  await dragOn(p, 55, 96, 260, 113)
  // text
  await tool(p, 'Text')
  const [tx, ty] = await at(p, 300, 400)
  await p.mouse.click(tx, ty)
  await p.keyboard.type('Signed in Bengaluru')
  await p.locator('.ed-page').click({ position: { x: 5, y: 5 } })
  ok(await p.locator('.ed-page svg text').filter({ hasText: 'Signed in Bengaluru' }).count() === 1, 'text is placed on the page')
  // signature: draw
  await tool(p, 'Sign')
  await p.getByRole('button', { name: 'Draw', exact: true }).click()
  const pad = await p.locator('canvas.pad').boundingBox()
  await p.mouse.move(pad.x + 40, pad.y + 120); await p.mouse.down()
  for (let i = 0; i <= 30; i++) await p.mouse.move(pad.x + 40 + i * 10, pad.y + 110 - Math.sin(i / 3) * 40)
  await p.mouse.up()
  await p.screenshot({ path: `${SHOTS}/desk-sign-pad.png` })
  await p.getByRole('button', { name: 'Place on page' }).click()
  ok(await p.waitForSelector('.ed-page svg image', { timeout: 12000 }).then(() => true, () => false), 'drawn signature is placed')
  await dragOn(p, 297, 420, 380, 560) // move it down
  // stamp
  await tool(p, 'Stamp')
  await p.getByRole('button', { name: /APPROVED/ }).click()
  ok(await p.locator('.ed-page svg text').filter({ hasText: 'APPROVED' }).count() === 1, 'stamp is placed')
  await dragOn(p, 297, 421, 420, 700)
  // note
  await tool(p, 'Note')
  const [nx, ny] = await at(p, 500, 60)
  await p.mouse.click(nx, ny)
  await p.keyboard.type('Check the rent date')
  await p.locator('.ed-page').click({ position: { x: 5, y: 5 } })
  // pen
  await tool(p, 'Pen')
  await dragOn(p, 60, 300, 250, 330)
  await p.screenshot({ path: `${SHOTS}/desk-editor.png` })
  // page 2 is turned sideways: highlight there too
  await p.getByRole('button', { name: 'Next page' }).click()
  await p.waitForTimeout(600)
  await tool(p, 'Highlight')
  // the text runs along the long side; find it from the svg size
  const vb = (await p.locator('.ed-page svg').getAttribute('viewBox')).split(' ').map(Number)
  ok(vb[2] > vb[3], 'sideways page shows wide in the editor')
  await p.screenshot({ path: `${SHOTS}/desk-editor-p2.png` })
  await p.getByRole('button', { name: 'Done' }).click()
  await p.waitForSelector('.editor', { state: 'detached', timeout: 30000 })
  const out = await save(p)
  const t = text(out)
  ok(!t[0].includes('Asha Rao'), 'redacted name is gone from the text')
  ok(t[0].includes('Aadhaar'), 'text next to the redaction stays')
  ok(t[0].includes('Signed in Bengaluru'), 'typed text is real text in the PDF')
  const d = mupdf.Document.openDocument(out, 'application/pdf').asPDF()
  const annots = d.loadPage(0).getAnnotations()
  ok(annots.length === 1 && annots[0].getType() === 'Text' && annots[0].getContents() === 'Check the rent date', 'note is a real comment')
  ok(d.loadPage(1).getBounds()[2] > d.loadPage(1).getBounds()[3], 'sideways page keeps its turn')
  fs.writeFileSync(`${SHOTS}/marked.pdf`, out)

  // find-and-redact with the ID preset
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Redact' }).click()
  await p.getByRole('button', { name: 'Find' }).click()
  await p.waitForSelector('.found')
  const found = await p.locator('.found').innerText()
  console.log('     found:', found.split('\n').slice(0, 6).join(' | '))
  ok(/Found [4-9]/.test(found), 'finds Aadhaar, PAN and card numbers on both pages')
  await p.screenshot({ path: `${SHOTS}/desk-redact.png` })
  await p.getByRole('button', { name: /^Redact \d/ }).click()
  await p.waitForSelector('.scrim', { state: 'detached' })
  // page numbers and a watermark
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Page numbers' }).click()
  await p.screenshot({ path: `${SHOTS}/desk-numbers.png` })
  await p.getByRole('button', { name: 'Add page numbers' }).click()
  await p.waitForSelector('.scrim', { state: 'detached' })
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Watermark' }).click()
  await p.getByRole('button', { name: 'Add watermark' }).click()
  await p.waitForSelector('.scrim', { state: 'detached' })
  await p.waitForTimeout(800)
  await p.screenshot({ path: `${SHOTS}/desk-after-tools.png` })
  const out2 = await save(p)
  const t2 = text(out2).join('\n')
  ok(!t2.includes('2345 6789') && t2.includes('0123'), 'Aadhaar masked, last four kept')
  ok(!t2.includes('ABCDE') && t2.includes('234F'), 'PAN masked, last four kept')
  ok(!t2.includes('4111 1111 1111') && /1111/.test(t2), 'card masked, last four kept')
  ok(!t2.includes('BCDEF2345G'), 'PAN on the sideways page is masked too')
  ok(t2.includes('Page 1 of 2') && t2.includes('Page 2 of 2'), 'page numbers added')
  ok(t2.includes('CONFIDENTIAL'), 'watermark added')
  ok(t2.includes('rent') || t2.includes('Rent'), 'ordinary text is untouched')
  fs.writeFileSync(`${SHOTS}/redacted.pdf`, out2)
  await p.context().close()
}

/* ---------- desktop: fill in a form ---------- */
{
  const p = await page({ viewport: { width: 1280, height: 860 } })
  await p.setInputFiles('main.home input[type=file]', 'tests/fixtures/form.pdf')
  await p.waitForSelector('.card[role=option]')
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Fill in a form' }).click()
  await p.waitForSelector('.form-fields')
  await p.getByLabel('Your full name').fill('Ravi Kumar')
  await p.getByLabel('City').selectOption('Chennai')
  await p.getByRole('switch', { name: 'News' }).check()
  await p.getByRole('button', { name: 'Monthly' }).click()
  await p.screenshot({ path: `${SHOTS}/desk-form.png` })
  await p.getByRole('button', { name: 'Fill in', exact: true }).click()
  await p.waitForSelector('.scrim', { state: 'detached' })
  const out = await save(p)
  const t = text(out)[0]
  ok(t.includes('Ravi Kumar') && t.includes('Chennai'), 'form answers are written in')
  const doc = await PDFDocument.load(out)
  ok(doc.getForm().getFields().length === 0, 'answers are locked (form flattened)')
  await p.context().close()
}

/* ---------- phone ---------- */
{
  const p = await page({ ...devices['Pixel 7'] })
  await p.setInputFiles('main.home input[type=file]', 'tests/fixtures/sample.pdf')
  await p.waitForSelector('.card[role=option]')
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Sign' }).click()
  await p.waitForSelector('.ed-page img')
  await p.waitForTimeout(400)
  await tool(p, 'Highlight')
  await dragOn(p, 48, 92, 420, 96)
  await tool(p, 'Stamp')
  await p.getByRole('button', { name: /RECEIVED/ }).click()
  await p.screenshot({ path: `${SHOTS}/phone-editor.png` })
  await tool(p, 'Sign')
  await p.getByRole('button', { name: 'Type', exact: true }).click()
  await p.getByLabel('Your name').fill('Ramanaa')
  await p.waitForTimeout(400)
  await p.screenshot({ path: `${SHOTS}/phone-sign-type.png` })
  await p.getByRole('button', { name: 'Place on page' }).click()
  ok(await p.waitForSelector('.ed-page svg image', { timeout: 12000 }).then(() => true, () => false), 'typed signature placed on the phone')
  await p.getByRole('button', { name: 'Done' }).click()
  await p.waitForSelector('.editor', { state: 'detached', timeout: 30000 })
  await p.waitForTimeout(600)
  await p.screenshot({ path: `${SHOTS}/phone-after-markup.png` })
  // saved signature is offered next time
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Sign' }).click()
  await tool(p, 'Sign')
  ok(await p.getByRole('button', { name: 'Use this signature' }).first().waitFor({ timeout: 5000 }).then(() => true, () => false), 'signature is saved for next time')
  await p.screenshot({ path: `${SHOTS}/phone-sign-saved.png` })
  await p.keyboard.press('Escape')
  await p.getByRole('button', { name: 'Close without keeping marks' }).click()
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'More' }).click()
  await p.getByRole('button', { name: 'Watermark' }).click()
  await p.screenshot({ path: `${SHOTS}/phone-watermark.png` })
  await p.context().close()
}

ok(!errors.length, 'no console errors' + (errors.length ? ': ' + errors.slice(0, 4).join(' / ') : ''))
await b.close()
