import { describe, expect, it } from 'vitest'

import {
  FORMULA_MODE_MAX_CELLS,
  FULL_LOAD_MAX_CELLS,
  FULL_LOAD_MAX_GRID_CELLS,
  FULL_LOAD_MAX_STORED_CELLS,
  RECALC_ON_LOAD_MAX_STORED_CELLS,
} from '../src/renderer/app-constants'
import {
  autoFullLoadsAtOpen,
  fitsFullLoad,
  opensInFormulaMode,
  workbookCellCounts,
} from '../src/renderer/load-budget'

describe('background full load', () => {
  it('loads a modest streamed workbook but leaves a costly styled or sparse one on demand', () => {
    const modest = { rowCount: 1_200, columnCount: 105, storedCellCount: 126_000 }
    expect(opensInFormulaMode(workbookCellCounts([modest]))).toBe(false)
    for (const [sheet, automatic] of [
      [modest, true],
      [{ rowCount: 10_000, columnCount: 100, storedCellCount: 500_001 }, false],
      [{ ...modest, rowCount: 100_000, valueRowCount: 1_200, valueColumnCount: 105 }, false],
    ] as const) {
      const counts = workbookCellCounts([sheet])
      expect(fitsFullLoad(counts)).toBe(true)
      expect(autoFullLoadsAtOpen(counts, [sheet])).toBe(automatic)
    }
  })
})

describe('workbookCellCounts', () => {
  it('sums the bounding box and the stored count separately', () => {
    const counts = workbookCellCounts([
      { rowCount: 50_000, columnCount: 5_600, storedCellCount: 249_000 },
      { rowCount: 10, columnCount: 10, storedCellCount: 7 },
    ])
    expect(counts.gridCells).toBe(280_000_100)
    expect(counts.storedCells).toBe(249_007)
  })

  it('falls back to the bounding box for sheets without a reported count', () => {
    const counts = workbookCellCounts([
      { rowCount: 100, columnCount: 10 },
      { rowCount: 10, columnCount: 10, storedCellCount: 0 },
    ])
    expect(counts.storedCells).toBe(1_000)
  })
})

describe('load decisions', () => {
  it('budgets value cells separately from styled blanks beyond the data', () => {
    const counts = workbookCellCounts([
      {
        rowCount: 50_000,
        columnCount: 500,
        storedCellCount: 1_500_000,
        valueCellCount: 100_000,
        valueRowCount: 2_000,
        valueColumnCount: 50,
      },
    ])
    expect(counts).toEqual({ gridCells: 100_000, storedCells: 1_500_000, valueCells: 100_000 })
    expect(fitsFullLoad(counts)).toBe(true)
    expect(opensInFormulaMode(counts)).toBe(false)
  })

  it('keeps the stored-cell ceiling even for style-only workbooks', () => {
    expect(
      fitsFullLoad(
        workbookCellCounts([
          {
            rowCount: 100_000,
            columnCount: 25,
            storedCellCount: FULL_LOAD_MAX_STORED_CELLS + 1,
            valueCellCount: 0,
            valueRowCount: 0,
            valueColumnCount: 0,
          },
        ]),
      ),
    ).toBe(false)
  })

  it('requires both value extents before relaxing the old bounding-box fallback', () => {
    const counts = workbookCellCounts([
      {
        rowCount: 50_000,
        columnCount: 500,
        storedCellCount: 100,
        valueCellCount: 50,
        valueRowCount: 10,
      },
    ])
    expect(counts.gridCells).toBe(25_000_000)
    expect(fitsFullLoad(counts)).toBe(false)
  })

  it('a sparse sheet fully loads while its box stays within the dense-install ceiling', () => {
    const counts = workbookCellCounts([
      { rowCount: 25_000, columnCount: 100, storedCellCount: 249_000 },
    ])
    expect(counts.gridCells).toBeGreaterThan(FULL_LOAD_MAX_CELLS / 4)
    expect(fitsFullLoad(counts)).toBe(true)
    expect(opensInFormulaMode(counts)).toBe(false)
  })

  it('a box past the ceiling is too large however few cells it stores', () => {
    const counts = workbookCellCounts([
      { rowCount: 50_000, columnCount: 5_600, storedCellCount: 249_000 },
    ])
    expect(counts.gridCells).toBeGreaterThan(FULL_LOAD_MAX_GRID_CELLS)
    expect(fitsFullLoad(counts)).toBe(false)
    expect(
      opensInFormulaMode(
        workbookCellCounts([{ rowCount: 50_000, columnCount: 5_600, storedCellCount: 10 }]),
      ),
    ).toBe(false)
  })

  it('a few stored cells in a wide box open in formula mode', () => {
    const counts = workbookCellCounts([
      { rowCount: 1_000, columnCount: 1_000, storedCellCount: FORMULA_MODE_MAX_CELLS },
    ])
    expect(opensInFormulaMode(counts)).toBe(true)
    expect(
      opensInFormulaMode(
        workbookCellCounts([
          { rowCount: 1_000, columnCount: 1_000, storedCellCount: FORMULA_MODE_MAX_CELLS + 1 },
        ]),
      ),
    ).toBe(false)
  })

  it('a dense sheet past the cap is too large even with a small box', () => {
    const counts = workbookCellCounts([
      { rowCount: 2_000, columnCount: 600, storedCellCount: FULL_LOAD_MAX_CELLS + 1 },
    ])
    expect(fitsFullLoad(counts)).toBe(false)
  })

  it('totals across sheets decide, not the largest sheet', () => {
    const half = Math.ceil(FULL_LOAD_MAX_CELLS / 2) + 1
    const counts = workbookCellCounts([
      { rowCount: 1, columnCount: 1, storedCellCount: half },
      { rowCount: 1, columnCount: 1, storedCellCount: half },
    ])
    expect(fitsFullLoad(counts)).toBe(false)
  })
})

describe('recalculate on open', () => {
  it('a workbook past the silent cap opens in formula mode when it declares its caches stale', () => {
    const counts = workbookCellCounts([
      { rowCount: 2_000, columnCount: 60, storedCellCount: FORMULA_MODE_MAX_CELLS + 36_909 },
    ])
    expect(opensInFormulaMode(counts)).toBe(false)
    expect(opensInFormulaMode(counts, true)).toBe(true)
  })

  it('the wider budget still ends', () => {
    const counts = workbookCellCounts([
      { rowCount: 20_000, columnCount: 60, storedCellCount: RECALC_ON_LOAD_MAX_STORED_CELLS + 1 },
    ])
    expect(opensInFormulaMode(counts, true)).toBe(false)
  })

  it('never widens the full-load ceiling', () => {
    const counts = workbookCellCounts([
      { rowCount: 50_000, columnCount: 5_600, storedCellCount: 1_000 },
    ])
    expect(fitsFullLoad(counts)).toBe(false)
    expect(opensInFormulaMode(counts, true)).toBe(false)
  })
})
