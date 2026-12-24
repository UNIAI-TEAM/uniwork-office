/**
 * Undoing a row delete or a row move that an earlier save wrote: the next save
 * must learn that it is an undo, or the table keeps the wrong size. The ops go
 * the whole way of a save request: its schema, the resolver, then the package.
 */
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import { applyCellEditsToXlsx } from '@genoffice/xlsx-gateway/gateway/xlsx-gateway'
import { workbookStructuralOpSchema, type WorkbookSaveRequest } from '../src/shared/desktop-api'
import { resolveSaveRequest } from '../src/shared/resolve-save-request'

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'
const PART = 'application/vnd.openxmlformats-officedocument.spreadsheetml'

/// Table Sales on A1:B4 (header, then rows; the last one is the totals row
/// when asked for), with one more row right below it.
async function workbook(totals: boolean): Promise<Buffer> {
  const zip = new JSZip()
  const rels = (...items: [string, string][]) =>
    `${XML}<Relationships xmlns="${PACKAGE}/relationships">` +
    items
      .map(([type, target], i) => {
        return `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${target}"/>`
      })
      .join('') +
    '</Relationships>'
  const text = (ref: string, value: string) =>
    `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`
  zip.file(
    '[Content_Types].xml',
    `${XML}<Types xmlns="${PACKAGE}/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      `<Override PartName="/xl/workbook.xml" ContentType="${PART}.sheet.main+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${PART}.worksheet+xml"/>` +
      `<Override PartName="/xl/tables/table1.xml" ContentType="${PART}.table+xml"/></Types>`,
  )
  zip.file('_rels/.rels', rels(['officeDocument', 'xl/workbook.xml']))
  zip.file(
    'xl/workbook.xml',
    `${XML}<workbook ${MAIN} xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  )
  zip.file('xl/_rels/workbook.xml.rels', rels(['worksheet', 'worksheets/sheet1.xml']))
  zip.file(
    'xl/worksheets/sheet1.xml',
    `${XML}<worksheet ${MAIN} xmlns:r="${REL}"><sheetData>` +
      [1, 2, 3, 4, 5]
        .map((r) => {
          const first = r === 1 ? 'Item' : `row ${r}`
          const second = r === 1 ? text('B1', 'Amount') : `<c r="B${r}"><v>${r}</v></c>`
          return `<row r="${r}">${text(`A${r}`, first)}${second}</row>`
        })
        .join('') +
      '</sheetData><tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>',
  )
  zip.file('xl/worksheets/_rels/sheet1.xml.rels', rels(['table', '../tables/table1.xml']))
  zip.file(
    'xl/tables/table1.xml',
    `${XML}<table ${MAIN} id="1" name="Sales" displayName="Sales" ref="A1:B4"${totals ? ' totalsRowCount="1"' : ' totalsRowShown="0"'}>` +
      `<autoFilter ref="A1:B${totals ? 3 : 4}"/><tableColumns count="2">` +
      '<tableColumn id="1" name="Item"/><tableColumn id="2" name="Amount"/></tableColumns></table>',
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

/// Saves after every op, as the user does between a change and its undo.
async function tableAreas(totals: boolean, ops: readonly object[]): Promise<string[]> {
  let file = await workbook(totals)
  const areas: string[] = []
  for (const op of ops) {
    const request = {
      edits: [],
      structuralOps: [workbookStructuralOpSchema.parse({ sheetId: 'id-data', ...op })],
      chartEdits: [],
      visualEdits: [],
      visualAdditions: [],
      tableAdditions: [],
      pivotAdditions: [],
      sheetOps: [],
      sheetOrder: ['id-data'],
      filterStates: [],
      hyperlinkEdits: [],
      cfStates: [],
      dvStates: [],
      pageSetupStates: [],
      noteStates: [],
      formulaValues: [],
      pivotCacheRefreshPaths: [],
      pivotRefreshUpdates: [],
      sheetProtections: [],
      sparklineAdditions: [],
      definedNamesState: null,
      themeState: null,
      workbookProtectionState: null,
      protectedRangeStates: [],
      redactionStates: null,
      slicerState: null,
      externalLinkOps: null,
    } as unknown as WorkbookSaveRequest
    const { edits, args } = resolveSaveRequest(new Map([['id-data', 'Data']]), request)
    file = (await applyCellEditsToXlsx(file, edits, args.structuralOps)).buffer
    const table = await (await JSZip.loadAsync(file)).file('xl/tables/table1.xml')!.async('text')
    areas.push(/<table\b[^>]*\bref="([^"]+)"/.exec(table)![1]!)
  }
  return areas
}

describe('an undo after a save', () => {
  it('gives the table its deleted last row back', async () => {
    expect(
      await tableAreas(false, [
        { kind: 'remove-rows', index: 3, count: 1 },
        { kind: 'insert-rows', index: 3, count: 1, undo: [0] },
      ]),
    ).toEqual(['A1:B3', 'A1:B4'])
  })

  it('takes a row that was moved into the table out again', async () => {
    expect(
      await tableAreas(false, [
        { kind: 'move-rows', index: 4, count: 1, before: 2 },
        { kind: 'move-rows', index: 2, count: 1, before: 5, undo: [0] },
      ]),
    ).toEqual(['A1:B5', 'A1:B4'])
  })

  it('takes it out past the totals row when the tables it joined are not known', async () => {
    expect(
      await tableAreas(true, [
        { kind: 'move-rows', index: 4, count: 1, before: 2 },
        { kind: 'move-rows', index: 2, count: 1, before: 5, undo: true },
      ]),
    ).toEqual(['A1:B5', 'A1:B4'])
  })
})
