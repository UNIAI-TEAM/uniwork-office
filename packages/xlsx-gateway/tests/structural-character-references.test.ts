import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import { applyCellEditsToXlsx } from '../src/gateway/xlsx-gateway'
import {
  shiftChartReferences,
  shiftCrossSheetTableFormulas,
  shiftTablePart,
  type StructuralOp,
  type TableColumnInsertion,
} from '../src/gateway/xlsx-structure'

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'

/// Some producers write every non-ASCII letter as a number, decimal or hex.
const ITEM = 'M&#7863;t h&#xe0;ng'
const AMOUNT = 'S&#7889; l&#x1B0;&#x1EE3;ng'
const PRICE = '&#272;&#417;n gi&#xE1;'
const SHEET = 'S&#7889; li&#x1EC7;u'

/// Sheet "Số liệu" holds table Sales (A2:C5) and formulas that name its columns.
async function workbook(): Promise<Buffer> {
  const zip = new JSZip()
  const text = (ref: string, value: string) =>
    `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`
  const row = (r: number, amount: number, extra = '') =>
    `<row r="${r}">${text(`A${r}`, 'a')}<c r="B${r}"><v>${amount}</v></c><c r="C${r}"><v>5</v></c>${extra}</row>`
  const override = (part: string, type: string) =>
    `<Override PartName="/xl/${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`
  const relationship = (id: number, type: string, target: string) =>
    `<Relationship Id="rId${id}" Type="${REL}/${type}" Target="${target}"/>`
  const relationships = (body: string) =>
    `${XML}<Relationships xmlns="${PACKAGE}/relationships">${body}</Relationships>`
  zip.file(
    '[Content_Types].xml',
    `${XML}<Types xmlns="${PACKAGE}/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      override('workbook.xml', 'sheet.main') +
      override('worksheets/sheet1.xml', 'worksheet') +
      override('worksheets/sheet2.xml', 'worksheet') +
      override('tables/table1.xml', 'table') +
      '</Types>',
  )
  zip.file('_rels/.rels', relationships(relationship(1, 'officeDocument', 'xl/workbook.xml')))
  zip.file(
    'xl/workbook.xml',
    `${XML}<workbook ${MAIN} xmlns:r="${REL}"><sheets><sheet name="${SHEET}" sheetId="1" r:id="rId1"/><sheet name="Report" sheetId="2" r:id="rId2"/></sheets>` +
      `<definedNames><definedName name="Total">SUM('${SHEET}'!$B$3:$B$5)</definedName></definedNames></workbook>`,
  )
  zip.file(
    'xl/_rels/workbook.xml.rels',
    relationships(
      relationship(1, 'worksheet', 'worksheets/sheet1.xml') +
        relationship(2, 'worksheet', 'worksheets/sheet2.xml'),
    ),
  )
  zip.file(
    'xl/worksheets/sheet1.xml',
    `${XML}<worksheet ${MAIN} xmlns:r="${REL}"><sheetData>` +
      `<row r="2">${text('A2', ITEM)}${text('B2', AMOUNT)}${text('C2', PRICE)}</row>` +
      row(3, 1, `<c r="F3"><f>SUM(Sales[${AMOUNT}])</f><v>6</v></c>`) +
      row(4, 2, `<c r="F4"><f>IF(B3&gt;0,"&#272;&#7911; &amp; &quot;c&#xF3;&quot;","")</f></c>`) +
      row(5, 3) +
      '</sheetData>' +
      `<conditionalFormatting sqref="B3:B5"><cfRule type="expression" priority="1"><formula>B3="&#272;&#7911;"</formula></cfRule></conditionalFormatting>` +
      `<dataValidations count="1"><dataValidation type="list" sqref="A3:A5"><formula1>INDIRECT("Sales[${ITEM}]")</formula1></dataValidation></dataValidations>` +
      '<tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>',
  )
  zip.file(
    'xl/worksheets/_rels/sheet1.xml.rels',
    relationships(relationship(1, 'table', '../tables/table1.xml')),
  )
  zip.file(
    'xl/worksheets/sheet2.xml',
    `${XML}<worksheet ${MAIN}><sheetData><row r="1"><c r="A1"><f>SUM(Sales[${AMOUNT}])+'${SHEET}'!B5</f></c></row></sheetData>` +
      `<hyperlinks><hyperlink ref="A1" location="'${SHEET}'!B5"/></hyperlinks></worksheet>`,
  )
  zip.file(
    'xl/tables/table1.xml',
    `${XML}<table ${MAIN} id="1" name="Sales" displayName="Sales" ref="A2:C5"><autoFilter ref="A2:C5"/>` +
      `<tableColumns count="3"><tableColumn id="1" name="${ITEM}"/><tableColumn id="2" name="${AMOUNT}"/><tableColumn id="3" name="${PRICE}">` +
      `<calculatedColumnFormula>Sales[[#This Row],[${AMOUNT}]]*2+$B$3</calculatedColumnFormula></tableColumn></tableColumns></table>`,
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

function decoded(xml: string): string {
  return xml
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_match, decimal: string) => String.fromCodePoint(Number(decimal)))
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

/// Every part of the saved file; a letter's number that came out as plain text
/// shows as an escaped ampersand before a "#".
async function saved(op: StructuralOp): Promise<(path: string) => string> {
  const { buffer } = await applyCellEditsToXlsx(
    await workbook(),
    [],
    [{ sheetName: 'Số liệu', ops: [op] }],
  )
  const zip = await JSZip.loadAsync(buffer)
  const parts = new Map<string, string>()
  for (const path of Object.keys(zip.files)) {
    if (!path.endsWith('.xml')) continue
    const xml = await zip.file(path)!.async('text')
    expect(xml, path).not.toContain('&amp;#')
    parts.set(path, decoded(xml))
  }
  return (path) => parts.get(path)!
}

const SHEET1 = 'xl/worksheets/sheet1.xml'
const SHEET2 = 'xl/worksheets/sheet2.xml'
const TABLE = 'xl/tables/table1.xml'

describe('formulas whose letters the file writes as character references', () => {
  const cases: {
    name: string
    op: StructuralOp
    condition: string
    crossSheet: string
    total: string
    calculated: string
  }[] = [
    {
      name: 'inserted rows',
      op: { kind: 'insert-rows', index: 3, count: 1 },
      condition: 'B3',
      crossSheet: "'Số liệu'!B6",
      total: '$B$3:$B$6',
      calculated: '$B$3',
    },
    {
      name: 'deleted rows',
      op: { kind: 'remove-rows', index: 3, count: 1 },
      condition: 'B3',
      crossSheet: "'Số liệu'!B4",
      total: '$B$3:$B$4',
      calculated: '$B$3',
    },
    {
      name: 'inserted columns',
      op: { kind: 'insert-cols', index: 1, count: 1 },
      condition: 'C3',
      crossSheet: "'Số liệu'!C5",
      total: '$C$3:$C$5',
      calculated: '$C$3',
    },
    {
      name: 'deleted columns',
      op: { kind: 'remove-cols', index: 0, count: 1 },
      condition: 'A3',
      crossSheet: "'Số liệu'!A5",
      total: '$A$3:$A$5',
      calculated: '$A$3',
    },
  ]

  it.each(cases)('keep their text with $name', async (expected) => {
    const part = await saved(expected.op)
    const sheet = part(SHEET1)
    expect(sheet).toContain('<f>SUM(Sales[Số lượng])</f>')
    expect(sheet).toContain(`<formula>${expected.condition}="Đủ"</formula>`)
    if (expected.name !== 'deleted columns') {
      expect(sheet).toContain('<formula1>INDIRECT("Sales[Mặt hàng]")</formula1>')
    }
    if (expected.op.kind !== 'remove-rows') expect(sheet).toContain('"Đủ & "có""')
    const other = part(SHEET2)
    expect(other).toContain(`<f>SUM(Sales[Số lượng])+${expected.crossSheet}</f>`)
    expect(other).toContain(`location="${expected.crossSheet}"`)
    expect(part('xl/workbook.xml')).toContain(`>SUM('Số liệu'!${expected.total})</definedName>`)
    const table = part(TABLE)
    expect(table).toContain('name="Số lượng"')
    expect(table).toContain(`Sales[[#This Row],[Số lượng]]*2+${expected.calculated}`)
  })

  it('keep their text when rows move', async () => {
    const part = await saved({ kind: 'move-rows', index: 4, count: 1, before: 2 })
    expect(part(SHEET1)).toContain('<f>SUM(Sales[Số lượng])</f>')
    expect(part(SHEET2)).toContain('<f>SUM(Sales[Số lượng])+')
  })

  it.each(['insert-rows', 'remove-rows', 'insert-cols', 'remove-cols'] as const)(
    'keep their text in charts and tables of other sheets with %s',
    (kind) => {
      const ops: StructuralOp[] = [{ kind, index: 0, count: 1 }]
      const chart = shiftChartReferences(`<c:f>'${SHEET}'!$C$3:$C$5</c:f>`, 'Số liệu', ops)
      expect(chart).toMatch(/^<c:f>'Số liệu'!\$[BCD]\$[234]:\$[BCD]\$[456]<\/c:f>$/)
      const table = shiftCrossSheetTableFormulas(
        `<calculatedColumnFormula>'${SHEET}'!$C$3&amp;"${AMOUNT}"</calculatedColumnFormula>`,
        'Số liệu',
        ops,
      )
      expect(table).toMatch(/'Số liệu'!\$[BCD]\$[234]&amp;"Số lượng"/)
    },
  )

  it('do not give a new table column a name the table already has', () => {
    const insertions: TableColumnInsertion[] = []
    shiftTablePart(
      '<table id="1" name="T" displayName="T" ref="A1:B2"><tableColumns count="2">' +
        '<tableColumn id="1" name="&#67;olumn1"/><tableColumn id="2" name="b"/></tableColumns></table>',
      [{ kind: 'insert-cols', index: 1, count: 1 }],
      insertions,
    )
    expect(insertions[0]?.columns[0]?.name).toBe('Column2')
  })
})
