import { ICommandService, IUndoRedoService } from '@univerjs/core'
import { SetSheetTableMutation } from '@univerjs/sheets-table'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createEditJournal, toSaveTableEdits } from '../src/renderer/edit-journal'
import { fileTableId } from '../src/renderer/file-tables'
import { liveFileTables } from '../src/renderer/table-design'
import {
  handleTableDesignCommand,
  type TableDesignContext,
} from '../src/renderer/table-design-actions'
import {
  carriableSuffix,
  rewriteCarriedValue,
  type CarriedUndoItem,
} from '../src/renderer/undo-carry'
import type { LazyWorkbookState } from '../src/renderer/univer-state'

vi.mock('../src/renderer/univer-sync', async (original) => ({
  ...(await original<typeof import('../src/renderer/univer-sync')>()),
  loadVisibleRange: vi.fn(() => Promise.resolve()),
  ensureLazyRangeLoaded: vi.fn(() => Promise.resolve(true)),
}))

const area = (endRow: number, endColumn: number) => ({
  startRow: 0,
  startColumn: 0,
  endRow,
  endColumn,
})
const HEADERS = ['Item', 'Qty', 'Price']

const fileTable = (columns: string[]) => ({
  name: 'Sales',
  range: area(3, columns.length - 1),
  columns,
  headerRowCount: 1,
  showRowStripes: true,
  showColumnStripes: false,
})

let state: LazyWorkbookState
let ctx: TableDesignContext
let stack: CarriedUndoItem[]
let run: (step: 'undo' | 'redo', item?: CarriedUndoItem) => void

function open(tables: unknown[]) {
  state = {
    file: { sheets: [{ id: 's1', name: 'Data', tables, rowCount: 40, columnCount: 9 }] },
    editJournal: createEditJournal(),
    loadedRanges: new Map(),
    frozenStripKeys: new Set(),
    flags: { preloadComplete: true },
  } as unknown as LazyWorkbookState
}

beforeEach(() => {
  open([fileTable(['Item', 'Qty'])])
  stack = []
  let batch: 'none' | 'open' | 'filled' = 'none'
  const commands = new Map<string, (accessor: unknown, params: unknown) => boolean>()
  const services = new Map<unknown, unknown>([
    [
      ICommandService,
      {
        registerCommand: (command: { id: string; handler: () => boolean }) =>
          commands.set(command.id, command.handler),
        onCommandExecuted: () => ({ dispose: () => {} }),
      },
    ],
    [
      IUndoRedoService,
      {
        _undoStacks: new Map([['wb', stack]]),
        __tempBatchingUndoRedo: () => {
          batch = 'open'
          return { dispose: () => (batch = 'none') }
        },
        pushUndoRedo: ({ unitID, undoMutations, redoMutations }: CarriedUndoItem) => {
          const last = batch === 'filled' ? stack.pop()! : { undoMutations: [], redoMutations: [] }
          stack.push({
            unitID,
            undoMutations: [...undoMutations, ...last.undoMutations],
            redoMutations: [...last.redoMutations, ...redoMutations],
          })
          if (batch === 'open') batch = 'filled'
        },
      },
    ],
  ])
  const range = (row: number, column: number, height = 1, width = 1) => ({
    getRow: () => row,
    getColumn: () => column,
    getValues: () =>
      Array.from({ length: height }, () =>
        Array.from({ length: width }, (_, c) => (row === 0 ? (HEADERS[column + c] ?? null) : 1)),
      ),
    setValue: vi.fn(),
  })
  const grid = new Set([fileTableId('s1', 0), 'grid-1'])
  const worksheet = {
    getSheetId: () => 's1',
    getRange: range,
    // As the grid does: a command of its own with a step on the undo stack.
    setTableName: async () => true,
    setTableRange: async (tableId: string) => {
      if (!grid.has(tableId)) return false
      const mutation = { id: SetSheetTableMutation.id, params: { tableId } }
      ;(
        services.get(IUndoRedoService) as { pushUndoRedo(item: CarriedUndoItem): void }
      ).pushUndoRedo({ unitID: 'wb', undoMutations: [mutation], redoMutations: [mutation] })
      return true
    },
  }
  const workbook = {
    getId: () => 'wb',
    getActiveSheet: () => worksheet,
    getSheetBySheetId: (id: string) => (id === 's1' ? worksheet : null),
    getActiveRange: () => range(1, 0),
    getTableInfoByName: () => ({ id: 'grid-1' }),
  }
  ctx = {
    univerRef: {
      current: {
        univerAPI: { getActiveWorkbook: () => workbook },
        univer: { __getInjector: () => ({ get: (token: unknown) => services.get(token) }) },
      },
    },
    lazyWorkbookRef: {
      get current() {
        return state
      },
    },
    setMessage: vi.fn(),
    setPendingEdits: vi.fn(),
    refreshSelection: vi.fn(),
  } as unknown as TableDesignContext
  run = (step, item = stack.at(-1)!) => {
    for (const { id, params } of step === 'undo' ? item.undoMutations : item.redoMutations) {
      if (id !== SetSheetTableMutation.id) expect(commands.get(id)!(null, params)).toBe(true)
    }
  }
})

const resize = async (ref: string) => {
  handleTableDesignCommand(ctx, `table-resize:${ref}`)
  await new Promise((resolve) => setTimeout(resolve, 0))
}
const onScreen = () => liveFileTables(state, 's1')[0]!.table
const saved = () => toSaveTableEdits(state.editJournal)[0]

describe('undo of Resize Table', () => {
  it('gives the saved table its old size back in the step of the grid, and redo the new one', async () => {
    await resize('A1:C6')
    expect(stack).toHaveLength(1)
    expect(saved()).toMatchObject({ area: area(5, 2), columnNames: HEADERS })

    run('undo')
    expect(onScreen()).toMatchObject({ range: area(3, 1), columns: ['Item', 'Qty'] })
    expect(saved()).toMatchObject({ area: area(3, 1), columnNames: ['Item', 'Qty'] })

    run('redo')
    expect(onScreen()).toMatchObject({ range: area(5, 2), columns: HEADERS })
    expect(saved()).toMatchObject({ area: area(5, 2), columnNames: HEADERS })
  })

  it('steps back through two resizes', async () => {
    await resize('A1:B5')
    await resize('A1:B7')
    run('undo', stack[1])
    expect(saved()).toMatchObject({ area: area(4, 1) })
    run('undo', stack[0])
    expect(saved()).toMatchObject({ area: area(3, 1) })
  })

  it('still works after a save, when the journal is new', async () => {
    await resize('A1:B6')
    const [carried] = carriableSuffix(stack).map(
      (item) => rewriteCarriedValue(item, 'wb', 'wb-2', {}) as CarriedUndoItem,
    )
    open([{ ...fileTable(['Item', 'Qty']), range: area(5, 1) }])
    run('undo', carried)
    expect(saved()).toMatchObject({ tableName: 'Sales', area: area(3, 1) })
  })

  it('covers a table made in this session', async () => {
    open([])
    state.editJournal.tableAdds.push({
      sheetId: 's1',
      name: 'Sales',
      area: area(3, 1),
      columnNames: ['Item', 'Qty'],
    } as never)
    await resize('A1:C6')
    expect(state.editJournal.tableAdds[0]).toMatchObject({ area: area(5, 2) })
    run('undo')
    expect(state.editJournal.tableAdds[0]).toMatchObject({
      area: area(3, 1),
      columnNames: ['Item', 'Qty'],
    })
  })

  it('finds a table of this session that has another name by now', async () => {
    open([])
    const add = { sheetId: 's1', name: 'Table1', area: area(3, 1), columnNames: ['Item', 'Qty'] }
    state.editJournal.tableAdds.push(add as never)
    await resize('A1:B6')
    handleTableDesignCommand(ctx, 'table-rename:Sales')
    await new Promise((resolve) => setTimeout(resolve, 0))
    run('undo')
    expect(state.editJournal.tableAdds[0]).toMatchObject({ name: 'Sales', area: area(3, 1) })
  })

  it('makes a step of its own for a table the grid does not know', async () => {
    open([{ ...fileTable(['Item', 'Qty']), headerRowCount: 0 }])
    await resize('A1:B6')
    expect(stack).toHaveLength(1)
    run('undo')
    expect(saved()).toMatchObject({ area: area(3, 1) })
  })
})
