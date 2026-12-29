// Phase 5 checks: Indian-language text reading, compare, summary and questions, certificate signatures, PDF/A.
import { chromium, devices } from 'playwright'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import * as mupdf from 'mupdf'
import { PDFDocument, PDFName, PDFDict, PDFArray } from 'pdf-lib'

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
const open = async (p, f) => { await p.setInputFiles('main.home input[type=file] >> nth=0', f); await p.waitForSelector('.card[role=option]') }
const save = async p => { await p.getByRole('button', { name: 'Save', exact: true }).first().click(); return dl(p, () => p.getByRole('dialog').getByRole('button', { name: 'Save' }).last().click()) }

/* ---------- Hindi and Kannada scans ---------- */
{
  const p = await page({ viewport: { width: 1280, height: 860 } })
  await open(p, 'tests/fixtures/scan-indic.pdf')
  await rail(p, 'Make text searchable')
  await p.getByRole('button', { name: /Hindi/ }).click()
  await p.getByRole('button', { name: /Kannada/ }).click()
  await p.getByRole('button', { name: 'English' }).click()
  await p.screenshot({ path: `${SHOTS}/desk-ocr-indic.png` })
  await p.getByRole('button', { name: 'Read the text' }).click()
  await p.waitForSelector('.scrim', { state: 'detached', timeout: 240000 })
  const t = text((await save(p)).bytes)
  console.log('     read:', t.replace(/\s+/g, ' ').slice(0, 140))
  ok(/किराया/.test(t) && /समझौता/.test(t), 'Hindi words are read and searchable')
  ok(/ಬಾಡಿಗೆ/.test(t), 'Kannada words are read and searchable')
  await p.context().close()
}

/* ---------- compare two versions ---------- */
{
  const p = await page({ viewport: { width: 1280, height: 860 } })
  await p.evaluate(() => { const b = [...document.querySelectorAll('.quick button')].find(x => /Compare two PDFs/.test(x.textContent)); b.click() })
  await p.setInputFiles('main.home input[type=file] >> nth=0', ['tests/fixtures/agreement-v1.pdf', 'tests/fixtures/agreement-v2.pdf'])
  await p.waitForSelector('.cmp-change', { timeout: 30000 })
  await p.waitForTimeout(1200)
  const list = await p.locator('.cmp-list').innerText()
  console.log('     changes:', list.replace(/\n/g, ' | ').slice(0, 220))
  ok(/25,000/.test(list) && /27,500/.test(list), 'rent change is shown as before and after')
  ok(/two/.test(list) && /three/.test(list), 'notice period change is shown')
  ok(/Pets are allowed/.test(list), 'added sentence is shown')
  ok(await p.locator('.cmp-page svg rect').count() >= 4, 'changes are marked on the pages')
  await p.screenshot({ path: `${SHOTS}/desk-compare.png` })
  await p.context().close()
}

/* ---------- summary, questions and file name ---------- */
{
  const p = await page({ viewport: { width: 1280, height: 860 } })
  await open(p, 'tests/fixtures/agreement-v2.pdf')
  await rail(p, 'Summary and questions')
  await p.waitForSelector('ul.sum li')
  ok(await p.locator('ul.sum li').count() >= 3, 'summary picks key sentences')
  await p.getByRole('button', { name: 'Ask', exact: true }).click()
  await p.getByLabel('Your question').fill('When is the rent due?')
  await p.getByRole('dialog').getByRole('button', { name: 'Ask', exact: true }).last().click()
  const ans = await p.locator('.passages').innerText()
  ok(/5th of each month/.test(ans), 'question finds the passage that answers it')
  await p.screenshot({ path: `${SHOTS}/desk-ask.png` })
  await p.getByRole('button', { name: 'File name' }).click()
  const nm = await p.locator('.answer').innerText()
  console.log('     name:', nm)
  ok(/Rental Agreement 2027-01-05/.test(nm), 'suggests a name from the title and date')
  await p.context().close()
}

/* ---------- certificate signature ---------- */
{
  const p = await page({ viewport: { width: 1280, height: 860 } })
  await open(p, 'tests/fixtures/agreement-v2.pdf')
  await rail(p, 'Certificate signature')
  await p.getByLabel('Your name, as it should appear').fill('Test Signer')
  await p.getByLabel('Choose a password to lock it').fill('test-pass-123')
  await p.getByLabel('Type the password again').fill('test-pass-123')
  await p.getByRole('button', { name: 'Make my identity' }).click()
  await p.getByLabel(/^Password for/).fill('test-pass-123')
  await p.getByLabel('Reason (optional)').fill('Testing')
  await p.screenshot({ path: `${SHOTS}/desk-cert.png` })
  const signed = await dl(p, () => p.getByRole('button', { name: 'Sign and save' }).click())
  fs.writeFileSync(`${SHOTS}/signed.pdf`, signed.bytes)
  // independent check with OpenSSL: the signature covers the byte ranges
  const s = signed.bytes.toString('latin1')
  const br = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(s).slice(1).map(Number)
  const hex = s.slice(br[1] + 1, br[2] - 1).replace(/(00)+$/, '')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sig-'))
  fs.writeFileSync(`${dir}/sig.der`, Buffer.from(hex.length % 2 ? hex + '0' : hex, 'hex'))
  fs.writeFileSync(`${dir}/data.bin`, Buffer.concat([signed.bytes.subarray(br[0], br[1]), signed.bytes.subarray(br[2], br[2] + br[3])]))
  let osslOk = false
  try { execFileSync('openssl', ['cms', '-verify', '-binary', '-inform', 'DER', '-in', `${dir}/sig.der`, '-content', `${dir}/data.bin`, '-noverify', '-out', '/dev/null'], { stdio: 'pipe' }); osslOk = true } catch (e) { console.log(String(e.stderr)) }
  ok(osslOk, 'OpenSSL confirms the signature matches the file')
  ok(br[2] + br[3] === signed.bytes.length, 'signature covers the whole file')
  await p.context().close()
  // the app checks it, and spots a change
  const q = await page({ viewport: { width: 1280, height: 860 } })
  await open(q, `${SHOTS}/signed.pdf`)
  await rail(q, 'Certificate signature')
  await q.getByRole('button', { name: 'Check signatures' }).click()
  await q.waitForSelector('.sigcheck')
  ok(/Not changed since it was signed/.test(await q.locator('.sigcheck').innerText()), 'app confirms an untouched signed file')
  await q.screenshot({ path: `${SHOTS}/desk-cert-check.png` })
  await q.context().close()
  const tampered = Buffer.from(signed.bytes)
  tampered[12] = tampered[12] === 0x82 ? 0x83 : 0x82 // one byte inside the signed part
  fs.writeFileSync(`${SHOTS}/tampered.pdf`, tampered)
  const r = await page({ viewport: { width: 1280, height: 860 } })
  await open(r, `${SHOTS}/tampered.pdf`)
  await rail(r, 'Certificate signature')
  await r.getByRole('button', { name: 'Check signatures' }).click()
  await r.waitForSelector('.sigcheck')
  ok(/changed after it was signed/.test(await r.locator('.sigcheck').innerText()), 'app spots a file changed after signing')
  await r.context().close()
}

/* ---------- archive copy ---------- */
{
  const p = await page({ viewport: { width: 1280, height: 860 } })
  await open(p, 'tests/fixtures/ids.pdf')
  await rail(p, 'Page numbers')
  await p.getByRole('button', { name: 'Add page numbers' }).click()
  await p.waitForSelector('.scrim', { state: 'detached' })
  await rail(p, 'Archive copy (PDF/A)')
  const a = await dl(p, () => p.getByRole('button', { name: 'Save archive copy' }).click())
  fs.writeFileSync(`${SHOTS}/archive.pdf`, a.bytes)
  const doc = await PDFDocument.load(a.bytes)
  const meta = doc.catalog.lookup(PDFName.of('Metadata'))
  const xmp = Buffer.from(meta.getContents()).toString()
  ok(/pdfaid:part>2</.test(xmp) && /pdfaid:conformance>B</.test(xmp), 'marked as PDF/A-2b')
  ok(doc.catalog.lookup(PDFName.of('OutputIntents')) instanceof PDFArray, 'has a colour profile')
  let missing = 0, fonts = 0
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFDict) || o.lookup(PDFName.of('Type'))?.toString() !== '/Font') continue
    const sub = o.lookup(PDFName.of('Subtype'))?.toString()
    if (sub === '/Type0') continue
    fonts++
    const d = o.lookup(PDFName.of('FontDescriptor'))
    if (!(d instanceof PDFDict) || !['FontFile', 'FontFile2', 'FontFile3'].some(k => d.has(PDFName.of(k)))) missing++
  }
  ok(fonts > 0 && missing === 0, `every font is inside the file (${fonts} fonts)`)
  ok(/Page 1 of 2/.test(text(a.bytes)) && /Aadhaar/.test(text(a.bytes)), 'text still searchable in the archive copy')
  await p.context().close()
}

/* ---------- phone ---------- */
{
  const p = await page({ ...devices['Pixel 7'] })
  await p.evaluate(() => { const b = [...document.querySelectorAll('.quick button')].find(x => /Compare two PDFs/.test(x.textContent)); b.click() })
  await p.setInputFiles('main.home input[type=file] >> nth=0', ['tests/fixtures/agreement-v1.pdf', 'tests/fixtures/agreement-v2.pdf'])
  await p.waitForSelector('.cmp-change', { timeout: 30000 })
  await p.screenshot({ path: `${SHOTS}/phone-compare-list.png` })
  await p.locator('.cmp-change').first().click()
  await p.waitForTimeout(1500)
  await p.screenshot({ path: `${SHOTS}/phone-compare-after.png` })
  ok(await p.locator('.cmp-page svg rect').count() >= 1, 'phone shows marked changes')
  await p.context().close()
}

// the text reader prints harmless notes about settings older language files don't use
const real = errors.filter(e => !/Parameter not found/.test(e))
ok(!real.length, 'no console errors' + (real.length ? ': ' + real.slice(0, 4).join(' / ') : ''))
await b.close()
