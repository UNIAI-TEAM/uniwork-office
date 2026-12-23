import { escapeXmlText } from './xlsx-defined-names'
import { decodeXmlText } from './xlsx-escapes'
import { escapeRegExp } from './xlsx-sheets'
import { BRACKETS } from './xlsx-structure'

/// Formula text around table names: string literals, quoted sheet names and
/// bracketed column specifiers are text, not table names.
export const FORMULA_TEXT = `"[^"]*"|&quot;[\\s\\S]*?&quot;|'[^']*'|&apos;[\\s\\S]*?&apos;|${BRACKETS}`

const FORMULA_ELEMENT =
  /(<((?:[A-Za-z_][\w.-]*:)?(?:f|formula[12]?|definedName|calculatedColumnFormula|totalsRowFormula))\b(?:[^>]*[^/>])?>)([\s\S]*?)(<\/\2>)/g

/// What a structural change deleted from the workbook's tables. `columns` is
/// null when the whole table went.
export interface DeletedTableParts {
  readonly tableName: string
  readonly columns: readonly string[] | null
}

/// Turns every reference to a deleted table or table column into #REF!, as
/// Excel does: Excel refuses to open a file whose formula names one that is
/// gone.
export function dropTableReferences(xml: string, deleted: readonly DeletedTableParts[]): string {
  const drop = tableReferenceDropper(deleted)
  return xml.replace(
    FORMULA_ELEMENT,
    (full, open: string, _tag: string, body: string, close: string) => {
      const formula = decodeXmlText(body)
      const kept = drop(formula)
      return kept === formula ? full : `${open}${escapeXmlText(kept)}${close}`
    },
  )
}

/// The same for formula text that is not in the file yet.
export function tableReferenceDropper(
  deleted: readonly DeletedTableParts[],
): (formula: string) => string {
  if (deleted.length === 0) return (formula) => formula
  const names = [...new Set(deleted.map((entry) => entry.tableName))]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}_.\\\\!])(${names.join('|')})(${BRACKETS}|(?![\\p{L}\\p{N}_.\\\\(!\\[]))|${FORMULA_TEXT}`,
    'giu',
  )
  const isGone = (tableName: string, specifier: string): boolean => {
    const columns = specifierColumns(specifier)
    return deleted.some(
      (entry) =>
        entry.tableName.toLowerCase() === tableName.toLowerCase() &&
        (entry.columns === null ||
          entry.columns.some((column) => columns.includes(column.toLowerCase()))),
    )
  }
  return (formula) =>
    formula.replace(
      pattern,
      (match: string, tableName: string | undefined, specifier: string | undefined) =>
        tableName !== undefined && isGone(tableName, specifier ?? '') ? '#REF!' : match,
    )
}

/// Column names a specifier like `[[#This Row],[Price]:[Tax]]` mentions, in
/// lower case, without the `'` that escapes special characters.
function specifierColumns(specifier: string): string[] {
  const inner = specifier.slice(1, -1)
  const parts = /^@?\[/.test(inner)
    ? [...inner.matchAll(/\[((?:'.|[^[\]'])*)\]/g)].map((match) => match[1] ?? '')
    : [inner.replace(/^@/, '')]
  return parts.map((part) => part.replace(/'(.)/g, '$1').toLowerCase())
}
