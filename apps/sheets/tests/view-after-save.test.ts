import { expect, it } from 'vitest'
import { ICommandService, IContextService, LifecycleService, LifecycleStages } from '@univerjs/core'
import { IRenderManagerService } from '@univerjs/engine-render'
import { SheetsSelectionsService } from '@univerjs/sheets'
import type { ISelectionWithStyle } from '@univerjs/sheets'
import { loadSkeletonWithView, showCarriedView } from '../src/renderer/reopen-view'
import type { WorkbookView } from '../src/renderer/save-view-carry'

const D150: ISelectionWithStyle = {
  range: { startRow: 149, endRow: 149, startColumn: 3, endColumn: 3 },
  primary: {
    startRow: 149,
    endRow: 149,
    startColumn: 3,
    endColumn: 3,
    actualRow: 149,
    actualColumn: 3,
    isMerged: false,
    isMergedMainCell: false,
  },
  style: null,
}

/** The window over a file with the sheets A (sheet-1) and B (sheet-2), and what it was told. */
function windowOverFile(stage: LifecycleStages) {
  const selections = new Map<string, ISelectionWithStyle[]>()
  const announced: unknown[] = []
  const scrolledTo: [sheet: string, row: number, column: number][] = []
  let rendered = (): void => {}
  const sheets = ['sheet-1', 'sheet-2'].map((id) => ({
    getSheetId: () => id,
    getMaxRows: () => 1000,
    getMaxColumns: () => 26,
    scrollToCell: (row: number, column: number) => void scrolledTo.push([id, row, column]),
  }))
  let active = sheets[0]!
  const workbook = {
    getId: () => 'unit',
    getActiveSheet: () => active,
    getSheetBySheetId: (id: string) => sheets.find((sheet) => sheet.getSheetId() === id) ?? null,
    setActiveSheet: (sheet: (typeof sheets)[number]) => (active = sheet),
  }
  const services = new Map<unknown, unknown>([
    [
      SheetsSelectionsService,
      {
        getWorkbookSelections: () => ({
          getSelectionsOfWorksheet: (id: string) => selections.get(id) ?? [],
          setSelectionsOfWorksheet: (id: string, next: ISelectionWithStyle[]) =>
            selections.set(id, next),
        }),
      },
    ],
    [IRenderManagerService, { getRenderById: () => undefined }],
    [IContextService, { getContextValue: () => false, setContextValue: () => undefined }],
    [ICommandService, { syncExecuteCommand: (_id: string, to: unknown) => announced.push(to) }],
    [
      LifecycleService,
      { stage, onStage: () => new Promise<void>((resolve) => (rendered = resolve)) },
    ],
  ])
  const runtime = {
    univer: {
      __getInjector: () => ({
        get: (token: unknown) =>
          services.get(token) ?? { clearUndoRedo: () => undefined, focusUnit: () => undefined },
      }),
    },
    univerAPI: { getActiveWorkbook: () => null, createWorkbook: () => workbook },
  }
  return { runtime, workbook, announced, scrolledTo, render: () => rendered() }
}

const sheetMeta = (id: string, name: string) => ({
  id,
  name,
  rowCount: 150,
  columnCount: 5,
  hidden: false,
  showGridLines: true,
  tabColor: null,
  defaultRowHeight: null,
  defaultColumnWidth: null,
  freeze: null,
  columnWidths: [],
})
const WRITTEN = {
  sha256: 'written',
  name: 'Book.xlsx',
  visuals: [],
  activeTab: 0,
  sheets: [sheetMeta('sheet-1', 'A'), sheetMeta('sheet-2', 'B')],
}

it.each([
  ['a later workbook', LifecycleStages.Rendered],
  ['the first workbook of the window', LifecycleStages.Ready],
])('the first save of an added sheet leaves it where it was scrolled to (%s)', async (_, stage) => {
  const open = windowOverFile(stage)
  // B was added in this session: it has an id of the grid, until the file gives it one
  const view: WorkbookView = {
    activeSheetId: 'tmp-b',
    sheets: new Map([
      ['tmp-b', { selections: [D150], scroll: null, anchor: { row: 99, column: 3 } }],
    ]),
  }
  const names = new Map([
    ['sheet-1', 'A'],
    ['tmp-b', 'B'],
  ])
  const carried = loadSkeletonWithView(open.runtime as never, WRITTEN as never, view, names)
  const shown = showCarriedView(
    open.runtime as never,
    open.workbook as never,
    open.workbook.getActiveSheet() as never,
    carried,
    () => true,
  )
  open.render()
  await new Promise((resolve) => setTimeout(resolve))

  expect(open.scrolledTo.at(-1)).toEqual(['sheet-2', 99, 3])
  expect(open.announced).toEqual([
    expect.objectContaining({ subUnitId: 'sheet-2', selections: [D150] }),
  ])
  // the rows that are read first are the ones in view
  expect(shown?.anchor).toEqual({ row: 99, column: 3 })
})
