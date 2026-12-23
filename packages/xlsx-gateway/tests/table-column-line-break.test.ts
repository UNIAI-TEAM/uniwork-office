import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import {
  assembleWithJsZip,
  createBufferEntrySource,
  planCellEditsToXlsx,
  readSheetRows,
  type SheetTableAddition,
  type SheetTableEdit,
} from '../src/gateway/xlsx-gateway'

/// tableColumn@name is an ST_Xstring (ECMA-376 Part 1, 22.9.2.19): a raw line
/// break in the attribute is read back as a space, so the column would no
/// longer spell its header cell. Excel stores the break as `_x000a_`.

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const TABLE = 'xl/tables/table1.xml'

/// Headers in A1:C1 ("Tên⏎hàng", "Giá", "Số⏎lượng") over two data rows.
async function workbook(table?: { ref: string; attributes?: string; columns: string[] }) {
  const zip = new JSZip()
  const part = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  zip.file(
    '[Content_Types].xml',
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      `<Override PartName="/xl/workbook.xml" ContentType="${part}.sheet.main+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${part}.worksheet+xml"/>` +
      (table ? `<Override PartName="/${TABLE}" ContentType="${part}.table+xml"/>` : '') +
      '</Types>',
  )
  zip.file(
    '_rels/.rels',
    `${HEAD}<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  )
  zip.file(
    'xl/workbook.xml',
    `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  )
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `${HEAD}<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  )
  const header = (ref: string, value: string): string =>
    `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${value}</t></is></c>`
  zip.file(
    'xl/worksheets/sheet1.xml',
    `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetData>` +
      `<row r="1">${header('A1', 'Tên\nhàng')}${header('B1', 'Giá')}${header('C1', 'Số\nlượng')}</row>` +
      '<row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>2</v></c><c r="C2"><v>3</v></c></row>' +
      '<row r="3"><c r="A3"><v>4</v></c><c r="B3"><v>5</v></c><c r="C3"><v>6</v></c></row>' +
      '</sheetData>' +
      (table ? '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>' : '') +
      '</worksheet>',
  )
  if (table) {
    zip.file(
      'xl/worksheets/_rels/sheet1.xml.rels',
      `${HEAD}<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/table" Target="../tables/table1.xml"/></Relationships>`,
    )
    zip.file(
      TABLE,
      `${HEAD}<table xmlns="${MAIN}" id="1" name="Table1" displayName="Table1" ref="${table.ref}"${table.attributes ?? ''} totalsRowShown="0">` +
        `<tableColumns count="${table.columns.length}">` +
        table.columns.map((name, i) => `<tableColumn id="${i + 1}" name="${name}"/>`).join('') +
        '</tableColumns><tableStyleInfo name="TableStyleMedium2" showRowStripes="1"/></table>',
    )
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

interface Save {
  structuralOps?: Parameters<typeof planCellEditsToXlsx>[2]
  edits?: Parameters<typeof planCellEditsToXlsx>[1]
  additions?: SheetTableAddition[]
  tableEdits?: SheetTableEdit[]
}

async function save(source: Buffer, request: Save) {
  const args: unknown[] = [await createBufferEntrySource(source)]
  while (args.length < 27) args.push(args.length === 10 ? null : [])
  args[1] = request.edits ?? []
  args[2] = request.structuralOps ?? []
  args[4] = undefined
  args[14] = request.additions ?? []
  args[21] = null
  args[22] = null
  args[26] = request.tableEdits ?? []
  const plan = await planCellEditsToXlsx(...(args as Parameters<typeof planCellEditsToXlsx>))
  const { buffer } = await assembleWithJsZip(source, plan)
  const tableXml = await (await createBufferEntrySource(buffer)).readText(TABLE)
  return {
    names: [...tableXml.matchAll(/<tableColumn\b[^>]*?\bname="([^"]*)"/g)].map((m) => m[1]),
    header: (await readSheetRows(buffer))[0],
  }
}

describe('table columns whose header has a line break', () => {
  it('stores the break as Excel does in a new table', async () => {
    const saved = await save(await workbook(), {
      additions: [
        {
          sheetName: 'Data',
          area: { startRow: 0, startColumn: 0, endRow: 2, endColumn: 2 },
          name: 'Hang',
          columnNames: ['Tên\nhàng', 'Giá', 'Số\nlượng'],
          bandedRows: true,
        },
      ],
    })
    expect(saved.header).toEqual(['Tên\nhàng', 'Giá', 'Số\nlượng'])
    expect(saved.names).toEqual(['Tên_x000a_hàng', 'Giá', 'Số_x000a_lượng'])
  })

  it('keeps the name Excel wrote, and matches the new column, when a table is resized', async () => {
    const saved = await save(await workbook({ ref: 'A1:B3', columns: ['Tên_x000a_hàng', 'Giá'] }), {
      tableEdits: [
        {
          sheetName: 'Data',
          tableName: 'Table1',
          area: { startRow: 0, startColumn: 0, endRow: 2, endColumn: 2 },
          columnNames: ['Tên\nhàng', 'Giá', 'Số\nlượng'],
        },
      ],
    })
    expect(saved.names).toEqual(['Tên_x000a_hàng', 'Giá', 'Số_x000a_lượng'])
  })

  it('escapes a header that spells an escape itself, as its cell does', async () => {
    const saved = await save(await workbook(), {
      additions: [
        {
          sheetName: 'Data',
          area: { startRow: 0, startColumn: 0, endRow: 2, endColumn: 0 },
          name: 'Hang',
          columnNames: ['a_x000a_b'],
          bandedRows: true,
        },
      ],
    })
    expect(saved.names).toEqual(['a_x005F_x000a_b'])
  })

  it('keeps the stored names of a table without a header row', async () => {
    // The app reads these names from the part undecoded and sends them back.
    const saved = await save(
      await workbook({
        ref: 'A2:B3',
        attributes: ' headerRowCount="0"',
        columns: ['Tên_x000a_hàng', 'Giá'],
      }),
      {
        tableEdits: [
          {
            sheetName: 'Data',
            tableName: 'Table1',
            area: { startRow: 1, startColumn: 0, endRow: 2, endColumn: 2 },
            columnNames: ['Tên_x000a_hàng', 'Giá', 'Column3'],
          },
        ],
      },
    )
    expect(saved.names).toEqual(['Tên_x000a_hàng', 'Giá', 'Column3'])
  })

  it('names a column inserted in a table after its two-line header, and keeps it unique', async () => {
    const source = await workbook({
      ref: 'A1:C3',
      columns: ['Tên_x000a_hàng', 'Giá', 'Số_x000a_lượng'],
    })
    const insert = (value: string): Save => ({
      structuralOps: [{ sheetName: 'Data', ops: [{ kind: 'insert-cols', index: 1, count: 1 }] }],
      edits: [{ sheetName: 'Data', row: 0, column: 1, writeValue: true, cell: { value } }],
    })
    expect((await save(source, insert('Ghi\nchú'))).names).toEqual([
      'Tên_x000a_hàng',
      'Ghi_x000a_chú',
      'Giá',
      'Số_x000a_lượng',
    ])
    const repeated = await save(source, insert('Tên\nhàng'))
    expect(repeated.names[1]).toBe('Tên_x000a_hàng2')
    expect(repeated.header?.[1]).toBe('Tên\nhàng2')
  })
})
