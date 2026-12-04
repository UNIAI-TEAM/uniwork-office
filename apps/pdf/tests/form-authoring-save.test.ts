import { describe, expect, it } from 'vitest'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString, degrees } from 'pdf-lib'
import { applyAndVerifySaveRequest, applySaveRequest } from '../src/main/save-pdf'
import type { FormFieldInput, SavePdfRequest } from '../src/shared/ipc'

const request = (extra: Partial<SavePdfRequest> = {}): SavePdfRequest => ({
  path: 'ordinary-form.pdf',
  markups: [],
  formValues: [],
  ...extra,
})
const field = (name: string, kind: FormFieldInput['kind'] = 'text'): FormFieldInput => ({
  name,
  kind,
  pageIndex: 0,
  rect: [40, 100, 200, 124],
})
async function original(rotation = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.addPage([612, 792]).setRotation(degrees(rotation))
  return doc.save()
}

describe('ordinary form authoring save and reopen', () => {
  it('writes text, checkbox, radio, choice and signature widgets as editable fields', async () => {
    const result = await applyAndVerifySaveRequest(
      await original(),
      request({
        formFields: [
          { ...field('full_name'), value: 'Alice', required: true, maxLen: 40 },
          { ...field('agree', 'checkbox'), checked: true },
          { ...field('delivery', 'radio'), exportValue: 'email', checked: true },
          { ...field('delivery', 'radio'), exportValue: 'post', rect: [40, 140, 56, 156] },
          { ...field('country', 'choice'), options: ['Vietnam', 'Canada'], value: 'Vietnam' },
          field('approval', 'signature'),
        ],
      }),
    )
    const saved = await PDFDocument.load(result.bytes)
    const form = saved.getForm()
    expect(form.getTextField('full_name').getText()).toBe('Alice')
    expect(form.getTextField('full_name').isRequired()).toBe(true)
    expect(form.getTextField('full_name').getMaxLength()).toBe(40)
    expect(form.getCheckBox('agree').isChecked()).toBe(true)
    expect(form.getRadioGroup('delivery').getOptions()).toEqual(['email', 'post'])
    expect(form.getRadioGroup('delivery').getSelected()).toBe('email')
    expect(form.getDropdown('country').getSelected()).toEqual(['Vietnam'])
    expect(form.getSignature('approval')).toBeDefined()
    const filled = await applySaveRequest(
      result.bytes,
      request({
        formValues: [
          { name: 'full_name', kind: 'text', value: 'Minh' },
          { name: 'agree', kind: 'checkbox', checked: false },
          { name: 'delivery', kind: 'radio', value: 'post' },
          { name: 'country', kind: 'choice', value: 'Canada' },
        ],
      }),
    )
    const reopened = (await PDFDocument.load(filled.bytes)).getForm()
    expect(reopened.getTextField('full_name').getText()).toBe('Minh')
    expect(reopened.getCheckBox('agree').isChecked()).toBe(false)
    expect(reopened.getRadioGroup('delivery').getSelected()).toBe('post')
    expect(reopened.getDropdown('country').getSelected()).toEqual(['Canada'])
  })

  it.each([0, 90, 180, 270])(
    'preserves widget bounds on a page rotated %s degrees',
    async (rot) => {
      const result = await applySaveRequest(
        await original(rot),
        request({ formFields: [field('name')] }),
      )
      const form = (await PDFDocument.load(result.bytes)).getForm()
      expect(form.getTextField('name').acroField.getWidgets()[0]!.getRectangle()).toEqual({
        x: 40,
        y: 100,
        width: 160,
        height: 24,
      })
    },
  )

  it('saves date formatting actions and the date value on a normal text field', async () => {
    const result = await applySaveRequest(
      await original(),
      request({
        formFields: [{ ...field('start_date'), dateFormat: 'yyyy-mm-dd', value: '2026-12-03' }],
      }),
    )
    const form = (await PDFDocument.load(result.bytes)).getForm()
    const date = form.getTextField('start_date')
    expect(date.getText()).toBe('2026-12-03')
    const actions = date.acroField.dict.lookup(PDFName.of('AA'), PDFDict)
    expect(
      actions.lookup(PDFName.of('F'), PDFDict).lookup(PDFName.of('JS'), PDFString).decodeText(),
    ).toBe('AFDate_FormatEx("yyyy-mm-dd");')
    expect(date.acroField.getWidgets()[0]!.dict.has(PDFName.of('AA'))).toBe(true)
  })

  it('appends a blank before writing its fields, then saves it in the requested visible order', async () => {
    const source = await original()
    const result = await applyAndVerifySaveRequest(
      source,
      request({
        blankPages: [{ pageIndex: 1, width: 400, height: 300 }],
        formFields: [{ ...field('new_page_name'), pageIndex: 1, value: 'Blank page form' }],
        pageOrder: [1, 0],
      }),
    )
    const saved = await PDFDocument.load(result.bytes)
    expect(saved.getPageCount()).toBe(2)
    expect(saved.getPage(0).getSize()).toEqual({ width: 400, height: 300 })
    expect(saved.getPage(1).getSize()).toEqual({ width: 612, height: 792 })
    expect(saved.getForm().getTextField('new_page_name').getText()).toBe('Blank page form')
    expect(saved.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray).size()).toBe(1)
    expect((await PDFDocument.load(source)).getPageCount()).toBe(1)
  })

  it('moves and re-flags an existing widget, then removes it without affecting another field', async () => {
    const created = await applySaveRequest(
      await original(),
      request({ formFields: [field('name'), field('notes')] }),
    )
    const doc = await PDFDocument.load(created.bytes)
    const widget = doc.getForm().getTextField('name').acroField.Kids()!.get(0)
    const widgetId = `${String(widget).split(' ')[0]}R`
    const changed = await applySaveRequest(
      created.bytes,
      request({
        formWidgetEdits: [
          { widgetId, fieldName: 'name', rect: [60, 200, 220, 230], required: true },
        ],
      }),
    )
    const saved = (await PDFDocument.load(changed.bytes)).getForm()
    expect(saved.getTextField('name').isRequired()).toBe(true)
    expect(saved.getTextField('name').acroField.getWidgets()[0]!.getRectangle()).toEqual({
      x: 60,
      y: 200,
      width: 160,
      height: 30,
    })
    const removed = await applySaveRequest(
      changed.bytes,
      request({ formWidgetEdits: [{ widgetId, fieldName: 'name', remove: true }] }),
    )
    expect(
      (await PDFDocument.load(removed.bytes))
        .getForm()
        .getFields()
        .map((f) => f.getName()),
    ).toEqual(['notes'])
  })
})
