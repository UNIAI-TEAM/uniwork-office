/**
 * Enter after a run of Tabs goes back to the column the run started in. Once
 * the selection has gone to another cell, the run is over and Enter goes one
 * cell down.
 */
import {
  Direction,
  ICommandService,
  IUniverInstanceService,
  Quantity,
  Univer,
  UniverInstanceType,
} from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { IRenderManagerService } from '@univerjs/engine-render'
import {
  SetSelectionsOperation,
  SetWorksheetActiveOperation,
  SheetsSelectionsService,
  UniverSheetsPlugin,
} from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { MoveSelectionEnterAndTabCommand } from '@univerjs/sheets-ui'
import { KeyCode } from '@univerjs/ui'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { installTabRunFix } from '../src/renderer/tab-run-fix'
import type { UniverRuntime } from '../src/renderer/univer-state'

let univer: Univer
let fix: { dispose(): void }
let press: (key: 'Tab' | 'Enter') => void
let select: (row: number, column: number) => void
let showSheet: (id: string) => void
let at: () => [number, number]

beforeEach(() => {
  univer = new Univer()
  univer.registerPlugin(UniverSheetsPlugin)
  const univerAPI = FUniver.newAPI(univer)
  univer.createUnit(UniverInstanceType.UNIVER_SHEET, {
    id: 'book',
    sheetOrder: ['s1', 's2'],
    sheets: {
      s1: { id: 's1', name: 's1', rowCount: 40, columnCount: 20, cellData: {} },
      s2: { id: 's2', name: 's2', rowCount: 40, columnCount: 20, cellData: {} },
    },
  })
  const injector = univer.__getInjector()
  injector.get(IUniverInstanceService).focusUnit('book')
  fix = installTabRunFix({ univer, univerAPI } as unknown as UniverRuntime)

  // The grid keeps the start of the Tab run in a service sheets-ui does not
  // export; without the rendered grid the test makes it from the token.
  let remembered: unknown
  const accessor = {
    get(token: never) {
      if (token === (IRenderManagerService as never)) return { getRenderById: () => null }
      const made = injector.get(token, Quantity.OPTIONAL)
      if (made) return made
      remembered ??= new (token as unknown as new () => unknown)()
      return remembered
    },
  }
  press = (key) => {
    const params =
      key === 'Tab'
        ? { direction: Direction.RIGHT, keycode: KeyCode.TAB }
        : { direction: Direction.DOWN, keycode: KeyCode.ENTER }
    void MoveSelectionEnterAndTabCommand.handler(accessor as never, params as never)
  }
  select = (row, column) => {
    const cell = { startRow: row, endRow: row, startColumn: column, endColumn: column }
    injector.get(ICommandService).syncExecuteCommand(SetSelectionsOperation.id, {
      unitId: 'book',
      subUnitId: 's1',
      selections: [
        {
          range: cell,
          primary: {
            ...cell,
            actualRow: row,
            actualColumn: column,
            isMerged: false,
            isMergedMainCell: false,
          },
        },
      ],
    })
  }
  showSheet = (subUnitId) =>
    void injector
      .get(ICommandService)
      .syncExecuteCommand(SetWorksheetActiveOperation.id, { unitId: 'book', subUnitId })
  at = () => {
    const range = injector.get(SheetsSelectionsService).getCurrentLastSelection()!.range
    return [range.startRow, range.startColumn]
  }
})

afterEach(() => {
  fix.dispose()
  univer.dispose()
})

describe('Enter after a run of Tabs', () => {
  it('goes to the row below, in the column the run started in', () => {
    select(11, 0)
    press('Tab')
    press('Tab')
    press('Enter')
    expect(at()).toEqual([12, 0])
  })

  it('goes one cell down after the selection went to another cell', () => {
    select(11, 0)
    press('Tab')
    press('Tab')
    select(11, 5)
    press('Enter')
    expect(at()).toEqual([12, 5])
  })

  it('goes one cell down when the selection left and came back to the last cell', () => {
    select(11, 0)
    press('Tab')
    press('Tab')
    select(3, 5)
    select(11, 2)
    press('Enter')
    expect(at()).toEqual([12, 2])
  })

  it('goes back to the start of the new run, not of the one before', () => {
    select(11, 0)
    press('Tab')
    select(5, 4)
    press('Tab')
    press('Tab')
    press('Enter')
    expect(at()).toEqual([6, 4])
  })

  it('ends when another sheet was shown', () => {
    select(11, 0)
    press('Tab')
    showSheet('s2')
    showSheet('s1')
    press('Enter')
    expect(at()).toEqual([12, 1])
  })

  it('goes on when the sheet on screen is shown again', () => {
    select(11, 0)
    press('Tab')
    showSheet('s1')
    press('Enter')
    expect(at()).toEqual([12, 0])
  })

  it('keeps the run when the same cell is selected again', () => {
    select(11, 0)
    press('Tab')
    press('Tab')
    select(11, 2)
    press('Enter')
    expect(at()).toEqual([12, 0])
  })
})
