import { sequenceMatches } from '@genoffice/docx-engine/sequence-matches'

/**
 * Page-aligned text comparison between two documents. Pages pair up by index;
 * a document with more pages has its extras fully added (or removed). The
 * per-page line diff is an LCS over normalized lines, with a size cap: past it
 * the page reports as wholesale-changed with a `truncated` flag instead of
 * burning quadratic time on a diff nobody reads line by line.
 */

export interface PageText {
  pageIndex: number
  text: string
}

export interface DiffLine {
  line: string
  /** the line's index in that side's normalized page */
  index: number
}

export interface PageDiff {
  pageIndex: number
  added: DiffLine[]
  removed: DiffLine[]
  addedCount: number
  removedCount: number
  /** the size cap hit: only the counts are meaningful, not the listed lines */
  truncated?: boolean
}

export interface CompareResult {
  pages: PageDiff[]
  equal: boolean
}

const MAX_DIFF_LINES = 4000

/** lines, trimmed, internal whitespace collapsed, blanks dropped */
export function normalizePageText(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '')
}

export function diffLines(a: string[], b: string[]): { added: DiffLine[]; removed: DiffLine[] } {
  const added: DiffLine[] = []
  const removed: DiffLine[] = []
  let ai = 0
  let bi = 0
  for (const [left, right] of sequenceMatches(a, b)) {
    while (ai < left) removed.push({ line: a[ai++]!, index: ai - 1 })
    while (bi < right) added.push({ line: b[bi++]!, index: bi - 1 })
    ai++
    bi++
  }
  while (ai < a.length) removed.push({ line: a[ai++]!, index: ai - 1 })
  while (bi < b.length) added.push({ line: b[bi++]!, index: bi - 1 })
  return { added, removed }
}

/** pages pair by index; extras on the longer side are wholly added or removed */
export function compareDocuments(left: PageText[], right: PageText[]): CompareResult {
  const pages: PageDiff[] = []
  const count = Math.max(left.length, right.length)
  for (let i = 0; i < count; i++) {
    const a = left[i]
    const b = right[i]
    if (a && b && a.text === b.text) {
      pages.push({ pageIndex: i, added: [], removed: [], addedCount: 0, removedCount: 0 })
      continue
    }
    const na = normalizePageText(a?.text ?? '')
    const nb = normalizePageText(b?.text ?? '')
    if (a && b && (na.length > MAX_DIFF_LINES || nb.length > MAX_DIFF_LINES)) {
      const identical = na.length === nb.length && na.every((line, k) => line === nb[k])
      if (identical) {
        pages.push({ pageIndex: i, added: [], removed: [], addedCount: 0, removedCount: 0 })
      } else {
        pages.push({
          pageIndex: i,
          added: [],
          removed: [],
          addedCount: nb.length,
          removedCount: na.length,
          truncated: true,
        })
      }
      continue
    }
    const { added, removed } = diffLines(na, nb)
    pages.push({
      pageIndex: i,
      added,
      removed,
      addedCount: added.length,
      removedCount: removed.length,
    })
  }
  return {
    pages,
    equal: pages.every((p) => p.addedCount === 0 && p.removedCount === 0),
  }
}

/** The fixed reasons the main process gives for a document it cannot read for Compare. The
    renderer shows a translated sentence instead of the internal English string. */
const UNREADABLE_REASONS = new Set([
  'pdf: could not read the document',
  'pdf: path not granted to this view',
])

export const isCompareUnreadable = (reason: string): boolean => UNREADABLE_REASONS.has(reason)
