// @vitest-environment node
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { applyTextEdits, loadPdfium, validateTextEdits } from '../src/main/text-edit'

/** One table row drawn as ONE text object, its cells set apart by TJ gaps — how
    invoice generators draw "Qty  Unit price  Amount" */
async function rowInOneObject(cells: string[], gap = -4000): Promise<Uint8Array> {
  return rowFromTj(cells.map((c) => `(${c})`).join(` ${gap} `))
}

async function rowFromTj(tj: string, place = '50 700 Td'): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([595, 842])
  const font = await doc.embedFont(StandardFonts.Helvetica)
  page.node.setFontDictionary(PDFName.of('F1'), font.ref)
  page.node.set(
    PDFName.of('Contents'),
    doc.context.register(doc.context.flateStream(`BT /F1 14 Tf ${place} [${tj}] TJ ET`)),
  )
  return doc.save({ useObjectStreams: false })
}

/** Page chars (synthesized gap chars left out) with their origins, and the object count */
async function layout(bytes: Uint8Array) {
  const m = await loadPdfium()
  const ptr = m._malloc(bytes.length)
  m.HEAPU8.set(bytes, ptr)
  const doc = m._FPDF_LoadMemDocument(ptr, bytes.length, 0)
  const page = m._FPDF_LoadPage(doc, 0)
  const textPage = m._FPDFText_LoadPage(page)
  const buf = m._malloc(16)
  try {
    const chars: { ch: string; x: number }[] = []
    for (let i = 0; i < m._FPDFText_CountChars(textPage); i++) {
      if (m._FPDFText_IsGenerated(textPage, i)) continue
      m._FPDFText_GetText(textPage, i, 1, buf)
      const ch = String.fromCharCode(m.HEAPU8[buf]! | (m.HEAPU8[buf + 1]! << 8))
      m._FPDFText_GetCharOrigin(textPage, i, buf, buf + 8)
      chars.push({ ch, x: m.HEAPF64[buf >> 3]! })
    }
    return { chars, objects: m._FPDFPage_CountObjects(page) }
  } finally {
    m._free(buf)
    m._FPDFText_ClosePage(textPage)
    m._FPDF_ClosePage(page)
    m._FPDF_CloseDocument(doc)
    m._free(ptr)
  }
}

/** x of each cell's first glyph, left to right: a run of chars starts a cell when it
    sits further than a glyph's width from the previous one */
const cellStarts = (chars: { ch: string; x: number }[]) =>
  chars.filter((c, i) => i === 0 || c.x - chars[i - 1]!.x > 14).map((c) => c.x)

/** Edit rect around the n-th cell (0-based) of a row */
async function cellRect(bytes: Uint8Array, n: number): Promise<[number, number, number, number]> {
  const starts = cellStarts((await layout(bytes)).chars)
  return [starts[n]! - 1, 694, starts[n]! + 40, 716]
}

describe('editing one cell of a row drawn as one text object', () => {
  it('changes that cell only: the others keep their place', async () => {
    const before = await rowInOneObject(['1', '$5.00', '$5.00'])
    const cellsBefore = cellStarts((await layout(before)).chars)
    expect(cellsBefore).toHaveLength(3)
    const result = await applyTextEdits(before, [
      {
        pageIndex: 0,
        rect: await cellRect(before, 1),
        oldText: '$5.00',
        newText: '$50000',
        fontSize: 14,
      },
    ])
    expect(result.skipped).toEqual([])
    const after = await layout(result.bytes)
    expect(after.chars.map((c) => c.ch).join('')).toBe('1$50000$5.00')
    const cellsAfter = cellStarts(after.chars)
    expect(cellsAfter).toHaveLength(3)
    // Qty and Amount untouched; the edited cell grows from its own left edge
    cellsAfter.forEach((x, i) => expect(x).toBeCloseTo(cellsBefore[i]!, 1))
  })

  it('keeps a cell whose own words are set apart by a gap as one piece', async () => {
    const before = await rowFromTj('(1) -4000 (Unit) -400 (price) -4000 ($5.00)')
    const cellsBefore = cellStarts((await layout(before)).chars)
    expect(cellsBefore).toHaveLength(3)
    const result = await applyTextEdits(before, [
      {
        pageIndex: 0,
        rect: [cellsBefore[1]! - 1, 694, cellsBefore[1]! + 66, 716],
        oldText: 'Unit price',
        newText: 'Unit cost',
        fontSize: 14,
      },
    ])
    expect(result.skipped).toEqual([])
    const after = await layout(result.bytes)
    expect(after.chars.map((c) => c.ch).join('')).toBe('1Unit cost$5.00')
    expect(after.objects).toBe(3)
    const cellsAfter = cellStarts(after.chars)
    expect(cellsAfter).toHaveLength(3)
    cellsAfter.forEach((x, i) => expect(x).toBeCloseTo(cellsBefore[i]!, 1))
  })

  it('edits the cell it was asked for when two cells read the same', async () => {
    // Unit price and Amount both read "$5.00": the edit on Amount must not land on
    // the first "$5.00" of the object
    const before = await rowInOneObject(['1', '$5.00', '$5.00'])
    const result = await applyTextEdits(before, [
      {
        pageIndex: 0,
        rect: await cellRect(before, 2),
        oldText: '$5.00',
        newText: '$7.50',
        fontSize: 14,
      },
    ])
    expect(result.skipped).toEqual([])
    expect((await layout(result.bytes)).chars.map((c) => c.ch).join('')).toBe('1$5.00$7.50')
  })

  it('deletes one cell without moving the others', async () => {
    const before = await rowInOneObject(['1', '$5.00', '$7.00'])
    const cellsBefore = cellStarts((await layout(before)).chars)
    const result = await applyTextEdits(before, [
      {
        pageIndex: 0,
        rect: await cellRect(before, 1),
        oldText: '$5.00',
        newText: '',
        fontSize: 14,
      },
    ])
    expect(result.skipped).toEqual([])
    const after = await layout(result.bytes)
    expect(after.chars.map((c) => c.ch).join('')).toBe('1$7.00')
    const cellsAfter = cellStarts(after.chars)
    expect(cellsAfter[0]).toBeCloseTo(cellsBefore[0]!, 1)
    expect(cellsAfter[1]).toBeCloseTo(cellsBefore[2]!, 1)
  })

  it.each([
    ['1', '1'],
    ['5', '7'],
  ])(
    'never reads the neighbour cell (%s) into the edit of a short one (%s)',
    async (left, right) => {
      const before = await rowInOneObject([left, right])
      const edit = {
        pageIndex: 0,
        rect: await cellRect(before, 1),
        oldText: right,
        newText: '',
        fontSize: 14,
      }
      const [probe] = await validateTextEdits(before, [edit], true)
      expect(probe!.reason).toBeNull()
      // The editor takes engineText over as the run's text before anything is typed
      expect(probe!.engineText).toBeUndefined()
      const result = await applyTextEdits(before, [edit])
      expect(result.skipped).toEqual([])
      expect((await layout(result.bytes)).chars.map((c) => c.ch).join('')).toBe(left)
    },
  )

  it('keeps the neighbour of a cell with an unread glyph, however narrow the gap', async () => {
    const before = await rowFromTj('(TOTAL5) -1300 (7)')
    const starts = cellStarts((await layout(before)).chars)
    const edit = {
      pageIndex: 0,
      rect: [49, 697, 103, 711] as [number, number, number, number],
      oldText: 'TOTAL\u0000',
      newText: '',
      fontSize: 14,
    }
    expect(starts).toHaveLength(2)
    const [probe] = await validateTextEdits(before, [edit], true)
    expect(probe!.engineText ?? '').not.toContain('7')
    const result = await applyTextEdits(before, [edit])
    expect((await layout(result.bytes)).chars.map((c) => c.ch).join('')).toContain('7')
  })

  it('keeps the neighbour inside a form, where glyphs have no boxes', async () => {
    const source = await PDFDocument.load(await rowFromTj('(TOTAL5) -1300 (7)'))
    const doc = await PDFDocument.create()
    const [form] = await doc.embedPdf(source, [0])
    doc.addPage([595, 842]).drawPage(form!)
    const before = await doc.save({ useObjectStreams: false })
    const edit = {
      pageIndex: 0,
      rect: [49, 697, 103, 711] as [number, number, number, number],
      oldText: 'TOTAL\u0000',
      newText: '',
      fontSize: 14,
    }
    const [probe] = await validateTextEdits(before, [edit], true)
    expect(probe!.engineText ?? '').not.toContain('7')
  })

  it('keeps the neighbour of a slanted row apart too', async () => {
    const before = await rowFromTj('(TOTAL5) -1300 (7)', '0.707 0.707 -0.707 0.707 300 100 Tm')
    const [probe] = await validateTextEdits(
      before,
      [
        {
          pageIndex: 0,
          rect: [288, 96, 345, 157],
          oldText: 'TOTAL\u0000',
          newText: '',
          fontSize: 14,
        },
      ],
      true,
    )
    expect(probe!.engineText ?? '').not.toContain('7')
  })

  it('keeps narrow columns of a slanted row apart', async () => {
    const before = await rowFromTj('(Slot) -1210 (Slot)', '0.707 0.707 -0.707 0.707 300 100 Tm')
    const result = await applyTextEdits(before, [
      { pageIndex: 0, rect: [288, 96, 322, 132], oldText: 'Slot', newText: 'Sol', fontSize: 14 },
    ])
    expect(result.skipped).toHaveLength(1)
    expect(result.bytes).toBe(before)
  })

  it('keeps the columns of a sheared slanted row apart', async () => {
    const before = await rowFromTj('(NEW) -1250 (York)', '0.8 0.6 -0.2 1.1 300 100 Tm')
    const result = await applyTextEdits(before, [
      { pageIndex: 0, rect: [296, 96, 327, 136], oldText: 'NEW', newText: '', fontSize: 14 },
    ])
    expect(result.skipped).toHaveLength(1)
    expect(result.bytes).toBe(before)
  })

  it('edits a justified line on a slightly turned page', async () => {
    const before = await rowFromTj('(NEW ) -400 (York)', '0.9994 0.0349 -0.0349 0.9994 300 100 Tm')
    const result = await applyTextEdits(before, [
      {
        pageIndex: 0,
        rect: [299, 96, 382, 118],
        oldText: 'NEW York',
        newText: 'NEW Yor',
        fontSize: 14,
      },
    ])
    expect(result.skipped).toHaveLength(0)
    expect(result.bytes).not.toBe(before)
  })

  it('edits a justified line whose fragment sits after the gap on a turned page', async () => {
    const before = await rowFromTj('(NEW ) -400 (York)', '0.9994 0.0349 -0.0349 0.9994 300 100 Tm')
    const result = await applyTextEdits(before, [
      { pageIndex: 0, rect: [340, 97, 382, 118], oldText: 'York', newText: 'Yor', fontSize: 14 },
    ])
    expect(result.skipped).toHaveLength(0)
  })

  it('keeps the columns of a row drawn inside a form', async () => {
    const source = await PDFDocument.load(await rowFromTj('(Slot) -8000 (Slot)'))
    const doc = await PDFDocument.create()
    const [form] = await doc.embedPdf(source, [0])
    doc.addPage([595, 842]).drawPage(form!)
    const before = await doc.save({ useObjectStreams: false })
    const result = await applyTextEdits(before, [
      {
        pageIndex: 0,
        rect: [49, 697, 76, 711],
        oldText: 'Slot',
        newText: 'Sol',
        fontSize: 14,
      },
    ])
    expect(result.skipped).toHaveLength(1)
    expect(result.bytes).toBe(before)
  })

  it('refuses a slanted row rather than pulling its columns together', async () => {
    const before = await rowFromTj('(Slot) -8000 (Slot)', '0.707 0.707 -0.707 0.707 300 100 Tm')
    const result = await applyTextEdits(before, [
      {
        pageIndex: 0,
        rect: [288, 96, 322, 132],
        oldText: 'Slot',
        newText: 'Sol',
        fontSize: 14,
      },
    ])
    expect(result.skipped).toHaveLength(1)
    expect(result.bytes).toBe(before)
  })

  it('still reads the glyphs a paragraph of tight lines dropped', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([595, 842])
    const font = await doc.embedFont(StandardFonts.Helvetica)
    page.node.setFontDictionary(PDFName.of('F1'), font.ref)
    page.node.set(
      PDFName.of('Contents'),
      doc.context.register(
        doc.context.flateStream(
          'BT /F1 16 Tf 50 700 Td (Ordinary text) Tj 0 -18 Td (Tax \\(0%\\)) Tj ET',
        ),
      ),
    )
    const [probe] = await validateTextEdits(
      await doc.save({ useObjectStreams: false }),
      [
        {
          pageIndex: 0,
          rect: [49, 678, 160, 714],
          oldText: 'Ordinary text\nTax 0%',
          newText: 'Ordinary text\nTax 0%',
          fontSize: 16,
        },
      ],
      true,
    )
    expect(probe!.reason).toBeNull()
    expect(probe!.engineText).toContain('(0%)')
  })

  it('keeps narrow columns apart too', async () => {
    const before = await rowFromTj('(Slot ) -1300 (Slot)')
    const cellsBefore = cellStarts((await layout(before)).chars)
    expect(cellsBefore).toHaveLength(2)
    const result = await applyTextEdits(before, [
      {
        pageIndex: 0,
        rect: [49, 694, 80, 716],
        oldText: 'Slot',
        newText: 'Sol',
        fontSize: 14,
      },
    ])
    expect(result.skipped).toEqual([])
    const cellsAfter = cellStarts((await layout(result.bytes)).chars)
    expect(cellsAfter).toHaveLength(2)
    cellsAfter.forEach((x, i) => expect(x).toBeCloseTo(cellsBefore[i]!, 1))
  })

  it('keeps the other column in place when a space is typed before the gap', async () => {
    const before = await rowFromTj('(Slot ) -12500 (Slot)')
    const cellsBefore = cellStarts((await layout(before)).chars)
    const result = await applyTextEdits(before, [
      {
        pageIndex: 0,
        rect: [49, 694, 80, 716],
        oldText: 'Slot',
        newText: 'Sol',
        fontSize: 14,
      },
    ])
    expect(result.skipped).toEqual([])
    const after = await layout(result.bytes)
    expect(
      after.chars
        .map((c) => c.ch)
        .join('')
        .replace(/ /g, ''),
    ).toBe('SolSlot')
    const cellsAfter = cellStarts(after.chars)
    expect(cellsAfter).toHaveLength(2)
    cellsAfter.forEach((x, i) => expect(x).toBeCloseTo(cellsBefore[i]!, 1))
  })

  it('refuses a cell it cannot split off rather than pulling the columns together', async () => {
    const before = await rowFromTj('(Qty) -8000 (Total)', '0 1 -1 0 300 100 Tm')
    const result = await applyTextEdits(before, [
      {
        pageIndex: 0,
        rect: [288, 98, 304, 124],
        oldText: 'Qty',
        newText: 'Q',
        fontSize: 14,
      },
    ])
    expect(result.skipped).toHaveLength(1)
    expect(result.bytes).toBe(before)
  })

  it('moves a line whose box was widened to the left', async () => {
    const before = await rowFromTj('(Slot)', '100 700 Td')
    const result = await applyTextEdits(before, [
      {
        pageIndex: 0,
        rect: [70, 697, 126, 712],
        origin: [70, 700],
        oldText: 'Slot',
        newText: 'Slot',
        fontSize: 14,
      },
    ])
    expect(result.skipped).toEqual([])
    const after = await layout(result.bytes)
    expect(after.chars[0]!.x).toBeCloseTo(70, 0)
  })

  it('leaves a plain line (no gaps) rewritten as one object, as before', async () => {
    const before = await rowInOneObject(['Hello world'], 0)
    const result = await applyTextEdits(before, [
      {
        pageIndex: 0,
        rect: [80, 694, 140, 716],
        oldText: 'world',
        newText: 'there',
        fontSize: 14,
      },
    ])
    expect(result.skipped).toEqual([])
    const after = await layout(result.bytes)
    expect(after.chars.map((c) => c.ch).join('')).toBe('Hello there')
    expect(after.objects).toBe(1)
  })
})
