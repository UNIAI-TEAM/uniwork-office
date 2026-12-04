import { PDFDict, PDFDocument, PDFName, PDFString, StandardFonts, degrees } from 'pdf-lib'

/** Triplicate application with one shared widget of each kind per copy. */
export async function sharedFormBytes() {
  const doc = await PDFDocument.create()
  const pages = [0, 1, 2].map((i) => {
    const p = doc.addPage([320, 440])
    p.setCropBox(8, 10, 300, 420)
    p.setRotation(degrees(i * 90))
    p.drawText('Application copy ' + (i + 1), { x: 24, y: 380, size: 16 })
    return p
  })
  const form = doc.getForm()
  const text = form.createTextField('person.contact')
  const check = form.createCheckBox('person.consent')
  const radio = form.createRadioGroup('delivery')
  const address = form.createTextField('office.contact')
  const privateField = form.createTextField('office.internal')
  const choice = form.createDropdown('office.region')
  choice.setOptions(['North', 'South', 'East'])
  choice.select('South')
  choice.addToPage(pages[0]!, { x: 22, y: 120, width: 120, height: 20 })
  address.setText('Reception')
  address.addToPage(pages[2]!, { x: 22, y: 160, width: 120, height: 20 })
  privateField.setText('Only on middle copy')
  privateField.addToPage(pages[1]!, { x: 22, y: 160, width: 120, height: 20 })
  for (const [i, page] of pages.entries()) {
    text.addToPage(page, { x: 22 + i, y: 320, width: 180, height: 24 })
    check.addToPage(page, { x: 22, y: 270, width: 18, height: 18 })
    radio.addOptionToPage(['email', 'post', 'pickup'][i]!, page, {
      x: 22,
      y: 220,
      width: 18,
      height: 18,
    })
  }
  text.setText('Original contact')
  text.acroField.dict.set(PDFName.of('DV'), PDFString.of('Reset contact'))
  check.check()
  radio.select('pickup')
  const ctx = doc.context
  const acro = form.acroForm.dict
  const font = await doc.embedFont(StandardFonts.Helvetica)
  acro.set(PDFName.of('DR'), ctx.obj({ Font: { 'Form Font': font.ref } }))
  acro.set(PDFName.of('DA'), PDFString.of('/Form#20Font 10 Tf 0 g'))
  acro.set(PDFName.of('CO'), ctx.obj([privateField.ref, text.ref]))
  const addAnnot = (dict: PDFDict) => pages[0]!.node.addAnnot(ctx.register(dict))
  addAnnot(
    ctx.obj({
      Type: 'Annot',
      Subtype: 'Text',
      Contents: PDFString.of('Retain this note'),
      Rect: [24, 80, 44, 100],
    }),
  )
  addAnnot(
    ctx.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Dest: [pages[2]!.ref, 'Fit'],
      Rect: [55, 80, 75, 100],
    }),
  )
  addAnnot(
    ctx.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Dest: [pages[1]!.ref, 'Fit'],
      Rect: [85, 80, 105, 100],
    }),
  )
  await doc.attach(new Uint8Array([1, 2, 3]), 'whole-document.txt')
  return doc.save({ useObjectStreams: false })
}
