import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFPageLeaf,
  PDFString,
  StandardFonts,
} from 'pdf-lib'
import { expect, it } from 'vitest'
import { extractPagesBytes, applySaveRequest } from '../src/main/save-pdf'
import { sharedFormBytes } from './helpers/shared-form'

const n = PDFName.of

it('extracts only selected widget families, keeping actual output page references', async () => {
  const bytes = await extractPagesBytes(await sharedFormBytes(), [2, 0, 0])
  const doc = await PDFDocument.load(bytes)
  const form = doc.getForm()
  expect(
    form
      .getFields()
      .map((f) => f.getName())
      .sort(),
  ).toEqual(['delivery', 'office.contact', 'office.region', 'person.consent', 'person.contact'])
  expect(form.getTextField('person.contact').getText()).toBe('Original contact')
  expect(form.getTextField('office.contact').getText()).toBe('Reception')
  expect(form.getCheckBox('person.consent').isChecked()).toBe(true)
  expect(form.getRadioGroup('delivery').getOptions()).toEqual(['email', 'pickup'])
  expect(form.getRadioGroup('delivery').getSelected()).toBe('pickup')
  expect(form.getDropdown('office.region').getOptions()).toEqual(['North', 'South', 'East'])
  expect(
    doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFPageLeaf),
  ).toHaveLength(2)
  const pages = doc.getPages()
  const widgets = form.getTextField('person.contact').acroField.getWidgets()
  expect(widgets.map((w) => w.P())).toEqual([pages[1]!.ref, pages[0]!.ref])
  expect(form.acroForm.dict.lookup(n('CO'), PDFArray).asArray()).toEqual([
    form.getTextField('person.contact').ref,
  ])
  const annots = pages[1]!.node
    .Annots()!
    .asArray()
    .map((a) => doc.context.lookup(a, PDFDict))
  expect(
    annots
      .find((a) => a.lookup(n('Subtype')) === n('Text'))!
      .lookup(n('Contents'), PDFString)
      .decodeText(),
  ).toBe('Retain this note')
  expect(
    annots
      .find((a) => a.lookup(n('Subtype')) === n('Link'))!
      .lookup(n('Dest'), PDFArray)
      .get(0),
  ).toBe(pages[0]!.ref)
  expect(
    annots.filter((a) => a.lookup(n('Subtype')) === n('Link') && !a.has(n('Dest'))),
  ).toHaveLength(1)
  const edited = await applySaveRequest(bytes, {
    path: 'extract.pdf',
    markups: [],
    drawings: [],
    stamps: [],
    formValues: [
      { name: 'person.contact', kind: 'text', value: 'Changed contact' },
      { name: 'person.consent', kind: 'checkbox', checked: false },
      { name: 'delivery', kind: 'radio', value: 'email' },
      { name: 'office.region', kind: 'choice', value: 'East' },
    ],
  })
  const after = (await PDFDocument.load(edited.bytes)).getForm()
  expect(after.getTextField('person.contact').getText()).toBe('Changed contact')
  expect(after.getCheckBox('person.consent').isChecked()).toBe(false)
  expect(after.getRadioGroup('delivery').getSelected()).toBe('email')
  expect(after.getDropdown('office.region').getSelected()).toEqual(['East'])
})

it('clears an omitted radio option without clearing a shared checkbox or its remaining widget', async () => {
  const doc = await PDFDocument.load(await extractPagesBytes(await sharedFormBytes(), [1]))
  const form = doc.getForm()
  expect(form.getRadioGroup('delivery').getOptions()).toEqual(['post'])
  expect(form.getRadioGroup('delivery').getSelected()).toBeUndefined()
  expect(form.getCheckBox('person.consent').isChecked()).toBe(true)
  expect(form.getTextField('person.contact').acroField.getWidgets()).toHaveLength(1)
})

it('keeps distinct fields with the same name distinct by object identity', async () => {
  const doc = await PDFDocument.load(await sharedFormBytes())
  const form = doc.getForm()
  form.getTextField('office.internal').acroField.setPartialName('contact')
  const out = await PDFDocument.load(await extractPagesBytes(await doc.save(), [2, 1]))
  const matches = out
    .getForm()
    .getFields()
    .filter((f) => f.getName() === 'office.contact')
  expect(matches).toHaveLength(2)
  expect(matches[0]!.ref).not.toBe(matches[1]!.ref)
})

it('retains escaped default font names without exporting unrelated default fonts', async () => {
  const doc = await PDFDocument.create()
  const page = doc.addPage()
  const form = doc.getForm()
  const t = form.createTextField('contact')
  t.setText('Example')
  t.addToPage(page)
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const other = await doc.embedFont(StandardFonts.Courier)
  form.acroForm.dict.set(n('DA'), PDFString.of('/Form#20Font 12 Tf'))
  form.acroForm.dict.set(
    n('DR'),
    doc.context.obj({ Font: { 'Form Font': font.ref, Omitted: other.ref } }),
  )
  t.acroField.setDefaultAppearance('/Form#20Font 12 Tf')
  const out = await PDFDocument.load(
    await extractPagesBytes(await doc.save({ updateFieldAppearances: false }), [0]),
  )
  const fonts = out.getForm().acroForm.dict.lookup(n('DR'), PDFDict).lookup(n('Font'), PDFDict)
  expect(fonts.keys()).toEqual([n('Form Font')])
})

it('extracts a page object that the page tree also lists outside the selection', async () => {
  const src = await PDFDocument.create()
  const first = src.addPage([300, 300])
  src.addPage([400, 400])
  const tree = src.catalog.Pages()
  tree.Kids().push(first.ref)
  tree.set(n('Count'), src.context.obj(3))

  const doc = await PDFDocument.load(await extractPagesBytes(await src.save(), [0]))

  expect(doc.getPages().map((p) => p.getWidth())).toEqual([300])
})
