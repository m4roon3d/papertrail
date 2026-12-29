// Look at scan quality: a made-up phone photo of a letter goes through the scanner's crop and clean-up.
import { chromium } from 'playwright'
import fs from 'fs'
const OUT = process.env.OUT || '/tmp/shots/q'
fs.mkdirSync(OUT, { recursive: true })
const b = await chromium.launch({ executablePath: '/tmp/chromium', args: ['--no-sandbox'] })
const p = await b.newPage()
p.on('console', m => { if (m.type() === 'error') console.log('console', m.text().slice(0, 200)) })
await p.goto((process.env.URL || 'http://localhost:5174') + '/tests/scan/quality.html'); await p.waitForFunction(() => window.ready, null, { timeout: 60000 })
const r = await p.evaluate(f => window.run(f), ['auto', 'gray', 'bw', 'original'])

for (const [k, v] of Object.entries(r)) {
  if (typeof v === 'boolean') { console.log(k, v); continue }
  const url = typeof v === 'string' ? v : v.url
  fs.writeFileSync(`${OUT}/${k}.jpg`, Buffer.from(url.split(',')[1], 'base64'))
  if (typeof v !== 'string') console.log(k, v.w + 'x' + v.h, v.kb + ' KB', v.ms + ' ms')
}
await b.close()
