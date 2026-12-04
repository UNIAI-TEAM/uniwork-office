/**
 * Clipboard plain-text interop. Univer's copy joins raw cell text with
 * tabs — booleans land as 1/0 and embedded newlines go out unquoted (as bare
 * \r), so Excel/Numbers/scripts mis-parse the paste. Wrap the clipboard
 * service's content generation and rebuild the plain slice with Excel's TSV
 * conventions: TRUE/FALSE for booleans, CSV-style quoting for fields carrying
 * tabs/newlines/quotes, newlines normalized to \n.
 */
import {
  type Worksheet,
  CellValueType,
  IUniverInstanceService,
  extractPureTextFromCell,
  type ICellData,
} from '@univerjs/core'
import { ISheetClipboardService } from '@univerjs/preset-sheets-core'

import type { UniverRuntime } from './univer-state'

type ClipboardCell = ICellData & { displayV?: string }

/// One TSV field: booleans as TRUE/FALSE, newlines normalized to \n, and
/// CSV-style quoting when the text carries tabs/newlines/quotes.
export function clipboardField(cell: ClipboardCell | null | undefined): string {
  if (!cell) return ''
  if (
    cell.t === CellValueType.BOOLEAN &&
    (cell.v === null || cell.v === undefined || cell.v === '')
  ) {
    return ''
  }
  const text =
    cell.t === CellValueType.BOOLEAN
      ? Number(cell.v) === 0
        ? 'FALSE'
        : 'TRUE'
      : (cell.displayV ??
        // extractPureTextFromCell strips \r line breaks — keep string values
        // verbatim so embedded newlines survive to be quoted below
        (typeof cell.v === 'string' ? cell.v : extractPureTextFromCell(cell)))
  // Only normalize line endings: trailing newlines are significant cell
  // content and must survive (quoted) instead of being stripped.
  const normalized = text.replace(/\r\n|\r/g, '\n')
  return /[\t\n"]/.test(normalized) ? `"${normalized.replace(/"/g, '""')}"` : normalized
}

/// The whole plain-text clipboard slice: fields per (row, column) of the
/// copied discrete range (absolute coordinates, filtered rows already gone).
export function plainTextFromCells(
  rows: readonly number[],
  columns: readonly number[],
  cellAt: (row: number, column: number) => ClipboardCell | null | undefined,
): string {
  return rows
    .map((row) => columns.map((column) => clipboardField(cellAt(row, column))).join('\t'))
    .join('\n')
}

/** Same field values as Univer's Both-mode matrix, without building a second
 * rectangle containing every filtered row. Merge anchors carry raw data. */
export function worksheetTsv(
  worksheet: Worksheet,
  rows: readonly number[],
  cols: readonly number[],
): string {
  const hasMerges = worksheet.getMergeData().length > 0
  return plainTextFromCells(rows, cols, (row, col) => {
    const merge = hasMerges && worksheet.getMergedCell(row, col)
    if (merge && (row !== merge.startRow || col !== merge.startColumn)) return null
    const raw = worksheet.getCellRaw(row, col) ?? null
    if (!raw || merge || raw.t === CellValueType.BOOLEAN) return raw
    const display = worksheet.getCell(row, col)?.v
    return display == null ? raw : { ...raw, displayV: String(display) }
  })
}

export function installTsvClipboardFix(runtime: UniverRuntime): { dispose(): void } {
  const injector = runtime.univer.__getInjector()
  const instanceService = injector.get(IUniverInstanceService)
  const clipboardService = injector.get(ISheetClipboardService)
  const original = clipboardService.generateCopyContent.bind(clipboardService)
  clipboardService.generateCopyContent = (workbookId, worksheetId, range, options) => {
    const content = original(workbookId, worksheetId, range, options)
    // Special copies (formula-only) keep Univer's plain text.
    if (!content || (options?.copyHookType && options.copyHookType !== 'default-copy')) {
      return content
    }
    try {
      const worksheet = instanceService
        .getUniverSheetInstance(workbookId)
        ?.getSheetBySheetId(worksheetId)
      if (!worksheet) return content
      const { rows, cols } = content.discreteRange
      return { ...content, plain: worksheetTsv(worksheet, rows, cols) }
    } catch {
      return content
    }
  }
  return {
    dispose: () => {
      clipboardService.generateCopyContent = original
    },
  }
}
