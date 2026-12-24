/**
 * Review → Compare: paragraph-level diff of two documents (pure, unit-testable; no editor imports,
 * so the web bridge's conflict dialog can use it too).
 * Word builds a merged revision document; this lightweight version reports
 * per-paragraph additions / removals / edits for a side panel.
 */
import { sequenceMatches, type Block } from '@genoffice/docx-engine'

export interface CompareEntry {
  kind: 'same' | 'removed' | 'added' | 'changed'
  /** paragraph text in the current document */
  left?: string
  /** paragraph text in the compared document */
  right?: string
}

/** visible block -> comparable plain text (tables/objects fall back to previews) */
export function blockTexts(blocks: Block[]): string[] {
  return blocks
    .filter((b) => !b.hidden)
    .map((b) => {
      if (b.runs) return b.runs.map((r) => r.text).join('')
      return b.previewText ?? ''
    })
}

/** LCS-based paragraph diff; a removal directly followed by an addition merges into 'changed' */
export function compareParagraphs(left: string[], right: string[]): CompareEntry[] {
  const out: CompareEntry[] = []
  let i = 0
  let j = 0
  function gap(l: number, r: number): void {
    while (i < l) out.push({ kind: 'removed', left: left[i++] })
    if (j < r && out.at(-1)?.kind === 'removed') {
      const last = out[out.length - 1]!
      last.kind = 'changed'
      last.right = right[j++]
    }
    while (j < r) out.push({ kind: 'added', right: right[j++] })
  }
  for (const [l, r] of sequenceMatches(left, right)) {
    gap(l, r)
    out.push({ kind: 'same', left: left[i++], right: right[j++] })
  }
  gap(left.length, right.length)
  return out
}

export interface CompareSummary {
  added: number
  removed: number
  changed: number
}

export function summarize(entries: CompareEntry[]): CompareSummary {
  return {
    added: entries.filter((e) => e.kind === 'added').length,
    removed: entries.filter((e) => e.kind === 'removed').length,
    changed: entries.filter((e) => e.kind === 'changed').length,
  }
}
