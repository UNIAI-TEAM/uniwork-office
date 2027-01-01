import {
  AUTO_FULL_LOAD_MAX_GRID_CELLS,
  AUTO_FULL_LOAD_MAX_STORED_CELLS,
  FORMULA_MODE_MAX_CELLS,
  FULL_LOAD_MAX_CELLS,
  FULL_LOAD_MAX_GRID_CELLS,
  FULL_LOAD_MAX_STORED_CELLS,
  RECALC_ON_LOAD_MAX_STORED_CELLS,
} from './app-constants'

export interface CellCountedSheet {
  readonly progressive?: boolean | undefined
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

export function progressiveFullLoadMode(
  sheets: readonly CellCountedSheet[],
  recalcOnLoad = false,
): 'formulas' | 'values' | undefined {
  // A progressive header only supplies dimensions. Wait for EOF counts
  // delivered by ordinary reads without demanding any other sheet's index.
  if (sheets.some((sheet) => sheet.progressive && sheet.storedCellCount === undefined)) return
  const counts = workbookCellCounts(sheets)
  if (opensInFormulaMode(counts, recalcOnLoad)) return 'formulas'
  if (autoFullLoadsAtOpen(counts, sheets)) return 'values'
}

/// Formula mode preloads the whole workbook at open, so it is bounded like
/// Full Load and additionally by the formulas the engine must hold.
///
/// `recalcOnLoad` is the workbook's own `<calcPr fullCalcOnLoad="1"/>`: it has
/// declared its cached formula results stale, so the caches are not a display
/// source and the engine has to hold the formulas to show anything at all.
/// That buys a larger budget than the silent cap — but still a bounded one:
/// past RECALC_ON_LOAD_MAX_STORED_CELLS a full engine preload costs more than
/// the stale display, and the flag is left to the next Excel open.
export function opensInFormulaMode(counts: WorkbookCellCounts, recalcOnLoad = false): boolean {
  if (!fitsFullLoad(counts)) return false
  if (counts.storedCells <= FORMULA_MODE_MAX_CELLS) return true
  return recalcOnLoad && counts.storedCells <= RECALC_ON_LOAD_MAX_STORED_CELLS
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
