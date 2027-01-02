import type { Command } from '@tiptap/pm/state'
import type { TableAutoFitMode, TablePreferredWidth } from '@genoffice/docx-engine'
import { layoutPreferredWidth, preferredWidthOf, tableAutoFitModeOf } from '../table-layout'
import { pmTableToModel, type PmNode as PmNodeJson } from './convert'
import { drawnGridWidths, targetFromSelection, writeCellWidths } from './table-sizing'

// Kept apart from table-sizing.ts: that module sits under the editor's extension list,
// and importing convert.ts from there closes a loop that leaves extensions undefined.

const samePreferredWidth = (a: TablePreferredWidth, b: TablePreferredWidth) =>
  a.type === 'dxa' && b.type === 'dxa'
    ? Math.round(a.twips) === Math.round(b.twips)
    : a.type === 'pct' && b.type === 'pct'
      ? Math.round(a.pct * 50) === Math.round(b.pct * 50)
      : a.type === b.type

/**
 * Table Properties > Table > Preferred width (w:tblW). `mode` is the AutoFit choice it
 * goes with; off a fixed layout, 100% is AutoFit Window and any other width autofits.
 */
export function setTablePreferredWidth(
  width: TablePreferredWidth,
  maxWidthPx: number,
  mode?: TableAutoFitMode,
): Command {
  return (state, dispatch) => {
    const target = targetFromSelection(state)
    if (!target) return false
    const attrs = target.table.attrs
    const wasFixed = tableAutoFitModeOf(attrs) === 'fixed'
    const fixed = mode ? mode === 'fixed' : wasFixed
    if (fixed === wasFixed && samePreferredWidth(width, preferredWidthOf(attrs))) return true
    const grid = drawnGridWidths(state, target, maxWidthPx)
    if (!grid) return false
    const laid = layoutPreferredWidth(
      {
        ...pmTableToModel(target.table.toJSON() as PmNodeJson),
        cellMarTwips: attrs.cellMar ?? undefined,
        indentTwips: Number(attrs.indentTwips) || 0,
      },
      grid.map((px) => px * 15),
      width,
      fixed,
      maxWidthPx * 15,
    )
    const widths = laid.colWidthsTwips!.map((twips) => Math.round((twips / 15) * 100) / 100)
    const total = Math.round(widths.reduce((sum, px) => sum + px, 0) * 100) / 100
    const window = width.type === 'pct' && Math.round(width.pct * 50) === 5000
    dispatch?.(
      writeCellWidths(state, state.tr, target, widths).setNodeMarkup(
        target.tableStart - 1,
        undefined,
        {
          ...attrs,
          tblWidth: width,
          tblWidthEdited: true,
          tblAutoFit: fixed ? 'fixed' : window ? 'window' : 'contents',
          ...(fixed === wasFixed ? {} : { tblAutoFitEdited: true }),
          tblFixedLayout: fixed,
          tblDxaWidth: !fixed && width.type === 'dxa',
          tblDrawFixed: false,
          tblOverWide: total > maxWidthPx + 1,
          colWidthsPct: laid.colWidthsPct,
          widthPct: laid.widthPct ?? null,
          widthPx: laid.widthPct ? null : total,
          ...(attrs.tblFloatWidthPx ? { tblFloatWidthPx: Math.round(total) } : {}),
        },
      ),
    )
    return true
  }
}
