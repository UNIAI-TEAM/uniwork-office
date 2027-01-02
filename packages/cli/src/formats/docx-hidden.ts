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

/** The refusal of the editor's own guard when withheld words would go from one of the parts. */
export function lostInParts(
  doc: OpenDocument,
  what: string,
  parts: readonly XmlPartChange[],
): string | null {
  const held = parts.flatMap(({ path, before }) =>
    (withheldInXml(before)?.words ?? []).map((words) => ({
      ...words,
      where: posix.basename(path, '.xml'),
    })),
  )
  const lost = lostPassage(
    held,
    parts.flatMap(({ after }) => withheldInXml(after)?.words ?? []),
  )
  return lost ? doc.mods.redactGuard.refusalAt(what, lost.label, lost.where).reason : null
}
