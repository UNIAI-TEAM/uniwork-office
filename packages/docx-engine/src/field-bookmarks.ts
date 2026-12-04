import { decodeEntities } from './parse-xml-text'

export interface FieldBookmark {
  name: string
  from: number
  to: number
  text: string
  note?: { kind: 'footnote' | 'endnote'; id: string }
}

/** Bookmark ranges in the displayed XML text, excluding instructions and deleted runs.
 * Read-only: opaque content is never reserialized to obtain a reference result. */
export function fieldBookmarksOfXml(xml: string): { text: string; bookmarks: FieldBookmark[] } {
  const token =
    /<w:(bookmarkStart|bookmarkEnd|footnoteReference|endnoteReference|fldChar)\b[^>]*>|<w:t\b[^>]*>([^<]*)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>|<(\/?)w:(del|moveFrom)\b[^>]*>/g
  const attr = (tag: string, name: string) => {
    const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)
    return m ? decodeEntities(m[1] ?? m[2]) : undefined
  }
  const open = new Map<
    string,
    { name: string; from: number; note?: FieldBookmark['note']; notes?: number }
  >()
  const bookmarks: FieldBookmark[] = []
  let text = ''
  let deleted = 0
  const fieldResults: boolean[] = []
  for (const m of xml.matchAll(token)) {
    if (m[5]) {
      deleted += m[4] ? -1 : 1
      continue
    }
    if (deleted > 0) continue
    if (m[1] === 'fldChar') {
      const kind = attr(m[0], 'w:fldCharType')
      if (kind === 'begin') fieldResults.push(false)
      else if (kind === 'separate' && fieldResults.length)
        fieldResults[fieldResults.length - 1] = true
      else if (kind === 'end') fieldResults.pop()
      continue
    }
    if (fieldResults.some((result) => !result)) continue
    if (m[2] !== undefined) {
      text += decodeEntities(m[2])
      continue
    }
    if (m[3]) {
      text += m[3] === 'tab' ? '\t' : '\n'
      continue
    }
    const id = attr(m[0], 'w:id')
    if (id === undefined) continue
    if (m[1] === 'bookmarkStart') {
      const name = attr(m[0], 'w:name')
      if (name) open.set(id, { name, from: text.length })
    } else if (m[1] === 'bookmarkEnd') {
      const start = open.get(id)
      if (start)
        bookmarks.push({
          name: start.name,
          from: start.from,
          to: text.length,
          text: text.slice(start.from),
          ...(start.notes === 1 && start.from === text.length ? { note: start.note } : {}),
        })
      open.delete(id)
    } else {
      const kind = m[1] === 'footnoteReference' ? 'footnote' : 'endnote'
      for (const entry of open.values()) {
        entry.note = { kind, id }
        entry.notes = (entry.notes ?? 0) + 1
      }
    }
  }
  return { text, bookmarks }
}
