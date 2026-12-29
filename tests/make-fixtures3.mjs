// Fixtures for phase 3: a page with personal details, and a fillable form.
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib'
import fs from 'fs'

{
  const d = await PDFDocument.create()
  const f = await d.embedFont(StandardFonts.Helvetica)
  const pg = d.addPage([595.28, 841.89])
  const lines = [
    'Tenant details',
    'Name: Asha Rao',
    'Aadhaar: 2345 6789 0123',
    'PAN: ABCDE1234F',
    'Email: asha.rao@example.com',
    'Mobile: +91 98450 12345',
    'Card: 4111 1111 1111 1111',
    'Rent is due on the 5th of every month.'
  ]
  lines.forEach((l, i) => pg.drawText(l, { x: 60, y: 760 - i * 26, size: 14, font: f }))
  // a second page that's turned sideways, to check marks land in the right place
  const p2 = d.addPage([595.28, 841.89])
  p2.setRotation(degrees(90))
  p2.drawText('Landscape page with PAN BCDEF2345G', { x: 60, y: 300, size: 14, font: f })
  fs.writeFileSync('tests/fixtures/ids.pdf', await d.save())
}
{
  const d = await PDFDocument.create()
  const f = await d.embedFont(StandardFonts.Helvetica)
  const pg = d.addPage([595.28, 841.89])
  const form = d.getForm()
  pg.drawText('Library membership form', { x: 60, y: 780, size: 20, font: f })
  pg.drawText('Full name', { x: 60, y: 735, size: 11, font: f })
  const name = form.createTextField('applicant.name'); name.addToPage(pg, { x: 60, y: 700, width: 300, height: 26 })
  pg.drawText('City', { x: 60, y: 675, size: 11, font: f })
  const city = form.createDropdown('applicant.city'); city.addOptions(['Bengaluru', 'Chennai', 'Mumbai']); city.addToPage(pg, { x: 60, y: 640, width: 200, height: 26 })
  pg.drawText('I want the newsletter', { x: 90, y: 606, size: 11, font: f })
  const news = form.createCheckBox('applicant.news'); news.addToPage(pg, { x: 60, y: 600, width: 18, height: 18 })
  const plan = form.createRadioGroup('applicant.plan')
  pg.drawText('Yearly', { x: 90, y: 566, size: 11, font: f }); plan.addOptionToPage('Yearly', pg, { x: 60, y: 560, width: 18, height: 18 })
  pg.drawText('Monthly', { x: 190, y: 566, size: 11, font: f }); plan.addOptionToPage('Monthly', pg, { x: 160, y: 560, width: 18, height: 18 })
  name.acroField.dict.set(d.context.obj('TU'), d.context.obj('Your full name'))
  fs.writeFileSync('tests/fixtures/form.pdf', await d.save())
}
console.log('ok')
