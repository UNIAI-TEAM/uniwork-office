import { formatSheetQualifier } from '@genoffice/xlsx-gateway/gateway/xlsx-sheets'
import { unquoteSheetQualifier } from '@genoffice/xlsx-gateway/gateway/xlsx-structure'

/// Renames the sheet an in-workbook link (`#Sheet!A1`) points at. Links are
/// looser than formulas: Excel follows them without quotes and in any case, so
/// they are split the way the writer splits a hyperlink location.
export function renameLinkSheet(
  target: string,
  lookup: (name: string) => string | undefined,
): string {
  const match = /^#('(?:[^']|'')+'|[^'!]+)!([\s\S]*)$/.exec(target)
  if (!match?.[1]) return target
  const name = lookup(unquoteSheetQualifier(match[1]))
  return name === undefined ? target : `#${formatSheetQualifier(name)}!${match[2]}`
}
