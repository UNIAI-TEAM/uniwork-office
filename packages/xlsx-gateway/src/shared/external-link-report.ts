import { z } from 'zod'

/// One link as the read-only listing carries it. Deliberately no `reachable`:
/// listing the links must not probe the targets on disk (a dead network share
/// can block the open), so reachability is answered only by the explicit
/// update.
const externalLinkListStatusSchema = z
  .object({
    index: z.number().int().positive(),
    rawTarget: z.string(),
    source: z.string().nullable(),
    sheetNames: z.array(z.string()),
  })
  .strict()
export type ExternalLinkListStatus = z.infer<typeof externalLinkListStatusSchema>

/// One row of the links panel: the listing's fields, plus the update's
/// reachability verdict once it has run.
export type ExternalLinkRow = ExternalLinkListStatus & { readonly reachable?: boolean }

const externalLinkStatusSchema = externalLinkListStatusSchema.extend({ reachable: z.boolean() })
export const externalLinkStatusesSchema = z.array(externalLinkStatusSchema)
export type ExternalLinkStatus = z.infer<typeof externalLinkStatusSchema>

/// The panel's non-probing listing (the sidecar's `list_external_links`).
export const externalLinksResultSchema = z
  .object({ links: z.array(externalLinkListStatusSchema) })
  .strict()
export type ExternalLinksResult = z.infer<typeof externalLinksResultSchema>

/// The kinds an external-formula cell's value can have: the save path writes a
/// boolean as `t="b"` and an error as `t="e"` instead of spelling them as a
/// text cache.
const externalLinkCellKindSchema = z.enum(['number', 'text', 'boolean', 'error'])
export type ExternalLinkCellKind = z.infer<typeof externalLinkCellKindSchema>

// One external-formula cell of an update report. `row` and `column` are
// 0-based in the report; IronCalc, which computed the value, addresses the
// same cells 1-based. `kind` is absent when the cell has no usable value (a
// formula the file never cached), so the host keeps the cell's own cache.
const externalLinkCellSchema = z
  .object({
    sheet: z.string(),
    row: z.number().int().nonnegative(),
    column: z.number().int().nonnegative(),
    formatted: z.string(),
    number: z.number().nullable().optional(),
    kind: externalLinkCellKindSchema.optional(),
    formula: z.string(),
  })
  .strict()
export type ExternalLinkCell = z.infer<typeof externalLinkCellSchema>

export const externalLinksUpdateResultSchema = z
  .object({
    links: externalLinkStatusesSchema,
    cells: z.array(externalLinkCellSchema),
  })
  .strict()
export type ExternalLinksUpdateResult = z.infer<typeof externalLinksUpdateResultSchema>

/** An absent native result leaves the file cache untouched. */
export function externalLinkCacheValue(
  cell: ExternalLinkCell,
): number | boolean | string | { error: string } | null {
  switch (cell.kind) {
    case 'number': {
      const value = cell.number ?? (cell.formatted.trim() ? Number(cell.formatted) : NaN)
      return Number.isFinite(value) ? value : null
    }
    case 'boolean':
      return /^(?:true|1)$/i.test(cell.formatted)
    case 'error':
      return { error: cell.formatted }
    case 'text':
      return cell.formatted
    default:
      return null
  }
}
