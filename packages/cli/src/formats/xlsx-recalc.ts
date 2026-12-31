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

/** The names a formula calls as functions, as written (with any `_xlfn.` prefix). */
export function calledFunctions(formula: string): string[] {
  let code = formula.replace(new RegExp(QUOTED, 'g'), ' ')
  // structured references nest brackets, and a column name may hold parentheses
  for (let previous = ''; previous !== code;) {
    previous = code
    code = code.replace(/\[[^[\]]*\]/g, ' ')
  }
  const call = /(?<![\p{L}\p{N}_.\\])([\p{L}_\\][\p{L}\p{N}_.\\]*)\s*\(/gu
  return [...code.matchAll(call)].map((match) => match[1]!)
}

/** The formula with every error trap replaced by CHOOSE(1,…), which passes the error through. */
export function withoutErrorTraps(formula: string): string {
  const trap = new RegExp(
    `(${QUOTED})|(?<![\\p{L}\\p{N}_.])(?:_xlfn\\.)?(?:IFERROR|IFNA|ISERROR|ISERR|ISNA)\\s*\\(`,
    'giu',
  )
  return formula.replace(trap, (_match, quoted: string | undefined) => quoted ?? 'CHOOSE(1,')
}
