import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import type { SheetFilterState } from '../src/gateway/xlsx-filter'
import {
  assembleWithJsZip,
  createBufferEntrySource,
  planCellEditsToXlsx,
  type SheetTableEdit,
} from '../src/gateway/xlsx-gateway'
import type { StructuralOp } from '../src/gateway/xlsx-structure'

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'

/// Data!A1:C4 is table Sales; column D and rows 5 to 8 hold cells beside it.
async function workbook(extra = ''): Promise<Buffer> {
  const zip = new JSZip()
  const relationships = (body: string) =>
    `${XML}<Relationships xmlns="${PACKAGE}/relationships">${body}</Relationships>`
  const relationship = (type: string, target: string) =>
    `<Relationship Id="rId1" Type="${REL}/${type}" Target="${target}"/>`
  const text = (ref: string, value: string) =>
    `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`
  zip.file(
    '[Content_Types].xml',
    `${XML}<Types xmlns="${PACKAGE}/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/tables/table1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>' +
      '</Types>',
  )
  zip.file('_rels/.rels', relationships(relationship('officeDocument', 'xl/workbook.xml')))
  zip.file(
    'xl/workbook.xml',
    `${XML}<workbook ${MAIN} xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  )
  zip.file(
    'xl/_rels/workbook.xml.rels',
    relationships(relationship('worksheet', 'worksheets/sheet1.xml')),
  )
  const rows = [2, 3, 4, 5, 6, 7, 8].map(
    (r) =>
      `<row r="${r}">${text(`A${r}`, `item ${r}`)}<c r="B${r}"><v>${r}</v></c><c r="C${r}"><v>5</v></c><c r="D${r}"><v>9</v></c></row>`,
  )
  zip.file(
    'xl/worksheets/sheet1.xml',
    `${XML}<worksheet ${MAIN} xmlns:r="${REL}"><sheetData>` +
      `<row r="1">${text('A1', 'Item')}${text('B1', 'Amount')}${text('C1', 'Price')}${text('D1', 'Sum')}</row>` +
      `${rows.join('')}</sheetData>${extra}<tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>`,
  )
  zip.file(
    'xl/worksheets/_rels/sheet1.xml.rels',
    relationships(relationship('table', '../tables/table1.xml')),
  )
  zip.file(
    'xl/tables/table1.xml',
    `${XML}<table ${MAIN} id="1" name="Sales" displayName="Sales" ref="A1:C4"><autoFilter ref="A1:C4"/>` +
      '<tableColumns count="3"><tableColumn id="1" name="Item"/><tableColumn id="2" name="Amount"/><tableColumn id="3" name="Price"/></tableColumns>' +
      '<tableStyleInfo name="TableStyleMedium2" showRowStripes="1"/></table>',
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

type Resize = NonNullable<SheetTableEdit['resizes']>[number]
const NAMES = ['Item', 'Amount', 'Price', 'Sum']
const to = (
  after: number,
  endRow: number,
  endColumn: number,
  extra: Partial<Resize> = {},
): Resize => ({
  after,
  area: { startRow: 0, startColumn: 0, endRow, endColumn },
  columnNames: NAMES.slice(0, endColumn + 1),
  ...extra,
})

type SaveArgs = Parameters<typeof planCellEditsToXlsx>

async function write(
  source: Buffer,
  ops: StructuralOp[],
  tableEdits: SheetTableEdit[],
  filterStates: SheetFilterState[] = [],
  copy = false,
): Promise<JSZip> {
  const args: unknown[] = [await createBufferEntrySource(source)]
  while (args.length < 27) args.push(args.length === 10 ? null : [])
  args[2] = [{ sheetName: copy ? 'Copy' : 'Data', ops }]
  args[4] = copy
    ? {
        renames: [],
        additions: [{ name: 'Copy', sourceSheetName: 'Data' }],
        removals: [],
        order: ['Data', 'Copy'],
      }
    : undefined
  args[5] = filterStates
  args[21] = null
  args[22] = null
  args[26] = tableEdits
  const plan = await planCellEditsToXlsx(...(args as SaveArgs))
  return JSZip.loadAsync((await assembleWithJsZip(source, plan)).buffer)
}

async function save(
  ops: StructuralOp[],
  resizes: Resize[],
  options: {
    filter?: SheetFilterState['filter']
    edit?: Partial<SheetTableEdit>
    sheet?: string
  } = {},
) {
  const { filter, edit, sheet } = options
  const visibilityRange = filter?.range ?? { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 }
  const zip = await write(
    await workbook(sheet),
    ops,
    [{ sheetName: 'Data', tableName: 'Sales', resizes, ...edit }],
    filter ? [{ sheetName: 'Data', filter, hiddenRows: [], visibilityRange }] : [],
  )
  const table = (await zip.file('xl/tables/table1.xml')?.async('text')) ?? null
  return {
    table,
    sheet: await zip.file('xl/worksheets/sheet1.xml')!.async('text'),
    refs: table && [...table.matchAll(/\sref="([^"]+)"/g)].map((match) => match[1]),
    names: table && [...table.matchAll(/<tableColumn\b[^>]*\sname="([^"]+)"/g)].map((m) => m[1]),
  }
}

const insertRow: StructuralOp = { kind: 'insert-rows', index: 2, count: 1 }

describe('a table resized before or between row and column changes', () => {
  it.each([
    ['a row inserted', insertRow, 'A1:D6', NAMES],
    ['a row deleted', { kind: 'remove-rows', index: 2, count: 1 }, 'A1:D4', NAMES],
    ['rows inserted above', { kind: 'insert-rows', index: 0, count: 2 }, 'A3:D7', NAMES],
    [
      'a column inserted',
      { kind: 'insert-cols', index: 1, count: 1 },
      'A1:E5',
      ['Item', 'Column1', 'Amount', 'Price', 'Sum'],
    ],
    [
      'a column deleted',
      { kind: 'remove-cols', index: 1, count: 1 },
      'A1:C5',
      ['Item', 'Price', 'Sum'],
    ],
  ] as [string, StructuralOp, string, string[]][])(
    'moves with %s',
    async (_name, op, ref, names) => {
      const saved = await save([op], [to(0, 4, 3)])
      expect(saved.refs).toEqual([ref, ref])
      expect(saved.names).toEqual(names)
    },
  )

  it('takes the filter of its new size in the same save', async () => {
    const range = { startRow: 0, startColumn: 0, endRow: 5, endColumn: 3 }
    const saved = await save([insertRow], [to(0, 4, 3)], { filter: { range, columns: [] } })
    expect(saved.refs).toEqual(['A1:D6', 'A1:D6'])
    expect(saved.sheet).not.toContain('<autoFilter')
  })

  it('counts from the change it was made after', async () => {
    expect((await save([insertRow], [to(1, 5, 3)])).refs).toEqual(['A1:D6', 'A1:D6'])
    expect((await save([insertRow, insertRow], [to(1, 5, 3)])).refs).toEqual(['A1:D7', 'A1:D7'])
  })

  it('may lose rows, columns and places the file has it at', async () => {
    const dataGone = { kind: 'remove-rows', index: 1, count: 3 } as const
    expect((await save([dataGone], [to(0, 7, 2)])).refs).toEqual(['A1:C5', 'A1:C5'])
    const columnsGone = { kind: 'remove-cols', index: 0, count: 3 } as const
    const saved = await save([columnsGone], [to(0, 3, 3)])
    expect(saved.refs).toEqual(['A1:A4', 'A1:A4'])
    expect(saved.names).toEqual(['Sum'])
    const moved = { kind: 'move-rows', index: 1, count: 1, before: 7 } as const
    expect((await save([moved], [to(0, 7, 2)])).refs).toEqual(['A1:C8', 'A1:C8'])
  })

  it('may be resized twice with changes between', async () => {
    const steps = [to(0, 7, 2), to(1, 3, 3)]
    const saved = await save([{ kind: 'remove-rows', index: 1, count: 3 }, insertRow], steps)
    expect(saved.refs).toEqual(['A1:D5', 'A1:D5'])
  })

  it('keeps a totals row turned on before the change', async () => {
    const totals = to(0, 4, 2, { totalsRow: true })
    const saved = await save([insertRow], [totals])
    expect(saved.refs).toEqual(['A1:C6', 'A1:C5'])
    expect(saved.table).toContain('totalsRowCount="1"')
  })

  it('names an inserted column after its header cell, not twice', async () => {
    const between = to(1, 3, 3, { columnNames: ['Item', 'Note', 'Amount', 'Price'] })
    const header = '<c r="B1" t="inlineStr"><is><t>Note</t></is></c>'
    const saved = await save([{ kind: 'insert-cols', index: 1, count: 1 }], [between])
    expect(saved.names).toEqual(['Item', 'Note', 'Amount', 'Price'])
    expect(saved.sheet).toContain(header.replace(/<.*<t>|<\/t>.*/g, ''))
  })

  it('goes when all of it is deleted', async () => {
    const saved = await save([{ kind: 'remove-rows', index: 0, count: 6 }], [to(0, 4, 3)])
    expect(saved.table).toBeNull()
    expect(saved.sheet).not.toContain('tablePart')
  })

  it('does not hold back rows once it is a plain range', async () => {
    const saved = await save(
      [{ kind: 'remove-rows', index: 1, count: 3 }],
      [{ after: 0, remove: true }],
      { edit: { remove: true } },
    )
    expect(saved.table).toBeNull()
  })

  it('still refuses merged cells and a new overlap with the sheet filter', async () => {
    await expect(
      save([insertRow], [to(0, 4, 3)], {
        sheet: '<mergeCells count="1"><mergeCell ref="D4:D5"/></mergeCells>',
      }),
    ).rejects.toThrow('merged cells')
    await expect(
      save([insertRow], [to(0, 4, 3)], { sheet: '<autoFilter ref="D1:D4"/>' }),
    ).rejects.toThrow('auto-filter')
  })

  it.each([
    ['with rows inserted after it', [insertRow], { resizes: [to(0, 4, 3)] }, 'A1:D6'],
    ['alone', [], { area: to(0, 4, 3).area, columnNames: NAMES }, 'A1:D5'],
  ] as [string, StructuralOp[], Partial<SheetTableEdit>, string][])(
    'is saved in a copied sheet %s',
    async (_name, ops, edit, ref) => {
      const edits = [{ sheetName: 'Copy', tableName: 'sales', ...edit }]
      const zip = await write(await workbook(), ops, edits, [], true)
      expect(await zip.file('xl/tables/table1.xml')!.async('text')).toContain('ref="A1:C4"')
      const copy = await zip.file('xl/tables/table2.xml')!.async('text')
      expect(copy).toContain(`displayName="Sales_2" ref="${ref}"`)
    },
  )

  it('is saved together with a new column width', async () => {
    const width = { kind: 'set-col-size', start: 0, end: 0, size: 20 } as const
    const { area, columnNames } = to(0, 4, 3)
    const zip = await write(
      await workbook(),
      [width],
      [{ sheetName: 'Data', tableName: 'Sales', area, columnNames }],
    )
    expect(await zip.file('xl/tables/table1.xml')!.async('text')).toContain('ref="A1:D5"')
  })
})
