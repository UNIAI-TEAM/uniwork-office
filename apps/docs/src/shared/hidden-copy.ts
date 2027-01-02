/**
 * Whether the HTML of a copy holds words or pictures that are hidden from AI. A
 * paste that reads such a copy as plain text would drop the mark, so Keep Text
 * Only and Paste and Match Style read the words from the HTML instead.
 */
export function holdsHidden(html: string): boolean {
  return /<[^<>]*\sdata-redaction\b/.test(html)
}
