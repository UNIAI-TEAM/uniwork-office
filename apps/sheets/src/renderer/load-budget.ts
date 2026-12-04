import {
  FORMULA_MODE_MAX_CELLS,
  FULL_LOAD_MAX_CELLS,
  FULL_LOAD_MAX_GRID_CELLS,
  FULL_LOAD_MAX_STORED_CELLS,
} from './app-constants'

export interface CellCountedSheet {
  readonly rowCount: number
  readonly columnCount: number
  readonly storedCellCount?: number | undefined
  readonly valueCellCount?: number | undefined
  readonly valueRowCount?: number | undefined
  readonly valueColumnCount?: number | undefined
}

export interface WorkbookCellCounts {
  /// Value/formula extents, or the full bounding box for older sidecars.
  readonly gridCells: number
  /// Sum of stored cells; falls back to gridCells per sheet when the sidecar
  /// did not report a count (older binary).
  readonly storedCells: number
  readonly valueCells: number
}

export function workbookCellCounts(sheets: readonly CellCountedSheet[]): WorkbookCellCounts {
  let gridCells = 0
  let storedCells = 0
  let valueCells = 0
  for (const sheet of sheets) {
    const grid = sheet.rowCount * sheet.columnCount
    const stored = sheet.storedCellCount ?? grid
    gridCells +=
      sheet.valueRowCount !== undefined && sheet.valueColumnCount !== undefined
        ? sheet.valueRowCount * sheet.valueColumnCount
        : grid
    storedCells += stored
    valueCells += sheet.valueCellCount ?? stored
  }
  return { gridCells, storedCells, valueCells }
}

/// Formula mode preloads the whole workbook at open, so it is bounded like
/// Full Load and additionally by the formulas the engine must hold.
export function opensInFormulaMode(counts: WorkbookCellCounts): boolean {
  return counts.storedCells <= FORMULA_MODE_MAX_CELLS && fitsFullLoad(counts)
}

/// Keep separate bounds on values, stored styles and dense value extents.
export function fitsFullLoad(counts: WorkbookCellCounts): boolean {
  return (
    counts.valueCells <= FULL_LOAD_MAX_CELLS &&
    counts.storedCells <= FULL_LOAD_MAX_STORED_CELLS &&
    counts.gridCells <= FULL_LOAD_MAX_GRID_CELLS
  )
}

/** A background load scans physical row blocks, even when the value box is small. */
export function autoFullLoadsAtOpen(
  counts: WorkbookCellCounts,
  sheets: readonly CellCountedSheet[],
): boolean {
  return (
    fitsFullLoad(counts) &&
    counts.storedCells <= 500_000 &&
    sheets.reduce((cells, sheet) => cells + sheet.rowCount * sheet.columnCount, 0) <= 2_000_000
  )
}
