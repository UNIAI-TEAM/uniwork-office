/**
 * The save rewrites sheet names from the file's names to the new ones. Text the
 * renderer sends already carries the new names, so a name that moved from one
 * sheet to another in the session must still point at the sheet on screen.
 */
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import { applyCellEditsToXlsx } from '@genoffice/xlsx-gateway/gateway/xlsx-gateway'
import type { WorkbookSaveRequest } from '../src/shared/desktop-api'
import {
  createEditJournal,
  recordHyperlinkEdit,
  recordSheetRename,
  toSaveHyperlinkEdits,
  toSaveSheetOps,
} from '../src/renderer/edit-journal'
import { resolveSaveRequest } from '../src/shared/resolve-save-request'
import { buildSheetsFixture } from './fixture-builder'

const DATA = 'id-data'
const OTHER = 'id-other'
const MY = 'id-my'
const NAMES = new Map([
  [DATA, 'Data'],
  [OTHER, 'Other'],
  [MY, 'My Sheet'],
])
const CELL = { startRow: 0, startColumn: 0, endRow: 0, endColumn: 0 }

async function saved(renames: [string, string][], over: Partial<WorkbookSaveRequest>) {
  const request: WorkbookSaveRequest = {
    sessionId: '11111111-1111-4111-8111-111111111111',
    mode: 'save',
    edits: [],
    structuralOps: [],
    chartEdits: [],
    visualEdits: [],
    visualAdditions: [],
    tableAdditions: [],
    pivotAdditions: [],
    sheetOps: renames.map(([sheetId, newName]) => ({ kind: 'rename-sheet', sheetId, newName })),
    sheetOrder: [DATA, OTHER, MY],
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
    ...over,
  }
  const { edits, args } = resolveSaveRequest(NAMES, request)
  const { buffer } = await applyCellEditsToXlsx(
    await buildSheetsFixture(),
    edits,
    args.structuralOps,
    args.chartEdits,
    args.sheetPlan,
    args.filterStates,
    args.hyperlinkEdits,
    args.cfStates,
    args.dvStates,
  )
  const zip = await JSZip.loadAsync(buffer)
  const text = (path: string) => zip.file(path)!.async('text')
  return {
    other: await text('xl/worksheets/sheet2.xml'),
    chart: await text('xl/charts/chart1.xml'),
  }
}

const typed = (formula: string) => [
  { sheetId: OTHER, row: 4, column: 0, value: null, formula, writeValue: true },
]
// My Sheet takes the name Data gave up / the two names trade places
const REUSED: [string, string][] = [
  [DATA, 'Old'],
  [MY, 'Data'],
]
const SWAPPED: [string, string][] = [
  [DATA, 'My Sheet'],
  [MY, 'Data'],
]

describe('references typed after sheet names moved between sheets', () => {
  it('a formula keeps the sheet it names on screen when a name is reused', async () => {
    const { other } = await saved(REUSED, { edits: typed('=Data!A1+Old!A2&"Data!A1"') })
    expect(other).toContain('<f>Data!A1+Old!A2&amp;"Data!A1"</f>')
    // the untouched formula follows its own sheets
    expect(other).toContain('<f>Old!A1+SUM(Data!A1:A2)</f>')
  })

  it('a formula keeps the sheet it names on screen when two sheets swap names', async () => {
    const { other } = await saved(SWAPPED, { edits: typed("=Data!A1+'My Sheet'!A2") })
    expect(other).toContain("<f>Data!A1+'My Sheet'!A2</f>")
  })

  it('a formula written before a plain rename still follows the rename', async () => {
    const { other } = await saved([[DATA, 'Numbers']], { edits: typed('=Data!A1+Numbers!A2') })
    expect(other).toContain('<f>Numbers!A1+Numbers!A2</f>')
  })

  it('conditional formats, validations, links and chart series keep it too', async () => {
    const { other, chart } = await saved(REUSED, {
      cfStates: [
        {
          sheetId: OTHER,
          rules: [
            {
              ranges: [CELL],
              stopIfTrue: false,
              rule: { type: 'highlightCell', subType: 'formula', value: '=Data!$A$1>0', style: {} },
            },
          ],
        },
      ],
      dvStates: [
        {
          sheetId: OTHER,
          rules: [
            { ranges: [CELL], rule: { type: 'list', formula1: '=Data!$A$1:$A$2', uid: 'v' } },
          ],
        },
      ],
      hyperlinkEdits: [{ sheetId: OTHER, row: 0, column: 0, target: '#Data!B7' }],
      chartEdits: [
        {
          chartPath: 'xl/charts/chart1.xml',
          series: [{ index: 0, values: [5], valuesRef: 'Data!$A$1:$A$1' }],
        },
      ],
    })
    expect(other).toContain('<formula>Data!$A$1&gt;0</formula>')
    expect(other).toContain('<xm:f>Data!$A$1:$A$2</xm:f>')
    expect(other).toContain('location="Data!B7"')
    expect(chart).toContain('<c:f>Data!$A$1:$A$1</c:f>')
  })

  it('refuses a reference to a new sheet that took the old name of a renamed one', async () => {
    const withNewSheet = (over: Partial<WorkbookSaveRequest>) =>
      saved([], {
        sheetOps: [
          { kind: 'add-sheet', sheetId: 'id-new', name: 'Data' },
          { kind: 'rename-sheet', sheetId: DATA, newName: 'Old' },
        ],
        sheetOrder: [DATA, OTHER, MY, 'id-new'],
        ...over,
      })
    const refusal = 'Sheet "Data" is renamed while a new sheet takes its old name'
    await expect(withNewSheet({ edits: typed('=data!A1') })).rejects.toThrow(refusal)
    await expect(
      withNewSheet({ hyperlinkEdits: [{ sheetId: OTHER, row: 0, column: 0, target: '#Data!B7' }] }),
    ).rejects.toThrow(refusal)
    await expect(
      withNewSheet({ hyperlinkEdits: [{ sheetId: OTHER, row: 0, column: 0, target: '#Data!b7' }] }),
    ).rejects.toThrow(refusal)
    // the renamed sheet itself can still be referenced
    const { other } = await withNewSheet({ edits: typed('=Old!A1&"Data!A1"') })
    expect(other).toContain('<f>Old!A1&amp;"Data!A1"</f>')
  })

  it('a link keeps its sheet when typed without quotes or in lower case', async () => {
    const { other } = await saved(SWAPPED, {
      hyperlinkEdits: [
        { sheetId: OTHER, row: 0, column: 0, target: '#My Sheet!B7' },
        { sheetId: OTHER, row: 2, column: 0, target: '#Data!b7' },
      ],
    })
    expect(other).toMatch(/ref="A1" location="(?:'|&apos;)My Sheet(?:'|&apos;)!B7"/)
    expect(other).toContain('ref="A3" location="Data!b7"')
  })

  it('a link made before its sheet gave up its name follows that sheet', async () => {
    const journal = createEditJournal()
    recordHyperlinkEdit(journal, OTHER, 0, 0, '#data!$B$7')
    recordHyperlinkEdit(journal, OTHER, 1, 0, 'https://example.com/#Data!B7')
    recordSheetRename(journal, DATA, "It's old!", 'Data')
    recordSheetRename(journal, DATA, 'Old', 'Data')
    recordSheetRename(journal, MY, 'Data', 'My Sheet')
    recordHyperlinkEdit(journal, OTHER, 2, 0, '#Data!C1')
    const { other } = await saved([], {
      sheetOps: toSaveSheetOps(journal),
      hyperlinkEdits: toSaveHyperlinkEdits(journal),
    })
    expect(other).toMatch(/ref="A1" location="(?:'|&apos;)?Old(?:'|&apos;)?!\$B\$7"/)
    expect(other).toContain('ref="A3" location="Data!C1"')
    expect(toSaveHyperlinkEdits(journal)[1]?.target).toBe('https://example.com/#Data!B7')
  })
})
