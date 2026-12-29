// Fixtures for phase 5: two versions of an agreement, and a scan in Hindi and Kannada.
// The scan needs Noto fonts: FONTS=/path/to/@fontsource node tests/make-fixtures5.mjs
import { chromium } from 'playwright'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import fs from 'fs'

const agreement = async (rent, notice, extra) => {
  const d = await PDFDocument.create()
  const f = await d.embedFont(StandardFonts.Helvetica)
  const b = await d.embedFont(StandardFonts.HelveticaBold)
  const p = d.addPage([595.28, 841.89])
  p.drawText('Rental Agreement', { x: 60, y: 770, size: 22, font: b })
  const lines = [
    'This agreement is made on 5 January 2027 between the owner and the tenant.',
    `The monthly rent is Rs ${rent}, payable on or before the 5th of each month.`,
    'The security deposit is Rs 1,00,000 and is refundable at the end of the term.',
    `Either party may end this agreement with ${notice} months written notice.`,
    'The tenant will pay electricity and water bills directly.',
    ...(extra ? ['Pets are allowed with the owner\'s written consent.'] : [])
  ]
  lines.forEach((l, i) => p.drawText(l, { x: 60, y: 720 - i * 24, size: 12, font: f }))
  d.setTitle('Rental Agreement')
  return d.save()
}
fs.writeFileSync('tests/fixtures/agreement-v1.pdf', await agreement('25,000', 'two', false))
fs.writeFileSync('tests/fixtures/agreement-v2.pdf', await agreement('27,500', 'three', true))

if (process.env.FONTS) {
  const b64 = p => fs.readFileSync(p).toString('base64')
  const dev = b64(`${process.env.FONTS}/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff2`)
  const kan = b64(`${process.env.FONTS}/noto-sans-kannada/files/noto-sans-kannada-kannada-400-normal.woff2`)
  const br = await chromium.launch({ executablePath: '/tmp/chromium', args: ['--no-sandbox'] })
  const pg = await br.newPage()
  const jpg = await pg.evaluate(async ([dev, kan]) => {
    for (const [n, d] of [['Dev', dev], ['Kan', kan]]) { const ff = new FontFace(n, `url(data:font/woff2;base64,${d})`); await ff.load(); document.fonts.add(ff) }
    const c = document.createElement('canvas'); c.width = 1654; c.height = 2339
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#111'
    x.font = '64px Dev'; x.fillText('किराया समझौता', 160, 260)
    x.font = '44px Dev'
    ;['मासिक किराया पच्चीस हज़ार रुपये है।', 'किराया हर महीने की पाँच तारीख़ तक देना होगा।'].forEach((t, i) => x.fillText(t, 160, 400 + i * 80))
    x.font = '64px Kan'; x.fillText('ಬಾಡಿಗೆ ಒಪ್ಪಂದ', 160, 700)
    x.font = '44px Kan'
    ;['ತಿಂಗಳ ಬಾಡಿಗೆ ಇಪ್ಪತ್ತೈದು ಸಾವಿರ ರೂಪಾಯಿ.', 'ಬೆಂಗಳೂರು ನಗರದಲ್ಲಿ ಮನೆ ಇದೆ.'].forEach((t, i) => x.fillText(t, 160, 840 + i * 80))
    return c.toDataURL('image/jpeg', 0.9).split(',')[1]
  }, [dev, kan])
  await br.close()
  const d = await PDFDocument.create()
  const img = await d.embedJpg(Buffer.from(jpg, 'base64'))
  d.addPage([595.28, 841.89]).drawImage(img, { x: 0, y: 0, width: 595.28, height: 841.89 })
  fs.writeFileSync('tests/fixtures/scan-indic.pdf', await d.save())
}
console.log('ok')
