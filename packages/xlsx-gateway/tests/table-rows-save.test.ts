import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import { applyCellEditsToXlsx } from '../src/gateway/xlsx-gateway'
import type { StructuralOp } from '../src/gateway/xlsx-structure'
import { dropTableReferences } from '../src/gateway/xlsx-table-refs'

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'

/// Data!A1:C4 is table Sales (header, two data rows, totals); Report reads it.
async function workbook(columnFormula = 'Sales[[#This Row],[Amount]]*2'): Promise<Buffer> {
  const zip = new JSZip()
  const row = (r: number, cells: string) => `<row r="${r}">${cells}</row>`
  const text = (ref: string, value: string) =>
    `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`
  const double = '<f>Sales[[#This Row],[Amount]]*2</f>'
  zip.file(
    '[Content_Types].xml',
    `${XML}<Types xmlns="${PACKAGE}/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/tables/table1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>' +
      '</Types>',
  )
  zip.file(
    '_rels/.rels',
    `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  )
  zip.file(
    'xl/workbook.xml',
    `${XML}<workbook ${MAIN} xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="Report" sheetId="2" r:id="rId2"/></sheets>` +
      '<definedNames><definedName name="Amounts">Sales[Amount]</definedName></definedNames></workbook>',
  )
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
  )
  zip.file(
    'xl/worksheets/sheet1.xml',
    `${XML}<worksheet ${MAIN} xmlns:r="${REL}"><sheetData>` +
      row(1, text('A1', 'Item') + text('B1', 'Amount') + text('C1', 'Double')) +
      row(2, `${text('A2', 'a')}<c r="B2"><v>1</v></c><c r="C2">${double}</c>`) +
      row(3, `${text('A3', 'b')}<c r="B3"><v>2</v></c><c r="C3">${double}</c>`) +
      row(4, `${text('A4', 'Total')}<c r="B4"><f>SUBTOTAL(109,Sales[Amount])</f></c>`) +
      '</sheetData><tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>',
  )
  zip.file(
    'xl/worksheets/_rels/sheet1.xml.rels',
    `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/table" Target="../tables/table1.xml"/></Relationships>`,
  )
  zip.file(
    'xl/worksheets/sheet2.xml',
    `${XML}<worksheet ${MAIN}><sheetData><row r="1"><c r="A1"><f>SUM(sales[Amount])+COUNTA(Sales[Item])&amp;"Sales[Amount]"</f></c></row></sheetData></worksheet>`,
  )
  zip.file(
    'xl/tables/table1.xml',
    `${XML}<table ${MAIN} id="1" name="Sales" displayName="Sales" ref="A1:C4" totalsRowCount="1"><autoFilter ref="A1:C3"/>` +
      '<tableColumns count="3"><tableColumn id="1" name="Item" totalsRowLabel="Total"/><tableColumn id="2" name="Amount" totalsRowFunction="sum"/>' +
      `<tableColumn id="3" name="Double"><calculatedColumnFormula>${columnFormula}</calculatedColumnFormula></tableColumn></tableColumns></table>`,
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

async function save(ops: StructuralOp[], sheetName = 'Data', columnFormula?: string) {
  const file = await workbook(columnFormula)
  const { buffer } = await applyCellEditsToXlsx(file, [], [{ sheetName, ops }])
  const zip = await JSZip.loadAsync(buffer)
  return (path: string) => zip.file(path)?.async('text')
}

describe('undoing a row move an earlier save wrote', () => {
  const dropTotals = { kind: 'remove-rows', index: 3, count: 1 } as const
  async function tableAfter(saves: readonly StructuralOp[]): Promise<string | undefined> {
    let file = await workbook()
    for (const op of saves) {
      file = (await applyCellEditsToXlsx(file, [], [{ sheetName: 'Data', ops: [op] }])).buffer
    }
    return (await JSZip.loadAsync(file)).file('xl/tables/table1.xml')?.async('text')
  }
  const move = (index: number, before: number, undo?: number[]): StructuralOp => ({
    kind: 'move-rows',
    index,
    count: 1,
    before,
    ...(undo ? { undo } : {}),
  })

  it('takes the row that joined out again, with and without a totals row', async () => {
    expect(await tableAfter([dropTotals, move(3, 2)])).toContain('ref="A1:C4"')
    expect(await tableAfter([dropTotals, move(3, 2), move(2, 4, [0])])).toContain('ref="A1:C3"')
    expect(await tableAfter([move(4, 2)])).toContain('ref="A1:C5"')
    expect(await tableAfter([move(4, 2), move(2, 5, [0])])).toContain('ref="A1:C4"')
  })

  it('keeps the size when the last row had only moved up', async () => {
    const table = await tableAfter([dropTotals, move(2, 1), move(1, 3, [])])
    expect(table).toContain('ref="A1:C3"')
  })
})

describe('saving row and column deletes over a table', () => {
  it('drops the totals row and keeps the table', async () => {
    const read = await save([{ kind: 'remove-rows', index: 3, count: 1 }])
    expect(await read('xl/tables/table1.xml')).toContain('ref="A1:C3" totalsRowShown="0">')
  })

  it('drops the table with its rows and leaves no formula naming it', async () => {
    const read = await save([{ kind: 'remove-rows', index: 0, count: 4 }])
    expect(await read('xl/tables/table1.xml')).toBeUndefined()
    expect(await read('[Content_Types].xml')).not.toContain('/xl/tables/')
    expect(await read('xl/worksheets/_rels/sheet1.xml.rels')).not.toContain('tables/')
    expect(await read('xl/worksheets/sheet1.xml')).not.toContain('tablePart')
    expect(await read('xl/worksheets/sheet2.xml')).toContain(
      '<f>SUM(#REF!)+COUNTA(#REF!)&amp;"Sales[Amount]"</f>',
    )
    expect(await read('xl/workbook.xml')).toContain(
      '<definedName name="Amounts">#REF!</definedName>',
    )
  })

  it('turns references to a deleted column into #REF! and keeps the others', async () => {
    const read = await save([{ kind: 'remove-cols', index: 1, count: 1 }])
    expect(await read('xl/tables/table1.xml')).toContain(
      '<calculatedColumnFormula>#REF!*2</calculatedColumnFormula>',
    )
    expect(await read('xl/worksheets/sheet1.xml')).toContain('<f>#REF!*2</f>')
    expect(await read('xl/worksheets/sheet2.xml')).toContain('SUM(#REF!)+COUNTA(Sales[Item])')
  })

  it('moves the cell addresses in a column formula, whatever sheet they are on', async () => {
    const formula = 'Data!B2*Report!B2'
    const own = await save([{ kind: 'remove-cols', index: 0, count: 1 }], 'Data', formula)
    expect(await own('xl/tables/table1.xml')).toContain('>Data!A2*Report!B2<')
    const other = await save([{ kind: 'insert-rows', index: 0, count: 1 }], 'Report', formula)
    expect(await other('xl/tables/table1.xml')).toContain('>Data!B2*Report!B3<')
  })
})

describe('dropTableReferences', () => {
  const drop = (formula: string, columns: string[] | null) =>
    dropTableReferences(`<f>${formula}</f>`, [{ tableName: 'Tab', columns }]).slice(3, -4)

  it('leaves longer names, sheets, functions and text alone', () => {
    const formula = 'Table[A]+MyTab[A]+Tab.x+Tab!A1+Tab(1)+\'Tab\'!A1+"Tab"+Other[Tab]'
    expect(drop(formula, null)).toBe(formula)
    expect(drop('ROWS(Tab)+Tab[]+Tab[[#All],[A]:[B]]', null)).toBe('ROWS(#REF!)+#REF!+#REF!')
  })

  it('matches column names as Excel writes them', () => {
    expect(
      drop("Tab[a '[x']]+Tab[[#This Row],[B&amp;C]]+Tab[@D]+Tab[E]", ['A [x]', 'B&C', 'D']),
    ).toBe('#REF!+#REF!+#REF!+Tab[E]')
  })
})
