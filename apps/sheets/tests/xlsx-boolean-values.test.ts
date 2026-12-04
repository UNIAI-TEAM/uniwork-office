import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import {
  applyCellEditsToXlsx,
  createBufferEntrySource,
  planCellEditsToXlsx,
  readBasicWorkbook,
  readSheetRows,
} from '@genoffice/xlsx-gateway/gateway/xlsx-gateway'
import { buildEditFixture } from './fixture-builder'

describe('OOXML boolean values', () => {
  it('keeps boolean values numeric when creating pivot cache records', async () => {
    const zip = await JSZip.loadAsync(await buildEditFixture())
    zip.file(
      'xl/worksheets/sheet1.xml',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Week</t></is></c><c r="B1" t="inlineStr"><is><t>Approved</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>Week 1</t></is></c><c r="B2" t="b"><v>true</v></c></row>' +
        '<row r="3"><c r="A3" t="inlineStr"><is><t>Week 2</t></is></c><c r="B3" t="b"><v>false</v></c></row>' +
        '</sheetData></worksheet>',
    )
    const source = await createBufferEntrySource(await zip.generateAsync({ type: 'nodebuffer' }))
    const plan = await planCellEditsToXlsx(
      source,
      [],
      [],
      [],
      undefined,
      [],
      [],
      [],
      [],
      [],
      null,
      [],
      [],
      [],
      [],
      [
        {
          sheetName: 'Data',
          sourceSheetName: 'Data',
          name: 'ApprovalCount',
          sourceArea: { startRow: 0, endRow: 2, startColumn: 0, endColumn: 1 },
          location: { startRow: 0, endRow: 3, startColumn: 3, endColumn: 4 },
          fieldNames: ['Week', 'Approved'],
          rowFieldIndices: [0],
          rowItems: ['Week 1', 'Week 2'],
          values: [{ fieldIndex: 1, agg: 'sum' }],
        },
      ],
    )
    expect(plan.added.get('xl/pivotCache/pivotCacheRecords1.xml')).toContain(
      '<r><x v="0"/><n v="1"/></r><r><x v="1"/><n v="0"/></r>',
    )
  })
  it('reads true/false words and numeric forms and preserves them through an ordinary edit', async () => {
    const zip = await JSZip.loadAsync(await buildEditFixture())
    zip.file(
      'xl/worksheets/sheet1.xml',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
        '<row r="1"><c r="A1" t="b"><v>true</v></c><c r="B1" t="b"><v>false</v></c>' +
        '<c r="C1" t="b"><v>1</v></c><c r="D1" t="b"><v>0</v></c>' +
        '<c r="E1" t="b"><v> TRUE </v></c><c r="F1" t="b"><v> FALSE </v></c></row>' +
        '</sheetData></worksheet>',
    )
    const source = await zip.generateAsync({ type: 'nodebuffer' })
    const check = async (bytes: Buffer) => {
      const book = await readBasicWorkbook(bytes)
      const cells = book.snapshot.sheets[0]!.cells
      expect(['A1', 'B1', 'C1', 'D1', 'E1', 'F1'].map((address) => cells[address]?.value)).toEqual([
        true,
        false,
        true,
        false,
        true,
        false,
      ])
      expect((await readSheetRows(bytes, 'Data'))[0]?.slice(0, 6)).toEqual([
        'TRUE',
        'FALSE',
        'TRUE',
        'FALSE',
        'TRUE',
        'FALSE',
      ])
    }
    await check(source)
    const saved = await applyCellEditsToXlsx(source, [
      { sheetName: 'Data', row: 1, column: 0, writeValue: true, cell: { value: 'Approved' } },
    ])
    await check(saved.buffer)
    expect((await readSheetRows(saved.buffer, 'Data'))[1]?.[0]).toBe('Approved')
  })
})
