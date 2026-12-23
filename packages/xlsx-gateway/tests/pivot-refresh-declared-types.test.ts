import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import {
  assembleWithJsZip,
  createBufferEntrySource,
  planCellEditsToXlsx,
  type CellEdit,
} from '../src/gateway/xlsx-gateway'
import { parsePivotDefinition } from '../src/gateway/xlsx-pivot'

/// Excel declares the types and the limits of a value column on its cache
/// field. A Refresh and Save that rewrites the records under an old
/// declaration leaves a file whose two halves contradict each other.

const CACHE = 'xl/pivotCache/pivotCacheDefinition1.xml'
const RECORDS = 'xl/pivotCache/pivotCacheRecords1.xml'
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

const text = (ref: string, value: string): string =>
  `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`
const rels = (...targets: readonly (readonly [string, string])[]): string =>
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  targets
    .map(
      ([type, target], index) =>
        `<Relationship Id="rId${index + 1}" Type="${REL}/${type}" Target="${target}"/>`,
    )
    .join('') +
  '</Relationships>'

const RECORDS_XML =
  `${HEAD}<pivotCacheRecords xmlns="${MAIN}" xmlns:r="${REL}" count="3">` +
  '<r><x v="0"/><n v="10"/></r><r><x v="1"/><n v="40"/></r><r><x v="0"/><n v="20"/></r>' +
  '</pivotCacheRecords>'

/// Source A1:B4, pivot F1:G4 on the same sheet, parts spelled the way
/// Excel 2007-2013 spells them (no mc:Ignorable on the records root).
async function workbook(amountItems: string): Promise<Buffer> {
  const zip = new JSZip()
  const part = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  zip.file(
    '[Content_Types].xml',
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      `<Override PartName="/xl/workbook.xml" ContentType="${part}.sheet.main+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${part}.worksheet+xml"/>` +
      `<Override PartName="/xl/pivotTables/pivotTable1.xml" ContentType="${part}.pivotTable+xml"/>` +
      `<Override PartName="/${CACHE}" ContentType="${part}.pivotCacheDefinition+xml"/>` +
      `<Override PartName="/${RECORDS}" ContentType="${part}.pivotCacheRecords+xml"/></Types>`,
  )
  zip.file('_rels/.rels', rels(['officeDocument', 'xl/workbook.xml']))
  zip.file(
    'xl/workbook.xml',
    `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets>` +
      '<pivotCaches><pivotCache cacheId="1" r:id="rId2"/></pivotCaches></workbook>',
  )
  zip.file(
    'xl/_rels/workbook.xml.rels',
    rels(
      ['worksheet', 'worksheets/sheet1.xml'],
      ['pivotCacheDefinition', 'pivotCache/pivotCacheDefinition1.xml'],
    ),
  )
  zip.file(
    'xl/worksheets/sheet1.xml',
    `${HEAD}<worksheet xmlns="${MAIN}"><sheetData>` +
      `<row r="1">${text('A1', 'Region')}${text('B1', 'Amount')}${text('F1', 'Row Labels')}${text('G1', 'Sum of Amount')}</row>` +
      `<row r="2">${text('A2', 'East')}<c r="B2"><v>10</v></c>${text('F2', 'East')}<c r="G2"><v>30</v></c></row>` +
      `<row r="3">${text('A3', 'West')}<c r="B3"><v>40</v></c>${text('F3', 'West')}<c r="G3"><v>40</v></c></row>` +
      `<row r="4">${text('A4', 'East')}<c r="B4"><v>20</v></c>${text('F4', 'Grand Total')}<c r="G4"><v>70</v></c></row>` +
      '</sheetData></worksheet>',
  )
  zip.file(
    'xl/worksheets/_rels/sheet1.xml.rels',
    rels(['pivotTable', '../pivotTables/pivotTable1.xml']),
  )
  zip.file(
    'xl/pivotTables/pivotTable1.xml',
    `${HEAD}<pivotTableDefinition xmlns="${MAIN}" name="PivotTable1" cacheId="1" dataCaption="Values">` +
      '<location ref="F1:G4" firstHeaderRow="1" firstDataRow="1" firstDataCol="1"/>' +
      '<pivotFields count="2"><pivotField axis="axisRow" showAll="0"><items count="3"><item x="0"/><item x="1"/><item t="default"/></items></pivotField>' +
      '<pivotField dataField="1" showAll="0"/></pivotFields>' +
      '<rowFields count="1"><field x="0"/></rowFields>' +
      '<rowItems count="3"><i><x/></i><i><x v="1"/></i><i t="grand"><x/></i></rowItems>' +
      '<colItems count="1"><i/></colItems>' +
      '<dataFields count="1"><dataField name="Sum of Amount" fld="1" baseField="0" baseItem="0"/></dataFields>' +
      '</pivotTableDefinition>',
  )
  zip.file(
    'xl/pivotTables/_rels/pivotTable1.xml.rels',
    rels(['pivotCacheDefinition', '../pivotCache/pivotCacheDefinition1.xml']),
  )
  zip.file(
    CACHE,
    `${HEAD}<pivotCacheDefinition xmlns="${MAIN}" xmlns:r="${REL}" r:id="rId1" recordCount="3">` +
      '<cacheSource type="worksheet"><worksheetSource ref="A1:B4" sheet="Data"/></cacheSource>' +
      '<cacheFields count="2"><cacheField name="Region" numFmtId="0"><sharedItems count="2"><s v="East"/><s v="West"/></sharedItems></cacheField>' +
      `<cacheField name="Amount" numFmtId="0">${amountItems}</cacheField></cacheFields></pivotCacheDefinition>`,
  )
  zip.file(
    'xl/pivotCache/_rels/pivotCacheDefinition1.xml.rels',
    rels(['pivotCacheRecords', 'pivotCacheRecords1.xml']),
  )
  zip.file(RECORDS, RECORDS_XML)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

/// The save the app sends after an edit and a pivot Refresh: the source cell,
/// the recomputed output cells, and the cache to refresh.
async function saveRefreshed(
  source: Buffer,
  cells: readonly (readonly [number, number, number | string | null])[],
  newOutputRef?: string,
) {
  const edits = cells.map(([row, column, value]): CellEdit => ({
    sheetName: 'Data',
    row,
    column,
    writeValue: true,
    cell: { value },
  }))
  const args: unknown[] = [await createBufferEntrySource(source), edits]
  while (args.length < 16) args.push(args.length === 10 ? null : [])
  args[4] = undefined
  args.push([CACHE])
  if (newOutputRef) args.push([{ cachePath: CACHE, sheetName: 'Data', newOutputRef }])
  const plan = await planCellEditsToXlsx(...(args as Parameters<typeof planCellEditsToXlsx>))
  return createBufferEntrySource((await assembleWithJsZip(source, plan)).buffer)
}

describe('refreshing a pivot whose value column declares its types', () => {
  const declared =
    '<sharedItems containsSemiMixedTypes="0" containsString="0" containsNumber="1" containsInteger="1" minValue="10" maxValue="40"/>'

  it.each([
    ['a fraction', 12.5, 32.5, 72.5],
    ['a cleared cell', null, 20, 60],
    ['a number above the declared maximum', 90, 110, 150],
  ])('keeps the cache as Excel wrote it for %s', async (_, amount, east, total) => {
    const saved = await saveRefreshed(await workbook(declared), [
      [1, 1, amount],
      [1, 6, east],
      [3, 6, total],
    ])
    expect(await saved.readText(CACHE)).toContain(declared)
    expect(await saved.readText(RECORDS)).toBe(RECORDS_XML)
    // Excel rebuilds both halves together from the saved cells on open.
    expect(await saved.readText(CACHE)).toContain('refreshOnLoad="1"')
  })

  /// A4 moves from East to a new region, so the pivot grows by one row.
  const newRegion = (amount: number): [number, number, number | string | null][] => [
    [3, 0, 'North'],
    [3, 1, amount],
    [1, 6, 10],
    [3, 5, 'North'],
    [3, 6, amount],
    [4, 5, 'Grand Total'],
    [4, 6, 50 + amount],
  ]
  const readPivot = async (saved: Awaited<ReturnType<typeof saveRefreshed>>) =>
    parsePivotDefinition(
      await saved.readText('xl/pivotTables/pivotTable1.xml'),
      await saved.readText(CACHE),
    )

  it('adds a new region to the members when the declared amounts did not change', async () => {
    const saved = await saveRefreshed(await workbook(declared), newRegion(20), 'F1:G5')
    const pivot = await readPivot(saved)
    expect(pivot.fields[0]?.sharedItems).toEqual(['East', 'West', 'North'])
    expect(pivot.fieldItems[0]?.map((item) => item.x)).toEqual([0, 1, 2])
    expect(await saved.readText(CACHE)).toContain(declared)
    expect(await saved.readText(RECORDS)).toContain(
      '<r><x v="0"/><n v="10"/></r><r><x v="1"/><n v="40"/></r><r><x v="2"/><n v="20"/></r>',
    )
  })

  /// A slicer on Region, connected to the pivot through the cache's x14 id.
  async function withSlicer(items: string): Promise<Buffer> {
    const zip = await JSZip.loadAsync(await workbook(declared))
    const cache = await zip.file(CACHE)!.async('string')
    zip.file(
      CACHE,
      cache.replace(
        '</pivotCacheDefinition>',
        '<extLst><ext uri="{725AE2AE-9491-48be-B2B4-4EB974FC3084}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main">' +
          '<x14:pivotCacheDefinition pivotCacheId="77"/></ext></extLst></pivotCacheDefinition>',
      ),
    )
    const slicer = (source: string, id: number, list: string) =>
      `${HEAD}<slicerCacheDefinition xmlns="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" name="Slicer_${source}" sourceName="${source}">` +
      '<pivotTables><pivotTable tabId="1" name="PivotTable1"/></pivotTables>' +
      `<data><tabular pivotCacheId="${id}">${list}</tabular></data></slicerCacheDefinition>`
    zip.file('xl/slicerCaches/slicerCache1.xml', slicer('Region', 77, items))
    zip.file('xl/slicerCaches/slicerCache2.xml', slicer('Region', 78, items))
    return zip.generateAsync({ type: 'nodebuffer' })
  }

  it('adds the new region to a slicer that filters nothing', async () => {
    const items = '<items count="2"><i x="1" s="1"/><i x="0" s="1"/></items>'
    const saved = await saveRefreshed(await withSlicer(items), newRegion(20), 'F1:G5')
    expect(await saved.readText('xl/slicerCaches/slicerCache1.xml')).toContain(
      '<items count="3"><i x="1" s="1"/><i x="0" s="1"/><i x="2" s="1"/></items>',
    )
    // another pivot cache's slicer has nothing to do with this refresh
    expect(await saved.readText('xl/slicerCaches/slicerCache2.xml')).toContain(items)
  })

  it('leaves the slicer alone when the members stay as they were', async () => {
    const items = '<items count="2"><i x="0" s="1"/><i x="1" s="1"/></items>'
    const saved = await saveRefreshed(await withSlicer(items), newRegion(12.5), 'F1:G5')
    expect(await saved.readText('xl/slicerCaches/slicerCache1.xml')).toContain(items)
  })

  it('keeps members and records together when an amount changed as well', async () => {
    const saved = await saveRefreshed(await workbook(declared), newRegion(12.5), 'F1:G5')
    expect((await readPivot(saved)).fields[0]?.sharedItems).toEqual(['East', 'West'])
    expect(await saved.readText(RECORDS)).toBe(RECORDS_XML)
    expect(await saved.readText(CACHE)).toContain('refreshOnLoad="1"')
  })

  it('still refreshes the records of a value column that declares nothing', async () => {
    const saved = await saveRefreshed(await workbook('<sharedItems/>'), [
      [1, 1, 12.5],
      [1, 6, 32.5],
      [3, 6, 72.5],
    ])
    expect(await saved.readText(RECORDS)).toContain('<r><x v="0"/><n v="12.5"/></r>')
  })
})
