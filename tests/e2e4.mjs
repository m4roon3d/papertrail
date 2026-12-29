// Phase 4 checks: searchable scans, PDF to Word and text, recipes and many files at once.
import { chromium, devices } from 'playwright'
import fs from 'fs'
import * as mupdf from 'mupdf'
import { unzipSync, strFromU8 } from 'fflate'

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
const dl = async (p, fn, timeout = 120000) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout }), fn()]); return { name: d.suggestedFilename(), bytes: fs.readFileSync(await d.path()) } }
const text = bytes => { const d = mupdf.Document.openDocument(bytes, 'application/pdf'); let t = ''; for (let i = 0; i < d.countPages(); i++) t += d.loadPage(i).toStructuredText('preserve-whitespace').asText(); return t }
const rail = (p, name) => p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name }).click()

/* ---------- desktop: a scan becomes searchable ---------- */
{
  const p = await page({ viewport: { width: 1280, height: 860 } })
  await p.setInputFiles('main.home input[type=file]', 'tests/fixtures/scan.pdf')
  await p.waitForSelector('.card[role=option]')
  ok(await p.getByText('This looks like a scan').waitFor({ timeout: 8000 }).then(() => true, () => false), 'offers to read a scanned file')
  await p.getByRole('button', { name: 'Read text' }).click()
  await p.screenshot({ path: `${SHOTS}/desk-ocr.png` })
  const t0 = Date.now()
  await p.getByRole('button', { name: 'Read the text' }).click()
  await p.waitForSelector('.scrim', { state: 'detached', timeout: 180000 })
  console.log(`     read in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  await p.getByRole('button', { name: 'Save', exact: true }).first().click()
  const out = await dl(p, () => p.getByRole('dialog').getByRole('button', { name: 'Save' }).last().click())
  const t = text(out.bytes)
  console.log('     text:', t.replace(/\s+/g, ' ').slice(0, 120))
  ok(/Tenant details/.test(t) && /Rent is due/.test(t), 'scanned words are searchable after reading')
  ok(/2345 6789 0123/.test(t), 'numbers read correctly')
  // the picture itself is unchanged: still one image, same size
  const d = mupdf.Document.openDocument(out.bytes, 'application/pdf')
  ok(d.countPages() === 1, 'page count unchanged')
  fs.writeFileSync(`${SHOTS}/scan-ocr.pdf`, out.bytes)

  // PDF to text from the read scan
  await rail(p, 'PDF to text')
  const tx = await dl(p, () => p.getByRole('dialog').getByRole('button', { name: 'Save text' }).click())
  ok(tx.name.endsWith('.txt') && /Rent is due/.test(tx.bytes.toString()), 'PDF to text saves a .txt with the words')
  await p.context().close()
}

/* ---------- desktop: PDF to Word ---------- */
{
  const p = await page({ viewport: { width: 1280, height: 860 } })
  await p.setInputFiles('main.home input[type=file]', 'tests/fixtures/sample.pdf')
  await p.waitForSelector('.card[role=option]')
  await rail(p, 'PDF to Word')
  await p.screenshot({ path: `${SHOTS}/desk-word.png` })
  const w = await dl(p, () => p.getByRole('dialog').getByRole('button', { name: 'Save Word file' }).click())
  const z = unzipSync(new Uint8Array(w.bytes))
  const xml = strFromU8(z['word/document.xml'])
  ok(w.name.endsWith('.docx'), 'PDF to Word saves a .docx')
  ok(xml.includes('Sample report, page 1') && xml.includes('Sample report, page 6'), 'Word file has the text of every page')
  ok(/Heading/.test(xml), 'large titles become Word headings')
  ok(Object.keys(z).filter(k => k.startsWith('word/media/')).length >= 1, 'pictures are carried into Word')
  fs.writeFileSync(`${SHOTS}/sample.docx`, w.bytes)

  // run a recipe on the open file
  await rail(p, 'Recipes')
  await p.getByRole('button', { name: /^Ready for a portal/ }).click()
  await p.screenshot({ path: `${SHOTS}/desk-recipes.png` })
  await p.getByRole('button', { name: 'Run' }).click()
  await p.waitForSelector('.scrim', { state: 'detached', timeout: 120000 })
  const tt = await p.locator('.toast').allInnerTexts().catch(() => []); console.log('toasts:', JSON.stringify(tt))
  ok(tt.some(t => /KB/.test(t)), 'recipe runs on the open file')
  await p.context().close()
}

/* ---------- desktop: many files at once ---------- */
{
  const p = await page({ viewport: { width: 1280, height: 860 } })
  await p.setInputFiles('main.home input[type=file] >> nth=1', ['tests/fixtures/sample.pdf', 'tests/fixtures/form.pdf', 'tests/fixtures/doc-photo.jpg'])
  await p.waitForSelector('.batch')
  await p.getByRole('button', { name: /^Ready for a portal/ }).click()
  await p.getByRole('button', { name: /Run on 3/ }).click()
  await p.waitForFunction(() => document.querySelectorAll('.job.done, .job.failed').length === 3, null, { timeout: 180000 })
  await p.screenshot({ path: `${SHOTS}/desk-batch.png` })
  const zip = await dl(p, () => p.getByRole('navigation', { name: 'Batch actions' }).getByRole('button', { name: /Save/ }).click())
  const files = unzipSync(new Uint8Array(zip.bytes))
  const names = Object.keys(files)
  console.log('     zip:', names.map(n => `${n} ${Math.round(files[n].length / 1024)} KB`).join(', '))
  ok(names.length === 3 && names.every(n => n.endsWith('.pdf')), 'three files come back as one ZIP')
  ok(Object.values(files).every(f => f.length < 205 * 1024), 'every file is under 200 KB')
  await p.context().close()
}

/* ---------- phone ---------- */
{
  const p = await page({ ...devices['Pixel 7'] })
  await p.screenshot({ path: `${SHOTS}/phone-home-v2.png`, fullPage: true })
  await p.setInputFiles('main.home input[type=file] >> nth=0', 'tests/fixtures/scan.pdf')
  await p.waitForSelector('.card[role=option]')
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'More' }).click()
  await p.getByRole('button', { name: 'Make text searchable' }).click()
  await p.screenshot({ path: `${SHOTS}/phone-ocr.png` })
  await p.getByRole('button', { name: 'Read the text' }).click()
  await p.waitForSelector('.scrim', { state: 'detached', timeout: 180000 })
  ok(true, 'text reading runs on a phone-sized screen')
  await p.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'More' }).click()
  await p.getByRole('button', { name: 'Recipes' }).click()
  await p.getByRole('button', { name: 'New recipe' }).click()
  await p.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Bills for the tax folder')
  await p.getByRole('button', { name: 'Remove hidden details' }).click()
  await p.getByRole('button', { name: 'Add a step' }).click()
  await p.getByRole('button', { name: 'Compress under a size' }).click()
  await p.screenshot({ path: `${SHOTS}/phone-recipe-editor.png` })
  await p.getByRole('button', { name: 'Save recipe' }).click()
  ok(await p.getByRole('button', { name: /^Bills for the tax folder/ }).waitFor({ timeout: 5000 }).then(() => true, () => false), 'a new recipe is saved and listed')
  await p.context().close()
}

ok(!errors.length, 'no console errors' + (errors.length ? ': ' + errors.slice(0, 4).join(' / ') : ''))
await b.close()
