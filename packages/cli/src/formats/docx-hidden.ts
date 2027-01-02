import { posix } from 'node:path'
import { withheldInXml } from '@genoffice/docx-engine'
import { lostPassage } from '@genoffice/agent-core/redact-core'
import type { OpenDocument } from './docx'

/** A part the editor never loads, and what an op makes of its XML. */
export interface XmlPartChange {
  /** "word/header1.xml" */
  path: string
  before: string
  after: string
}

const ENTRY_RE = /<w:(footnote|endnote|comment)\s([^>]*)>[\s\S]*?<\/w:\1>/g

/** The notes or comments of a part by name ("footnote 2"); any other part as a whole. */
function entriesOf(path: string, xml: string): Map<string, string> {
  const entries = new Map<string, string>()
  for (const [entry, kind, attrs] of xml.matchAll(ENTRY_RE))
    entries.set(`${kind} ${/w:id="([^"]*)"/.exec(attrs!)?.[1] ?? '?'}`, entry)
  return entries.size > 0 ? entries : new Map([[posix.basename(path, '.xml'), xml]])
}

/** The refusal of the editor's own guard when withheld words would go from one of the parts. */
export function lostInParts(
  doc: OpenDocument,
  what: string,
  parts: readonly XmlPartChange[],
): string | null {
  for (const { path, before, after } of parts) {
    const now = entriesOf(path, after)
    for (const [where, entry] of entriesOf(path, before)) {
      const held = withheldInXml(entry)?.words
      const lost = held && lostPassage(held, withheldInXml(now.get(where))?.words ?? [])
      if (lost) return doc.mods.redactGuard.refusalAt(what, lost.label, where).reason
    }
  }
  return null
}
