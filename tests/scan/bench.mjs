import { chromium } from 'playwright'
import { makeCases, score } from './make-cases.mjs'
import fs from 'fs'
const b = await chromium.launch({ executablePath: '/tmp/chromium', args: ['--no-sandbox'] })
const p = await b.newPage()
p.on('console', m => { if (m.type() !== 'log') console.log('console', m.text().slice(0, 200)) })
await p.goto((process.env.URL || 'http://localhost:5174') + '/tests/scan/detect.html'); await p.waitForTimeout(1500); await p.waitForFunction(() => window.ready)
await p.evaluate(d => { window.DEBUG = d; return window.ready }, !!process.env.DEBUG)
const cases = await makeCases(p)
let pass = 0
for (const c of cases) {
  if (process.env.SAVE) fs.writeFileSync(`/tmp/shots/case-${c.name.replace(/\W+/g, '-')}.jpg`, Buffer.from(c.url.split(',')[1], 'base64'))
  for (const [label, url] of [['full', c.url]]) {
    const r = await p.evaluate(([u]) => window.detect(u), [url])
    const s = score(r.q, c.pts)
    if (s > 0.6) pass++
    if (process.env.DEBUG && s <= 0.6) console.log(JSON.stringify((r.dbg || []).slice(0, 3)), JSON.stringify(r.lines), JSON.stringify(c.pts))
    console.log(`${s > 0.6 ? 'ok  ' : 'MISS'} ${c.name.padEnd(32)} score ${s.toFixed(2)} ${r.ms.toFixed(0)} ms`)
  }
}
console.log(`${pass}/${cases.length} found`)
await b.close()
