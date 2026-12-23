import { describe, expect, it } from 'vitest'

import { deleteTableRows, moveTableRows, type TableRows } from '../src/gateway/table-rows'

/// Every expectation below was read off desktop Excel.
const plain: TableRows = { startRow: 0, endRow: 5, headerRows: 1, totalsRows: 0 }
const totals: TableRows = { startRow: 0, endRow: 6, headerRows: 1, totalsRows: 1 }
const headerless: TableRows = { startRow: 1, endRow: 5, headerRows: 0, totalsRows: 0 }

describe('deleteTableRows', () => {
  it('deletes the table with all its rows', () => {
    expect(deleteTableRows(plain, 0, 5)).toEqual({ table: null })
    expect(deleteTableRows(totals, 0, 9)).toEqual({ table: null })
    expect(deleteTableRows(headerless, 1, 5)).toEqual({ table: null })
  })

  it('refuses the header row while the rest stays', () => {
    expect(deleteTableRows(plain, 0, 0)).toEqual({ refusal: 'header-deleted' })
    expect(deleteTableRows(plain, 0, 2)).toEqual({ refusal: 'header-deleted' })
  })

  it('refuses to empty the table', () => {
    expect(deleteTableRows(plain, 1, 5)).toEqual({ refusal: 'no-data-rows' })
    expect(deleteTableRows(totals, 1, 6)).toEqual({ refusal: 'no-data-rows' })
    expect(deleteTableRows({ ...headerless, totalsRows: 1 }, 1, 4)).toEqual({
      refusal: 'no-data-rows',
    })
  })

  it('turns the totals off with their row', () => {
    expect(deleteTableRows(totals, 6, 6)).toEqual({ table: plain })
    expect(deleteTableRows(totals, 5, 6)).toEqual({ table: { ...plain, endRow: 4 } })
  })

  it('shrinks and shifts', () => {
    expect(deleteTableRows(plain, 2, 3)).toEqual({ table: { ...plain, endRow: 3 } })
    expect(deleteTableRows(plain, 4, 8)).toEqual({ table: { ...plain, endRow: 3 } })
    expect(deleteTableRows(plain, 6, 8)).toEqual({ table: plain })
    expect(deleteTableRows({ ...plain, startRow: 3, endRow: 8 }, 0, 1)).toEqual({
      table: { ...plain, startRow: 1, endRow: 6 },
    })
    expect(deleteTableRows(headerless, 1, 1)).toEqual({ table: { ...headerless, endRow: 4 } })
  })
})

describe('moveTableRows', () => {
  it('reorders data rows, down to just below the last one', () => {
    expect(moveTableRows(plain, 2, 1, 5)).toEqual({ table: plain })
    expect(moveTableRows(plain, 2, 1, 6)).toEqual({ table: plain })
    expect(moveTableRows(totals, 2, 1, 6)).toEqual({ table: totals })
    expect(moveTableRows(headerless, 1, 1, 4)).toEqual({ table: headerless })
  })

  it('takes in an outside row dropped among the data', () => {
    expect(moveTableRows(plain, 11, 1, 3)).toEqual({ table: { ...plain, endRow: 6 } })
    expect(moveTableRows(plain, 11, 1, 1)).toEqual({ table: { ...plain, endRow: 6 } })
    expect(moveTableRows(plain, 6, 1, 3)).toEqual({ table: { ...plain, endRow: 6 } })
    expect(moveTableRows(totals, 11, 1, 6)).toEqual({ table: { ...totals, endRow: 7 } })
    const lower = { ...plain, startRow: 1, endRow: 6 }
    expect(moveTableRows(lower, 0, 1, 4)).toEqual({ table: { ...plain, endRow: 6 } })
  })

  it('moves a whole table and leaves one the rows only pass', () => {
    expect(moveTableRows(plain, 0, 6, 9)).toEqual({
      table: { ...plain, startRow: 3, endRow: 8 },
    })
    expect(moveTableRows(plain, 12, 1, 0)).toEqual({
      table: { ...plain, startRow: 1, endRow: 6 },
    })
    expect(moveTableRows(plain, 12, 1, 6)).toEqual({ table: plain })
    expect(moveTableRows(plain, 12, 1, 20)).toEqual({ table: plain })
  })

  it('refuses to rearrange the header, the totals or rows out of the table', () => {
    expect(moveTableRows(plain, 0, 1, 3)).toEqual({ refusal: 'header-moved' })
    expect(moveTableRows(plain, 0, 1, 9)).toEqual({ refusal: 'header-moved' })
    expect(moveTableRows(totals, 6, 1, 3)).toEqual({ refusal: 'totals-moved' })
    expect(moveTableRows(plain, 2, 1, 0)).toEqual({ refusal: 'data-moved-out' })
    expect(moveTableRows(plain, 2, 1, 9)).toEqual({ refusal: 'data-moved-out' })
    expect(moveTableRows(totals, 2, 1, 7)).toEqual({ refusal: 'data-moved-out' })
    expect(moveTableRows(plain, 5, 2, 2)).toEqual({ refusal: 'data-moved-out' })
  })
})
