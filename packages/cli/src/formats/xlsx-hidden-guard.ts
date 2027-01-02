import { redactGuardForWorkbook } from '../../../../apps/sheets/src/renderer/ai/redact-guard'
import type { RedactionIndex } from '../../../../apps/sheets/src/renderer/ai/redact'
import { columnIndex } from '@genoffice/xlsx-gateway/domain/cell-address'
import { hiddenAreas } from './xlsx'

interface Sheet {
  readonly id: string
  readonly name: string
}

/** Why one of these ops must not run, or null. `sheets` as the file names them. */
export type HiddenCellGuard = (
  ops: readonly Record<string, unknown>[],
  sheets: readonly Sheet[],
) => string | null

/**
 * Keeps a batch off the cells a workbook hides from the AI, as the app does for
 * Mind: a caller saw them only as `{{label}}`. Null when nothing is hidden.
 */
export async function hiddenCellGuard(path: string): Promise<HiddenCellGuard | null> {
  const hidden = await hiddenAreas(path)
  if (!hidden) return null
  const { areas, names } = hidden
  return (ops, sheets) => {
    const areasOf = (id: string) => areas.get(sheets.find((s) => s.id === id)?.name ?? '') ?? []
    const index: RedactionIndex = {
      isEmpty: false,
      sheetIds: sheets.filter(({ id }) => areasOf(id).length > 0).map(({ id }) => id),
      labelAt: () => null,
      labelsFor: () => [],
      marksFor: areasOf,
    }
    const refusal = redactGuardForWorkbook(ops, index, sheets, names)
    if (refusal) return refusal.reason
    // the app carries its marks along with these; a file written here has them where they were
    for (const op of ops) {
      const marks = areasOf(String(op.sheetId ?? ''))
      const row = op.op === 'delete_rows' ? Number(op.row) - 1 : Infinity
      const column = op.op === 'delete_cols' ? columnIndex(String(op.column)) : Infinity
      if (
        marks.some((mark) => mark.endRow >= row || mark.endColumn >= column) ||
        (op.op === 'rename_sheet' && marks.length > 0)
      )
        return `${String(op.op)} would part cells hidden from the AI from the record that hides them; do it in UniWork Office`
    }
    return null
  }
}
