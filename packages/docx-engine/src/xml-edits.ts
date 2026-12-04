/** A replacement in original XML character offsets, with already escaped content. */
export interface XmlEdit {
  start: number
  end: number
  xml: string
}

/** Assemble untouched bytes and replacement fragments without copying the
 * growing document per edit. Later source offsets are applied first, including
 * the historical ordering of insertions at the same offset. */
export function applyXmlEdits(xml: string, edits: XmlEdit[]): string {
  if (edits.length === 0) return xml
  edits.sort((a, b) => b.start - a.start)
  const pieces: string[] = []
  let end = xml.length
  for (const edit of edits) {
    if (edit.end > end) {
      // Overlapping ranges from malformed markup cannot be spliced against
      // original offsets. Preserve the old sequential rewrite in that case.
      return edits.reduce((s, e) => s.slice(0, e.start) + e.xml + s.slice(e.end), xml)
    }
    pieces.push(xml.slice(edit.end, end), edit.xml)
    end = edit.start
  }
  pieces.push(xml.slice(0, end))
  return pieces.reverse().join('')
}
