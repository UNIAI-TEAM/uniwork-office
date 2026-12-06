import { expect, it, vi } from 'vitest'
import { serializeActiveSheetCsv, type CsvWorksheet } from '../src/renderer/csv-export'

it('keeps stored manual breaks on in-place CSV save without changing display export or formula values', () => {
  const stored = 'said "yes"\nnext'
  const shown = 'said "yes"next\r\n'
  const getCellRaw = vi.fn((_row: number, col: number) =>
    col === 0 ? { v: stored, p: {} } : { v: 'other\nvalue', p: {}, f: '=A1' },
  )
  const sheet = {
    getLastRow: () => 0,
    getLastColumn: () => 2,
    getSheetId: () => 's1',
    getSheet: () => ({ getCellRaw }),
    getRange: () => ({ getDisplayValues: () => [[shown, 'computed\r\n', 'plain']] }),
  } as unknown as CsvWorksheet
  expect(serializeActiveSheetCsv(sheet, null)).toBe(
    '"said ""yes""next\n","computed\n",plain\r\n',
  )
  expect(getCellRaw).not.toHaveBeenCalled()
  expect(serializeActiveSheetCsv(sheet, null, false, undefined, true)).toBe(
    '"said ""yes""\nnext","computed\n",plain\r\n',
  )
  expect(getCellRaw.mock.calls).toEqual([
    [0, 0],
    [0, 1],
  ])
})
