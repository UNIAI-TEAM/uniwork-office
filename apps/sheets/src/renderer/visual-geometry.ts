/**
 * Pixel ⇄ anchor conversion for installed floating objects: the arrange
 * commands work on sheet-pixel boxes and write back twoCellAnchor markers.
 */
import type { WorkbookVisualObject } from '../shared/desktop-api'
import type { ArrangeBox } from './visual-arrange'
import { EMU_PER_PIXEL, markerFrom, walkMarker, type InstalledVisualFrame } from './WorkbookVisuals'

import type { SheetMetrics } from './drawing-metrics'

function originOf(index: number, sizeOf: (index: number) => number): number {
  let total = 0
  for (let at = 0; at < index; at += 1) total += sizeOf(at)
  return total
}

export function frameBox(frame: InstalledVisualFrame, metrics: SheetMetrics): ArrangeBox {
  return {
    id: frame.visual.id,
    x: originOf(frame.fromColumn, metrics.columnWidth) + frame.marginX,
    y: originOf(frame.fromRow, metrics.rowHeight) + frame.marginY,
    width: frame.width,
    height: frame.height,
  }
}

export function cellOrigin(
  row: number,
  column: number,
  metrics: SheetMetrics,
): { x: number; y: number } {
  return { x: originOf(column, metrics.columnWidth), y: originOf(row, metrics.rowHeight) }
}

/// twoCellAnchor markers for a sheet-pixel box (both markers walked from
/// cell A1, so the result is fully normalized).
export function anchorForBox(
  box: { x: number; y: number; width: number; height: number },
  metrics: SheetMetrics,
  spanMetrics = metrics,
): WorkbookVisualObject['anchor'] {
  const fromX = walkMarker(
    markerFrom(0, 0),
    Math.max(0, box.x),
    metrics.columnWidth,
    metrics.maxColumn,
  )
  const fromY = walkMarker(markerFrom(0, 0), Math.max(0, box.y), metrics.rowHeight, metrics.maxRow)
  const toX = walkMarker(fromX, Math.max(1, box.width), spanMetrics.columnWidth, metrics.maxColumn)
  const toY = walkMarker(fromY, Math.max(1, box.height), spanMetrics.rowHeight, metrics.maxRow)
  return {
    fromRow: fromY.index,
    fromColumn: fromX.index,
    fromRowOffset: Math.round(fromY.offset * EMU_PER_PIXEL),
    fromColumnOffset: Math.round(fromX.offset * EMU_PER_PIXEL),
    toRow: toY.index,
    toColumn: toX.index,
    toRowOffset: Math.round(toY.offset * EMU_PER_PIXEL),
    toColumnOffset: Math.round(toX.offset * EMU_PER_PIXEL),
  }
}
