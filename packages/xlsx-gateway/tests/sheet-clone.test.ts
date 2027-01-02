import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { applyCellEditsToXlsx, assertOnlyTouchedEntriesChanged } from '../src/gateway/xlsx-gateway'
import { parseRedactionNameMirror, parseRedactionPart } from '../src/gateway/xlsx-redaction'
import { readRedactions } from '../src/gateway/xlsx-redaction-read'
import { parseRelationships, type SheetEditPlan } from '../src/gateway/xlsx-sheets'
import {
  PERSON_ID,
  REL,
  REPLY_ID,
  RICH_MARKS,
  THREAD_ID,
  richSheetWorkbook,
} from './fixtures/rich-sheet-workbook'

const duplicate = (names = ['Data Copy']): SheetEditPlan => ({
  renames: [],
  additions: names.map((name) => ({ name, sourceSheetName: 'Data' })),
  removals: [],
  order: ['Data', ...names],
})

const text = (zip: JSZip, path: string) => zip.file(path)!.async('text')

describe('rich worksheet copies', () => {
  it('gives two copies independent tables, charts, drawings and comment threads', async () => {
    const source = Buffer.from(await richSheetWorkbook())
    const saved = await applyCellEditsToXlsx(
      source,
      [],
      [],
      [],
      duplicate(['Data Copy', 'Data Again']),
    )
    assertOnlyTouchedEntriesChanged(saved)
    const zip = await JSZip.loadAsync(saved.buffer)
    const original = await JSZip.loadAsync(source)
    for (const path of Object.keys(original.files)) {
      if (
        [
          'xl/workbook.xml',
          'xl/_rels/workbook.xml.rels',
          '[Content_Types].xml',
          'xl/gxRedactions.json',
        ].includes(path)
      )
        continue
      expect(await zip.file(path)!.async('uint8array'), path).toEqual(
        await original.file(path)!.async('uint8array'),
      )
    }
    const ids = new Set([THREAD_ID, REPLY_ID])
    for (const [number, name] of [
      [2, 'Data Copy'],
      [3, 'Data Again'],
    ] as const) {
      expect(await text(zip, `xl/worksheets/sheet${number}.xml`)).toContain(
        `SUM(Sales_${number}[Amount])+SUM(Rates_${number}[Rate])`,
      )
      expect(await text(zip, `xl/worksheets/sheet${number}.xml`)).not.toContain('tabSelected=')
      expect(await text(zip, `xl/charts/chart${number}.xml`)).toContain(`'${name}'!$A$2:$A$3`)
      const drawingRels = parseRelationships(
        await text(zip, `xl/drawings/_rels/drawing${number}.xml.rels`),
      )
      expect(drawingRels.find((r) => r.type.endsWith('/chart'))?.target).toBe(
        `../charts/chart${number}.xml`,
      )
      expect(drawingRels.find((r) => r.type.endsWith('/image'))?.target).toBe('../media/image1.png')
      const thread = await text(zip, `xl/threadedComments/threadedComment${number}.xml`)
      const copyIds = [...thread.matchAll(/\bid="(\{[^}]+\})"/g)].map((m) => m[1]!)
      expect(copyIds).toHaveLength(2)
      for (const id of copyIds) {
        expect(ids.has(id)).toBe(false)
        ids.add(id)
      }
      expect(thread).toContain(`parentId="${copyIds[0]}"`)
      expect(thread).toContain(`personId="${PERSON_ID}"`)
      expect(await text(zip, `xl/comments${number}.xml`)).toContain(`tc=${copyIds[0]}`)
    }
    const tableXmls = await Promise.all(
      Object.keys(zip.files)
        .filter((p) => /^xl\/tables\/table\d+\.xml$/.test(p))
        .map((p) => text(zip, p)),
    )
    const tableIds = tableXmls.map((xml) => /<table\b[^>]*\bid="(\d+)"/.exec(xml)![1])
    expect(new Set(tableIds).size).toBe(6)
    const tableNames = tableXmls.map((xml) => /\bdisplayName="([^"]+)"/.exec(xml)![1])
    expect(tableNames.sort()).toEqual([
      'Rates',
      'Rates_2',
      'Rates_3',
      'Sales',
      'Sales_2',
      'Sales_3',
    ])
  })

  it.each([false, true])(
    'preserves saved redaction marks when the caller did not load them (mirror only: %s)',
    async (mirrorOnly) => {
      const result = await applyCellEditsToXlsx(
        Buffer.from(await richSheetWorkbook({ mirrorOnly })),
        [],
        [],
        [],
        duplicate(),
      )
      const zip = await JSZip.loadAsync(result.buffer)
      const states = parseRedactionPart(await text(zip, 'xl/gxRedactions.json'))
      expect(states.map((state) => state.sheetName).sort()).toEqual(['Data', 'Data Copy'])
      for (const state of states) {
        expect(state.marks[0]).toMatchObject({
          startRow: 1,
          endRow: 1,
          startColumn: 0,
          endColumn: 0,
          label: 'Internal budget',
        })
        if (!mirrorOnly)
          expect(state.marks[0]?.previousFill).toBe(RICH_MARKS[0]!.marks[0]!.previousFill)
      }
      const mirrored = parseRedactionNameMirror(await text(zip, 'xl/workbook.xml'), [
        'Data',
        'Data Copy',
      ])
      expect(mirrored.map((state) => state.sheetName).sort()).toEqual(['Data', 'Data Copy'])
    },
  )

  it.each([false, true])(
    'copies no mark the file is not sure of: the sign instead of a record (mirror only: %s)',
    async (mirrorOnly) => {
      const source = Buffer.from(await richSheetWorkbook({ mirrorOnly, moved: true }))
      const { buffer } = await applyCellEditsToXlsx(source, [], [], [], duplicate())
      const zip = await JSZip.loadAsync(buffer)
      expect(zip.file('xl/gxRedactions.json')).toBe(null)
      expect(await text(zip, 'xl/workbook.xml')).toContain(
        '<definedName name="_gxRedactionPlacesUnknown" hidden="1">',
      )
      expect(
        await readRedactions({
          has: async (path) => zip.file(path) !== null,
          readText: (path) => text(zip, path),
        }),
      ).toMatchObject({
        status: 'places-unknown',
        states: [
          { sheetName: 'Data', marks: [{ startRow: 1, endRow: 1, label: 'Internal budget' }] },
        ],
      })
    },
  )

  it.each(['pivotTable', 'slicer', 'ctrlProp', 'oleObject'])(
    'continues refusing an unsupported %s relationship',
    async (kind) => {
      const source = await richSheetWorkbook({
        extraSheetRelationship: `<Relationship Id="rId9" Type="${REL}/${kind}" Target="../parts/object1.xml"/>`,
      })
      await expect(
        applyCellEditsToXlsx(Buffer.from(source), [], [], [], duplicate()),
      ).rejects.toThrow(/duplicating it is not supported yet/)
    },
  )

  it('continues refusing a query-backed table', async () => {
    await expect(
      applyCellEditsToXlsx(
        Buffer.from(await richSheetWorkbook({ queryTable: true })),
        [],
        [],
        [],
        duplicate(),
      ),
    ).rejects.toThrow(/table loaded from a query/)
  })

  it('keeps two references to a source chart pointing at one copied chart', async () => {
    const source = await richSheetWorkbook({
      extraDrawingRelationship: `<Relationship Id="rId9" Type="${REL}/chart" Target="../charts/chart1.xml"/>`,
    })
    const result = await applyCellEditsToXlsx(Buffer.from(source), [], [], [], duplicate())
    const zip = await JSZip.loadAsync(result.buffer)
    const charts = parseRelationships(
      await text(zip, 'xl/drawings/_rels/drawing2.xml.rels'),
    ).filter((relationship) => relationship.type.endsWith('/chart'))
    expect(charts.map((relationship) => relationship.target)).toEqual([
      '../charts/chart2.xml',
      '../charts/chart2.xml',
    ])
    expect(result.addedEntries.filter((path) => path.startsWith('xl/charts/'))).toEqual([
      'xl/charts/chart2.xml',
    ])
  })

  it('points a chart structured reference at the copied table', async () => {
    const source = await JSZip.loadAsync(await richSheetWorkbook())
    source.file(
      'xl/charts/chart1.xml',
      (await text(source, 'xl/charts/chart1.xml')).replace('Data!$A$2:$A$3', 'Sales[Amount]'),
    )
    const result = await applyCellEditsToXlsx(
      await source.generateAsync({ type: 'nodebuffer' }),
      [],
      [],
      [],
      duplicate(),
    )
    const saved = await JSZip.loadAsync(result.buffer)
    expect(await text(saved, 'xl/charts/chart2.xml')).toContain('<c:f>Sales_2[Amount]</c:f>')
    expect(await text(saved, 'xl/charts/chart1.xml')).toContain('<c:f>Sales[Amount]</c:f>')
  })

  it('refuses relationship syntax the package reader cannot safely classify', async () => {
    const source = await richSheetWorkbook({
      extraSheetRelationship: `<Relationship Id="rId9" Type="${REL}/ctrlProp" Target="../ctrlProps/ctrlProp1.xml"></Relationship>`,
    })
    await expect(
      applyCellEditsToXlsx(Buffer.from(source), [], [], [], duplicate()),
    ).rejects.toThrow(/unreadable relationship/)
  })

  it('refuses a drawing dependency whose ownership is not implemented', async () => {
    const source = await richSheetWorkbook({
      extraDrawingRelationship: `<Relationship Id="rId3" Type="${REL}/diagramData" Target="../diagrams/data1.xml"/>`,
    })
    await expect(
      applyCellEditsToXlsx(Buffer.from(source), [], [], [], duplicate()),
    ).rejects.toThrow(/related diagramData part/)
  })
})
