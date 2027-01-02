/**
 * The Sort Warning stays open while a save runs. The save puts the workbook into a new
 * grid: a sheet that was added has another id there, and another sheet may be the one on
 * screen. The answer is for the sheet the question was asked about, and for no other.
 */
import {
  CommandType,
  ICommandService,
  IUniverInstanceService,
  LocaleType,
  LogLevel,
  Univer,
} from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { IRenderManagerService } from '@univerjs/engine-render'
import { UniverSheetsSortPlugin } from '@univerjs/preset-sheets-sort'
import { SheetsSelectionsService, UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { NEVER } from 'rxjs'
import { afterEach, describe, expect, it } from 'vitest'

import { installContextSortWarning } from '../src/renderer/context-sort-warning'
import { createEditJournal } from '../src/renderer/edit-journal'
import { t } from '../src/renderer/i18n/locale'
import {
  handleRibbonCommand,
  prepareCustomSort,
  type RibbonCommandContext,
} from '../src/renderer/ribbon-actions'
import { UNPROTECTED_SHEET } from '../src/renderer/sheet-protection'
import type { LazyWorkbookState, UniverRuntime } from '../src/renderer/univer-state'

const SORT = 'sheet.command.sort-range-asc-ctx'
const ROWS = [
  ['Cara', 70],
  ['Ann', 90],
  ['Bob', 60],
]

let univer: Univer | null = null
afterEach(() => {
  univer?.dispose()
  univer = null
})

const book = (unit: string, sheets: [id: string, name: string][]) => ({
  id: unit,
  sheetOrder: sheets.map(([id]) => id),
  sheets: Object.fromEntries(
    sheets.map(([id, name]) => [
      id,
      {
        id,
        name,
        rowCount: 20,
        columnCount: 10,
        cellData: Object.fromEntries(
          ROWS.map((row, at) => [at, Object.fromEntries(row.map((v, column) => [column, { v }]))]),
        ),
      },
    ]),
  ),
})

/** A and, added beside it, B; B1:B3 is selected on B */
function setup() {
  const state = {
    formulaMode: false,
    file: { sheets: [] },
    flags: { preloadComplete: true, preloadRunning: false },
    editJournal: createEditJournal(),
    sheetProtections: new Map([['tmp-b', UNPROTECTED_SHEET]]),
    formulaText: new Map([['tmp-b', new Map()]]),
    formulaTextTruncated: new Set<string>(),
    sharedFormulaGroups: new Map(),
  } as unknown as LazyWorkbookState
  univer = new Univer({ locale: LocaleType.EN_US, logLevel: LogLevel.ERROR })
  univer.registerPlugin(UniverFormulaEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  univer.registerPlugin(UniverSheetsSortPlugin)
  const injector = univer.__getInjector()
  // the dispatcher loads the facade of the engine's window too, which looks for its renderer
  injector.add([IRenderManagerService, { useValue: { created$: NEVER } as never }])
  const api = FUniver.newAPI(univer)
  const open = (unit: string, sheets: [string, string][], shown: string): void => {
    api.createWorkbook(book(unit, sheets))
    injector.get(IUniverInstanceService).focusUnit(unit)
    const workbook = api.getActiveWorkbook()!
    workbook.setActiveSheet(workbook.getSheetBySheetId(shown)!)
  }
  open(
    'before',
    [
      ['sheet-1', 'A'],
      ['tmp-b', 'B'],
    ],
    'tmp-b',
  )
  api.getActiveWorkbook()!.getActiveSheet().getRange('B1:B3').activate()

  // the engine's own right-click sort comes with its window: here it says what it would sort
  const engine: string[] = []
  injector.get(ICommandService).registerCommand({
    id: SORT,
    type: CommandType.COMMAND,
    handler: (accessor) => {
      const workbook = api.getActiveWorkbook()!
      const { range } = accessor.get(SheetsSelectionsService).getCurrentLastSelection()!
      const sheet = workbook.getActiveSheet()
      engine.push(`${sheet.getSheetName()}!${sheet.getRange(range).getA1Notation()}`)
      return true
    },
  })

  const messages: string[] = []
  const questions: ((expand: boolean) => void)[] = []
  const runtime = { univer, univerAPI: api } as unknown as UniverRuntime
  const lazyWorkbookRef = { current: state }
  const shared = {
    setMessage: (message: string) => messages.push(message),
    askSortExpansion: (answer: (expand: boolean) => void) => questions.push(answer),
  }
  const ctx = {
    ...shared,
    univerRef: { current: runtime },
    lazyWorkbookRef,
  } as unknown as RibbonCommandContext
  installContextSortWarning(runtime, { ...shared, state: () => lazyWorkbookRef.current })
  return {
    ctx,
    engine,
    messages,
    rightClick: () => api.executeCommand(SORT),
    answer: async (expand: boolean) => {
      questions[0]!(expand)
      await Promise.resolve()
    },
    /** the save is through: A is on screen, and B, if it is there, has another id */
    reopen: (withB = true) => {
      api.disposeUnit('before')
      open(
        'after',
        [['sheet-1', 'A'], ...(withB ? [['sheet-2', 'B'] as [string, string]] : [])],
        'sheet-1',
      )
      lazyWorkbookRef.current = { ...state }
    },
    column: (name: string, index: number) =>
      api
        .getActiveWorkbook()!
        .getSheetByName(name)!
        .getRange(0, index, 3, 1)
        .getValues()
        .map(([value]) => value),
    onScreen: () => {
      const workbook = api.getActiveWorkbook()!
      const range = workbook.getActiveRange()?.getA1Notation()
      return `${workbook.getActiveSheet().getSheetName()}!${range}`
    },
  }
}

describe('the Sort Warning answered after a save that gave its sheet another id', () => {
  it.each([
    [false, ['Cara', 'Ann', 'Bob'], [60, 70, 90]],
    [true, ['Bob', 'Cara', 'Ann'], [60, 70, 90]],
  ])('the ribbon sorts that sheet, not the one on screen (expand: %s)', async (expand, a, b) => {
    const h = setup()
    handleRibbonCommand(h.ctx, 'sort:asc')
    h.reopen()
    await h.answer(expand)
    expect([h.column('A', 0), h.column('A', 1)]).toEqual([
      ['Cara', 'Ann', 'Bob'],
      [70, 90, 60],
    ])
    expect([h.column('B', 0), h.column('B', 1)]).toEqual([a, b])
  })

  it.each([
    [false, 'B!B1:B3'],
    [true, 'B!A1:B3'],
  ])('the Sort dialog opens over that sheet (expand: %s)', async (expand, selected) => {
    const h = setup()
    let shown = ''
    prepareCustomSort(h.ctx, () => (shown = h.onScreen()))
    h.reopen()
    await h.answer(expand)
    expect([h.messages, shown]).toEqual([[], selected])
  })

  it.each([
    [false, 'B!B1:B3'],
    [true, 'B!A1:B3'],
  ])('the right click sorts that sheet (expand: %s)', async (expand, sorted) => {
    const h = setup()
    await h.rightClick()
    expect(h.engine).toEqual([])
    h.reopen()
    await h.answer(expand)
    expect(h.engine).toEqual([sorted])
  })

  it.each(['ribbon', 'dialog', 'right click'])(
    'says so and stops when the sheet is not there (%s)',
    async (way) => {
      const h = setup()
      let opened = false
      if (way === 'ribbon') handleRibbonCommand(h.ctx, 'sort:asc')
      else if (way === 'dialog') prepareCustomSort(h.ctx, () => (opened = true))
      else await h.rightClick()
      h.reopen(false)
      await h.answer(false)
      expect(h.column('A', 1)).toEqual([70, 90, 60])
      expect([h.engine, opened]).toEqual([[], false])
      expect(h.messages).toEqual([t('appOtherWorkbookNow')])
    },
  )
})
