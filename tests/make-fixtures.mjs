import { chromium } from 'playwright'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import fs from 'fs'
const b = await chromium.launch({ executablePath: '/tmp/chromium', args: ['--no-sandbox'] })
const p = await b.newPage()
const photo = await p.evaluate(async () => {
  const c = document.createElement('canvas'); c.width = 2400; c.height = 1700
  const x = c.getContext('2d')
  const g = x.createLinearGradient(0, 0, 2400, 1700); g.addColorStop(0, '#3a6ea5'); g.addColorStop(.5, '#f2c14e'); g.addColorStop(1, '#d1495b')
  x.fillStyle = g; x.fillRect(0, 0, 2400, 1700)
  for (let i = 0; i < 400; i++) { x.fillStyle = `hsla(${i * 37 % 360},60%,${30 + i % 40}%,.5)`; x.beginPath(); x.arc((i * 997) % 2400, (i * 571) % 1700, 20 + i % 90, 0, 7); x.fill() }
  const u = c.toDataURL('image/jpeg', 0.95)
  return u.split(',')[1]
})
const docPhoto = await p.evaluate(async () => {
  const c = document.createElement('canvas'); c.width = 1600; c.height = 2000
  const x = c.getContext('2d')
  x.fillStyle = '#4b3b2f'; x.fillRect(0, 0, 1600, 2000)
  for (let i = 0; i < 3000; i++) { x.fillStyle = `rgba(0,0,0,${Math.random() * .15})`; x.fillRect(Math.random() * 1600, Math.random() * 2000, 4, 4) }
  x.save(); x.translate(800, 1000); x.rotate(-0.12)
  x.fillStyle = '#f4f1ea'; x.fillRect(-560, -760, 1120, 1520)
  x.fillStyle = '#222'; x.font = 'bold 64px sans-serif'; x.fillText('RENT RECEIPT', -460, -600)
  x.font = '36px sans-serif'
  for (let i = 0; i < 22; i++) x.fillText(`Line ${i + 1}: Received with thanks the sum of rupees`, -460, -480 + i * 56)
  x.restore()
  const g = x.createRadialGradient(400, 300, 50, 400, 300, 1500); g.addColorStop(0, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(0,0,0,.25)')
  x.fillStyle = g; x.fillRect(0, 0, 1600, 2000)
  return c.toDataURL('image/jpeg', 0.9).split(',')[1]
})
await b.close()
fs.writeFileSync('tests/fixtures/doc-photo.jpg', Buffer.from(docPhoto, 'base64'))
const d = await PDFDocument.create()
const font = await d.embedFont(StandardFonts.Helvetica)
const img = await d.embedJpg(Buffer.from(photo, 'base64'))
for (let i = 1; i <= 6; i++) {
  const pg = d.addPage([595.28, 841.89])
  pg.drawText(`Sample report, page ${i}`, { x: 50, y: 780, size: 26, font })
  for (let l = 0; l < 10; l++) pg.drawText('The quick brown fox jumps over the lazy dog. Selectable text stays sharp.', { x: 50, y: 740 - l * 18, size: 11, font, color: rgb(.2, .2, .2) })
  pg.drawImage(img, { x: 50, y: 120, width: 495, height: 350 })
}
fs.writeFileSync('tests/fixtures/sample.pdf', await d.save())
console.log('sample', fs.statSync('tests/fixtures/sample.pdf').size, 'doc', fs.statSync('tests/fixtures/doc-photo.jpg').size)
