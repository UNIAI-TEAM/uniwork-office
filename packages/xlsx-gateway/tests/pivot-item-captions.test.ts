import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import {
  assembleWithJsZip,
  createBufferEntrySource,
  planCellEditsToXlsx,
  type SheetPivotAddition,
} from '../src/gateway/xlsx-gateway'
import { parsePivotDefinition } from '../src/gateway/xlsx-pivot'

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

type Member = number | string

async function workbook(members: readonly Member[]): Promise<Buffer> {
  const zip = new JSZip()
  const part = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  zip.file(
    '[Content_Types].xml',
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      `<Override PartName="/xl/workbook.xml" ContentType="${part}.sheet.main+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${part}.worksheet+xml"/></Types>`,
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
  const cell = (ref: string, value: Member): string =>
    typeof value === 'number'
      ? `<c r="${ref}"><v>${value}</v></c>`
      : `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`
  zip.file(
    'xl/worksheets/sheet1.xml',
    `${HEAD}<worksheet xmlns="${MAIN}"><sheetData><row r="1">${cell('A1', 'Rate')}${cell('B1', 'Amount')}</row>` +
      members
        .map(
          (value, i) =>
            `<row r="${i + 2}">${cell(`A${i + 2}`, value)}${cell(`B${i + 2}`, i + 1)}</row>`,
        )
        .join('') +
      '</sheetData></worksheet>',
  )
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

/// Saves a new pivot with one row per member and reads the parts back.
async function savePivot(members: readonly Member[], shown: readonly string[]) {
  const source = await workbook(members)
  const addition: SheetPivotAddition = {
    sheetName: 'Data',
    sourceSheetName: 'Data',
    sourceArea: { startRow: 0, startColumn: 0, endRow: members.length, endColumn: 1 },
    location: { startRow: 0, startColumn: 4, endRow: members.length + 1, endColumn: 5 },
    name: 'Rates',
    fieldNames: ['Rate', 'Amount'],
    rowFieldIndices: [0],
    rowItems: shown,
    axisMembers: [{ field: 0, values: [...members] }],
    values: [{ fieldIndex: 1, agg: 'sum' }],
  }
  const args: unknown[] = [await createBufferEntrySource(source)]
  while (args.length < 15) args.push(args.length === 10 ? null : [])
  args[4] = undefined
  args.push([addition])
  const plan = await planCellEditsToXlsx(...(args as Parameters<typeof planCellEditsToXlsx>))
  const saved = await createBufferEntrySource((await assembleWithJsZip(source, plan)).buffer)
  const definition = parsePivotDefinition(
    await saved.readText('xl/pivotTables/pivotTable1.xml'),
    await saved.readText('xl/pivotCache/pivotCacheDefinition1.xml'),
  )
  expect(definition.fields[0]?.sharedItems).toEqual(members)
  return definition.fieldItems[0]!.map((item) => item.caption)
}

describe('captions of the members of a new pivot', () => {
  it('keeps the formatted caption of a number that no other member shows', async () => {
    expect(await savePivot([0.1, 0.25], ['10%', '25%'])).toEqual(['10%', '25%'])
  })

  it('does not give two numbers that round to one text the same caption', async () => {
    expect(await savePivot([0.101, 0.104, 0.25], ['10%', '10%', '25%'])).toEqual([
      undefined,
      undefined,
      '25%',
    ])
  })

  it('does not caption a number with the text or the number of another member', async () => {
    expect(await savePivot([0.1, '10%'], ['10%', '10%'])).toEqual([undefined, undefined])
    expect(await savePivot([1, 1.2, 2.3], ['1', '1', '2'])).toEqual([undefined, undefined, '2'])
  })
})
