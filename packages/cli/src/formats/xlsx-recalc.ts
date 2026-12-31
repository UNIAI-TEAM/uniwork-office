/**
 * Formula text helpers for `sheet recalc`. The local engine answers `#NAME?` for
 * a function it does not have, and a formula like IFERROR(…) turns that answer
 * into an ordinary value, so a result alone does not show it was computed.
 */

/** Error results that mean the engine did not compute the formula. */
export const ENGINE_FAILURES: ReadonlySet<string> = new Set([
  '#NAME?',
  '#ERROR!',
  '#N/IMPL!',
  '#CIRC!',
])

const QUOTED = `"(?:[^"]|"")*"|'(?:[^']|'')*'`

/** The formula without its texts, quoted sheet names and bracketed parts. */
function bareCode(formula: string): string {
  let code = formula.replace(new RegExp(QUOTED, 'g'), ' ')
  // structured references nest brackets, and a column name may hold parentheses
  for (let previous = ''; previous !== code;) {
    previous = code
    code = code.replace(/\[[^[\]]*\]/g, ' ')
  }
  return code
}

const WORD = /(?<![\p{L}\p{N}_.\\$])[\p{L}_\\][\p{L}\p{N}_.\\?]*/gu

/** The names a formula calls as functions, as written (with any `_xlfn.` prefix). */
export function calledFunctions(formula: string): string[] {
  const code = bareCode(formula)
  return [...code.matchAll(WORD)]
    .filter((match) => /^\s*\(/.test(code.slice(match.index + match[0].length)))
    .map((match) => match[0])
}

/** The other words of a formula: defined names, but also cell addresses and TRUE. */
export function usedNames(formula: string): string[] {
  const code = bareCode(formula)
  return [...code.matchAll(WORD)]
    .filter((match) => !/^\s*[(!]/.test(code.slice(match.index + match[0].length)))
    .map((match) => match[0])
}

/** Whether a defined name stands for one cell or range on a sheet, the only kind the engine reads. */
export function isPlainRange(definition: string): boolean {
  const cell = '\\$?[A-Z]{1,3}\\$?\\d+'
  return new RegExp(
    `^=?(?:'(?:[^'\\[\\]]|'')+'|[\\p{L}\\p{N}_.]+)!${cell}(?::${cell})?$`,
    'iu',
  ).test(definition.trim())
}

/** Whether a formula reads another workbook (`[1]Sheet1!A1`, `'[1]My sheet'!A1`). */
export function readsAnotherWorkbook(formula: string): boolean {
  const code = formula.replace(/"(?:[^"]|"")*"/g, ' ')
  return /'\[\d+\](?:[^']|'')*'!|(?<![\p{L}\p{N}_\]])\[\d+\][\p{L}\p{N}_.]*!/u.test(code)
}

/**
 * The formula with every function that turns an error into an ordinary value
 * replaced by one that passes the error through: CHOOSE(1,…) for those that
 * look at one value, SUM for the counts.
 */
export function withoutErrorTraps(formula: string): string {
  const trap = new RegExp(
    `(${QUOTED})|(?<![\\p{L}\\p{N}_.])(?:_xlfn\\.)?(IFERROR|IFNA|ISERROR|ISERR|ISNA|ISNUMBER|ISTEXT|ISNONTEXT|ISLOGICAL|ISBLANK|TYPE|ERROR\\.TYPE|COUNTA?)\\s*\\(`,
    'giu',
  )
  return formula.replace(trap, (_match, quoted: string | undefined, name: string) => {
    if (quoted !== undefined) return quoted
    return /^COUNT/i.test(name) ? 'SUM(' : 'CHOOSE(1,'
  })
}
