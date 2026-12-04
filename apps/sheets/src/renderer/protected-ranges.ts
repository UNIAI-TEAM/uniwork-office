/// Allow-edit ranges are kept in current screen coordinates on
/// LazyWorkbookState: mapped from file space once on load,
/// then incrementally through each recorded structural op — so the
/// dialog and the save read them without further translation (the save's
/// protectedRanges rewrite runs after structural replay).

import { columnLabel, parseRange } from '@genoffice/xlsx-gateway/domain/cell-address'
import type { StructuralJournalOp } from './edit-journal'
import { fileRangeToScreenRange, fileRangeToScreenRanges } from './view-transform'

export interface ProtectedRangeEntry {
  readonly name: string
  readonly sqref: string
  readonly hasPassword: boolean
}

function formatArea(area: {
  startRow: number
  endRow: number
  startColumn: number
  endColumn: number
}): string {
  const start = `${columnLabel(area.startColumn)}${area.startRow + 1}`
  if (area.startRow === area.endRow && area.startColumn === area.endColumn) return start
  return `${start}:${columnLabel(area.endColumn)}${area.endRow + 1}`
}

interface Area {
  startRow: number
  endRow: number
  startColumn: number
  endColumn: number
}

function mapArea(area: Area, ops: readonly StructuralJournalOp[]): Area[] {
  const moved = fileRangeToScreenRange(ops, area)
  if (!moved) return []
  if (!ops.some((op) => op.kind === 'move-rows')) return [moved]
  // Keep the existing column-insertion policy, but grant only the rows that
  // actually moved with this range. Work in spans even for a whole column.
  const rows = fileRangeToScreenRanges(ops.filter(op => op.kind.endsWith('-rows')), area)
    .sort((a, b) => a.startRow - b.startRow)
  const areas: Area[] = []
  for (const { startRow, endRow } of rows) {
    const last = areas.at(-1)
    if (last && last.endRow + 1 === startRow) last.endRow = endRow
    else areas.push({ ...moved, startRow, endRow })
  }
  return areas
}

/// Maps a sqref (one or more space-separated A1 areas) through structural
/// ops; fully deleted areas drop out, an unparseable area stays verbatim.
/// null when nothing survives.
function mapSqref(sqref: string, ops: readonly StructuralJournalOp[]): string | null {
  const parts = sqref
    .split(/\s+/)
    .filter((part) => part !== '')
    .flatMap((part) => {
      let area
      try {
        area = parseRange(part.replaceAll('$', ''))
      } catch {
        return [part]
      }
      return mapArea(area, ops).map(formatArea)
    })
  return parts.length === 0 ? null : parts.join(' ')
}

/// Ranges with every area deleted drop out entirely.
export function mapProtectedRanges(
  ranges: readonly ProtectedRangeEntry[],
  ops: readonly StructuralJournalOp[],
): ProtectedRangeEntry[] {
  if (ops.length === 0) return [...ranges]
  const mapped: ProtectedRangeEntry[] = []
  for (const range of ranges) {
    const sqref = mapSqref(range.sqref, ops)
    if (sqref !== null) mapped.push({ ...range, sqref })
  }
  return mapped
}
