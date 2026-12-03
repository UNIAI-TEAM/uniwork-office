/**
 * `[[Note#Head|Alias]]` or an embed's inner `Note#Head|200` -> `Note#Head`.
 * Keep the fragment for the resolver and discard a table cell's escaped alias pipe.
 */
export function wikiTarget(raw: string): string {
  const inner = raw.replace(/^\[\[/, '').replace(/\]\]$/, '')
  const bar = inner.indexOf('|')
  return (bar < 0 ? inner : inner.slice(0, bar)).replace(/\\$/, '').trim()
}
