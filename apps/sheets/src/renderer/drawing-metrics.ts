import type { WorkbookVisualObject } from '../shared/desktop-api'

/// Top-level two-cell anchors default to move-and-size. A real one-cell or
/// absolute anchor (and group children) encodes its extent in synthetic
/// offsets; hidden lines must never collapse that stored size.
export function sizesWithCells(visual: WorkbookVisualObject): boolean {
  return (
    visual.editAs === 'twoCell' ||
    (visual.editAs === undefined &&
      (visual.anchor.explicitTo === true || visual.id.startsWith('added-')))
  )
}

export interface SheetMetrics {
  readonly columnWidth: (index: number) => number
  readonly rowHeight: (index: number) => number
  readonly maxColumn: number
  readonly maxRow: number
}

interface WorksheetLike {
  getColumnWidth(index: number): number
  getRowHeight(index: number): number
  getMaxColumns(): number
  getMaxRows(): number
  getSheet(): {
    getConfig(): { defaultColumnWidth: number; defaultRowHeight: number }
    getColVisible(index: number): boolean
    getRowVisible(index: number): boolean
    getRowManager(): { getRowHeight(index: number): number }
  }
}

export const XLSX_MAX_COLUMN = 16383
export const XLSX_MAX_ROW = 1048575

/// Past the data-sized grid the sheet defaults apply (install grows the
/// grid to a committed anchor with exactly those sizes).
export function sheetMetrics(worksheet: WorksheetLike, visible: boolean): SheetMetrics {
  const sheet = worksheet.getSheet()
  const config = sheet.getConfig()
  const gridColumns = worksheet.getMaxColumns()
  const gridRows = worksheet.getMaxRows()
  return {
    columnWidth: (index) =>
      index < gridColumns
        ? visible && !sheet.getColVisible(index)
          ? 0
          : Math.max(worksheet.getColumnWidth(index), 1)
        : Math.max(config.defaultColumnWidth, 1),
    rowHeight: (index) =>
      index < gridRows
        ? visible && !sheet.getRowVisible(index)
          ? 0
          : // a filtered row answers 0 here; its own height is still in the row data
            Math.max(worksheet.getRowHeight(index) || sheet.getRowManager().getRowHeight(index), 1)
        : Math.max(config.defaultRowHeight, 1),
    maxColumn: XLSX_MAX_COLUMN,
    maxRow: XLSX_MAX_ROW,
  }
}

const ROW_GEOMETRY_MUTATIONS = new Set([
  'sheet.mutation.set-worksheet-row-height',
  'sheet.mutation.set-worksheet-row-auto-height',
  'sheet.mutation.set-row-hidden',
  'sheet.mutation.set-row-visible',
])

/// Whether a row mutation can move or resize one of the mounted drawings: it
/// names a row at or above the last row one of them reaches. Rows further down
/// leave them alone.
export function rowChangeReachesDrawings(
  mutationId: string,
  params: unknown,
  frames: readonly { readonly toRow: number }[],
): boolean {
  if (!ROW_GEOMETRY_MUTATIONS.has(mutationId) || frames.length === 0) return false
  const lastRow = Math.max(...frames.map((frame) => frame.toRow))
  const { ranges, rowsAutoHeightInfo } = (params ?? {}) as {
    ranges?: readonly { readonly startRow: number }[]
    rowsAutoHeightInfo?: readonly { readonly row: number }[]
  }
  return Boolean(
    ranges?.some((range) => range.startRow <= lastRow) ||
    rowsAutoHeightInfo?.some((info) => info.row <= lastRow),
  )
}
