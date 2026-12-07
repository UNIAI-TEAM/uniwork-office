import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { applyTextEdits, validateTextEdits } from '../src/main/text-edit'

async function positionedRun(commands = 'BT /F1 16 Tf 55 650 Td [(Slot) -12500 (Slot)] TJ ET') {
  const doc = await PDFDocument.create()
  const page = doc.addPage([612, 792])
  const face = await doc.embedFont(StandardFonts.Helvetica)
  page.node.set(PDFName.of('Resources'), doc.context.obj({ Font: { F1: face.ref } }))
  const content = doc.context.flateStream(commands)
  page.node.set(PDFName.of('Contents'), doc.context.register(content))
  return doc.save()
}

describe('repeated text in a single positioned text object', () => {
  it.each([
    [284, 646, 317, 665], // inside the container: direct fragment path
    [280, 637, 350, 685], // low rect coverage: text-first rescue
  ] as const)('keeps both columns when only one occurrence is selected (%s)', async (...rect) => {
    const bytes = await positionedRun()
    const edit = {
      pageIndex: 0,
      rect: [...rect] as [number, number, number, number],
      oldText: 'Slot',
      newText: 'WW',
      fontSize: 16,
    }
    const [validation] = await validateTextEdits(bytes, [edit])
    expect(validation!.reason).toBeTruthy()
    const out = await applyTextEdits(bytes, [edit])
    expect(out.skipped).toHaveLength(1)
    expect(out.bytes).toBe(bytes)
  })

  it('still edits a distinct right-hand object with the same text', async () => {
    const bytes = await positionedRun(
      'BT /F1 16 Tf 55 650 Td (Slot) Tj ET BT /F1 16 Tf 284 650 Td (Slot) Tj ET',
    )
    const edit = {
      pageIndex: 0,
      rect: [280, 645, 317, 665] as [number, number, number, number],
      oldText: 'Slot',
      newText: 'Sol',
      fontSize: 16,
    }
    // Existing glyphs avoid depending on any optional system font.
    const [validation] = await validateTextEdits(bytes, [edit])
    expect(validation!.reason).toBeNull()
    const out = await applyTextEdits(bytes, [edit])
    expect(out.skipped).toEqual([])
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const doc = await getDocument({ data: out.bytes.slice(), useSystemFonts: true }).promise
    try {
      const { items } = await (await doc.getPage(1)).getTextContent()
      const text = items.flatMap((i) =>
        'str' in i && i.str.trim() ? [[i.str, i.transform[4], i.transform[5]]] : [],
      )
      expect(text).toEqual([
        ['Slot', 55, 650],
        ['Sol', 284, 650],
      ])
    } finally {
      await doc.loadingTask.destroy()
    }
  })
})
