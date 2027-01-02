import {
  IUniverInstanceService,
  LocaleType,
  LogLevel,
  Univer,
  UniverInstanceType,
} from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula'
import '@univerjs/sheets-formula/facade'
import { UniverSheetsTablePlugin } from '@univerjs/sheets-table'
import '@univerjs/sheets-table/facade'
import tableLocale from '@univerjs/sheets-table/locale/en-US'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEditJournal, writing } from '../src/renderer/edit-journal'
import {
  handleTableDesignCommand,
  type TableDesignContext,
} from '../src/renderer/table-design-actions'
import { installTableColumnsFix } from '../src/renderer/table-columns-fix'
import { installTableFormulaCacheFix } from '../src/renderer/table-formula-cache-fix'
import { pointFormulasAtCells } from '../src/renderer/table-formula-cells'
import { installJournalSuppressionUndoFilter } from '../src/renderer/univer-state'

vi.mock('../src/renderer/univer-sync', async (original) => ({
  ...(await original<typeof import('../src/renderer/univer-sync')>()),
  loadVisibleRange: vi.fn(() => Promise.resolve()),
  ensureLazyRangeLoaded: vi.fn(() => Promise.resolve(true)),
}))

/// As long as the ids of opened files: the engine keeps long cache keys as hashes.
const UNIT = `file-${'0123456789abcdef'.repeat(4)}`
const settle = () => new Promise((resolve) => setTimeout(resolve, 700))
const cells = (rows: (string | number | null)[][]) =>
  Object.fromEntries(
    rows.map((row, r) => [r, Object.fromEntries(row.map((v, c) => [c, v === null ? {} : { v }]))]),
  )

let univer: Univer
let api: FUniver

const sheet = (id: string) => api.getActiveWorkbook()!.getSheetBySheetId(id)!
const value = (id: string, cell: string) => sheet(id).getRange(cell).getCellData()?.v
const resize = async (endRow: number) => {
  const range = { startRow: 0, startColumn: 0, endRow, endColumn: 1 }
  const done = await (
    sheet('s1') as unknown as { setTableRange(id: string, range: object): Promise<boolean> }
  ).setTableRange('t1', range)
  expect(done).toBe(true)
  await settle()
}

beforeEach(async () => {
  univer = new Univer({
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: tableLocale },
    logLevel: LogLevel.ERROR,
  })
  univer.registerPlugin(UniverFormulaEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  univer.registerPlugin(UniverSheetsFormulaPlugin)
  univer.registerPlugin(UniverSheetsTablePlugin)
  installTableFormulaCacheFix({ univer })
  installJournalSuppressionUndoFilter()
  univer.createUnit(UniverInstanceType.UNIVER_SHEET, {
    id: UNIT,
    sheetOrder: ['s1', 's2'],
    sheets: {
      s1: {
        id: 's1',
        name: 'Data 1',
        rowCount: 20,
        columnCount: 10,
        cellData: cells([
          ['Item', 'Qty'],
          ['a', 5],
          ['b', 6],
          ['c', 2],
          ['d', 3],
        ]),
      },
      s2: { id: 's2', name: 'Other', rowCount: 20, columnCount: 10, cellData: {} },
    },
  })
  api = FUniver.newAPI(univer)
  installTableColumnsFix({ univer })
  await sheet('s1').addTable(
    'Sales',
    { startRow: 0, startColumn: 0, endRow: 3, endColumn: 1 } as never,
    't1',
    {
      columns: [
        { id: 'c1', displayName: 'Item' },
        { id: 'c2', displayName: 'Qty' },
      ],
    } as never,
  )
  // the formulas come after the calculation of the new table, as when a person types them
  await settle()
  sheet('s1').getRange('F2').setFormula('=SUM(Sales[Qty])')
  sheet('s1').getRange('F3').setFormula('=F2*2')
  sheet('s2').getRange('A1').setFormula('=SUM(Sales[Qty])')
  await settle()
  expect([value('s1', 'F2'), value('s1', 'F3'), value('s2', 'A1')]).toEqual([13, 26, 13])
}, 30_000)

afterEach(() => univer.dispose())

describe('a formula that names a table follows its new size', () => {
  it('on the same sheet, through another formula and on another sheet', async () => {
    await resize(5)
    expect([value('s1', 'F2'), value('s1', 'F3'), value('s2', 'A1')]).toEqual([16, 32, 16])
  })

  it('and keeps following the cells the table took in', async () => {
    await resize(5)
    sheet('s1').getRange('B6').setValue(4)
    await settle()
    expect([value('s1', 'F2'), value('s1', 'F3'), value('s2', 'A1')]).toEqual([20, 40, 20])
  })

  it('and in a recalculation of the whole workbook', async () => {
    await resize(5)
    api.getFormula().executeCalculation()
    await settle()
    expect([value('s1', 'F2'), value('s1', 'F3'), value('s2', 'A1')]).toEqual([16, 32, 16])
  })

  it('also when the table gets smaller and when the resize is undone', async () => {
    await resize(2)
    expect([value('s1', 'F2'), value('s2', 'A1')]).toEqual([11, 11])
    univer.__getInjector().get(IUniverInstanceService).focusUnit(UNIT)
    await api.undo()
    await settle()
    expect([value('s1', 'F2'), value('s2', 'A1')]).toEqual([13, 13])
  })

  it('reads each row its own cell, also in the rows the table took in', async () => {
    for (const row of [2, 3, 4, 5]) {
      sheet('s1').getRange(`H${row}`).setFormula('=Sales[[#This Row],[Qty]]*2')
    }
    await resize(5)
    sheet('s1').getRange('B3').setValue(7)
    sheet('s1').getRange('B5').setValue(4)
    await settle()
    expect([2, 3, 4, 5].map((row) => value('s1', `H${row}`))).toEqual([10, 14, 4, 8])
  })

  it('names the cells of the table once the table goes', async () => {
    sheet('s1').getRange('H3').setFormula('=Sales[[#This Row],[Qty]]*2&" Sales[Qty]"')
    await settle()
    pointFormulasAtCells({ univer, univerAPI: api } as never, 't1')
    await (sheet('s1') as unknown as { removeTable(id: string): Promise<boolean> }).removeTable(
      't1',
    )
    await settle()
    const formula = (id: string, cell: string) => sheet(id).getRange(cell).getFormula()
    expect(formula('s1', 'F2')).toBe('=SUM($B$2:$B$4)')
    expect(formula('s1', 'H3')).toBe('=$B3*2&" Sales[Qty]"')
    expect(formula('s2', 'A1')).toBe("=SUM('Data 1'!$B$2:$B$4)")
    sheet('s1').getRange('B3').setValue(7)
    await settle()
    expect([value('s1', 'F2'), value('s1', 'H3'), value('s2', 'A1')]).toEqual([
      14,
      '14 Sales[Qty]',
      14,
    ])
  })

  it('goes back in one undo with its header and totals cells', async () => {
    const editJournal = createEditJournal()
    writing(editJournal).tableAdds.push({
      sheetId: 's1',
      name: 'Sales',
      area: { startRow: 0, startColumn: 0, endRow: 4, endColumn: 1 },
      columnNames: ['Item', 'Qty'],
      totalsRow: true,
    } as never)
    const ctx = {
      univerRef: { current: { univer, univerAPI: api } },
      lazyWorkbookRef: { current: { file: { sheets: [] }, editJournal } },
      setMessage: vi.fn(),
      setPendingEdits: vi.fn(),
      refreshSelection: vi.fn(),
    } as unknown as TableDesignContext
    sheet('s1').getRange('A5').setValue('Total')
    sheet('s1').getRange('B5').setValue({ f: '=SUBTOTAL(109,B2:B4)' })
    sheet('s1').getRange('A2').activate()
    await settle()
    const seen = () => [
      ...['A5', 'B5', 'C1', 'A7', 'B7'].map((cell) => {
        const range = sheet('s1').getRange(cell)
        return range.getFormula() || (range.getValue() ?? null)
      }),
      value('s1', 'F2'),
      editJournal.tableAdds[0]!.area.endRow,
    ]
    const before = seen()
    expect(before).toEqual(['Total', '=SUBTOTAL(109,B2:B4)', null, null, null, 13, 4])

    handleTableDesignCommand(ctx, 'table-resize:A1:C7')
    await settle()
    sheet('s1').getRange('B6').setValue(4)
    await settle()
    const after = seen()
    // not before: the dialog has the focus while the table is resized
    univer.__getInjector().get(IUniverInstanceService).focusUnit(UNIT)
    expect(after).toEqual([null, null, 'Column3', 'Total', '=SUBTOTAL(109,B2:B6)', 17, 6])

    await api.undo()
    await api.undo()
    await settle()
    expect(seen()).toEqual(before)
    await api.redo()
    await api.redo()
    await settle()
    expect(seen()).toEqual(after)
  })

  it('reads the same column when the table moves an edge, and the new one by its header', async () => {
    const size = async (startColumn: number, endColumn: number) => {
      const range = { startRow: 0, startColumn, endRow: 3, endColumn }
      await (
        sheet('s1') as unknown as { setTableRange(id: string, range: object): Promise<boolean> }
      ).setTableRange('t1', range)
      await settle()
      return value('s1', 'F2')
    }
    sheet('s1').getRange('C1').setValue('Price')
    sheet('s1').getRange('C2').setValue(100)
    expect(await size(0, 2)).toBe(13)
    sheet('s1').getRange('G2').setFormula('=SUM(Sales[Price])')
    await settle()
    expect(value('s1', 'G2')).toBe(100)
    expect(await size(1, 2)).toBe(13)
    expect(value('s1', 'G2')).toBe(100)
    expect(await size(0, 1)).toBe(13)
  })

  it('reads the same column when a column before or in the table comes or goes', async () => {
    sheet('s2').getRange('A2').setFormula('=COUNTA(Sales[Item])')
    const totals: unknown[] = []
    // the formula is in F2, then moves with the columns
    const total = async (cell: string) => {
      await settle()
      expect(sheet('s1').getRange(cell).getFormula()).toBe('=SUM(Sales[Qty])')
      totals.push(value('s1', cell))
      expect(value('s2', 'A2')).toBe(3)
    }
    sheet('s1').insertColumnBefore(0)
    await total('G2')
    sheet('s1').getRange('C2').setValue(6)
    await total('G2')
    sheet('s1').insertColumnBefore(2)
    await total('H2')
    sheet('s1').deleteColumn(2)
    await total('G2')
    sheet('s1').deleteColumn(0)
    await total('F2')
    sheet('s1').getRange('B2').setValue(5)
    await total('F2')
    expect(totals).toEqual([13, 14, 14, 14, 14, 13])
  })
})
