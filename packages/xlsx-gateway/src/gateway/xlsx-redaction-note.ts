/// The note in the record of the withheld cells: the CRC-32 of the workbook part
/// and of every sheet, as the zip directory has them, from the save that wrote
/// the record. While they are the same nothing has moved since, and the places
/// are right whatever colour the cells have: a person may give a withheld cell
/// another one, and a row taken out by a filter never gets ours.
///
/// `parts` beside `version` and `sheets`: full part path → 8 lower-case hex
/// digits. The server reads the same field. A note that does not fit says
/// nothing, it makes no file more closed than one without a note.

import type { MutationPlan } from './xlsx-gateway'
import type { RedactionSource } from './xlsx-redaction-read'
import { hasPlacesUnknownSign, REDACTION_PART_PATH } from './xlsx-redaction'
import { parseSheetElements, type SheetEditPlan } from './xlsx-sheets'
import { worksheetPartPath, worksheetTargets } from './xlsx-sheet-path'

const WORKBOOK_PATH = 'xl/workbook.xml'
const WORKBOOK_RELS_PATH = 'xl/_rels/workbook.xml.rels'

/** The CRC-32 the zip directory has for a part; undefined when it has none. */
export type CrcOf = (path: string) => number | undefined

/** Whether the record was written together with the sheets this package has now. */
export async function redactionNoteFits(source: RedactionSource): Promise<boolean> {
  if (!source.crcOf) return false
  const record: unknown = JSON.parse(await source.readText(REDACTION_PART_PATH))
  const note = (record as { parts?: unknown } | null)?.parts
  if (typeof note !== 'object' || note === null || Array.isArray(note)) return false
  const now = await noteOf(source, source.crcOf)
  if (now === null || Object.keys(note).length !== Object.keys(now).length) return false
  return Object.entries(now).every(([path, crc]) => (note as Record<string, unknown>)[path] === crc)
}

/**
 * The last step of a save: `plan` with the note in the record, made from what is
 * written. Only for a record this save wrote, or one that fitted before it when
 * `sameCells`, that is when the save moves no cell to another address.
 */
export async function withRedactionNote(
  plan: MutationPlan,
  before: RedactionSource,
  sameCells: boolean,
): Promise<MutationPlan> {
  if (plan.removedEntries.includes(REDACTION_PART_PATH)) return plan
  const written = (path: string) => plan.replaced.get(path) ?? plan.added.get(path)
  let record = written(REDACTION_PART_PATH)
  if (record === undefined) {
    if (!sameCells || !(await before.has(REDACTION_PART_PATH))) return plan
    if (!(await redactionNoteFits(before).catch(() => false))) return plan
    record = await before.readText(REDACTION_PART_PATH)
  }
  const after: RedactionSource = {
    has: async (path) => written(path) !== undefined || before.has(path),
    readText: async (path) => written(path) ?? before.readText(path),
  }
  if (hasPlacesUnknownSign(await after.readText(WORKBOOK_PATH))) return plan
  const parts = await noteOf(after, (path) => {
    const text = written(path)
    return text === undefined ? before.crcOf?.(path) : crc32(text)
  })
  if (parts === null) return plan
  const { version, sheets } = JSON.parse(record) as Record<string, unknown>
  const noted = `${JSON.stringify({ version, sheets, parts }, null, 2)}\n`
  if (plan.added.has(REDACTION_PART_PATH)) {
    return { ...plan, added: new Map(plan.added).set(REDACTION_PART_PATH, noted) }
  }
  return {
    ...plan,
    replaced: new Map(plan.replaced).set(REDACTION_PART_PATH, noted),
    touchedEntries: [...new Set([...plan.touchedEntries, REDACTION_PART_PATH])].sort(),
  }
}

export function crcLookup(
  entries: readonly { readonly name: string; readonly crc32?: number | undefined }[],
): CrcOf {
  const byName = new Map(entries.map((entry) => [entry.name, entry.crc32]))
  return (path) => byName.get(path)
}

/** Whether every cell a save does not write stays at its address, on a sheet of the same name. */
export function savesSameCells(
  structuralOps: readonly unknown[] = [],
  plan?: Pick<SheetEditPlan, 'renames' | 'additions' | 'removals'>,
): boolean {
  return (
    structuralOps.length === 0 &&
    (plan === undefined || plan.renames.length + plan.additions.length + plan.removals.length === 0)
  )
}

async function noteOf(
  source: Pick<RedactionSource, 'readText'>,
  crcOf: CrcOf,
): Promise<Record<string, string> | null> {
  const targets = new Map(worksheetTargets(await source.readText(WORKBOOK_RELS_PATH)))
  const parts: Record<string, string> = {}
  const note = (path: string): boolean => {
    const crc = crcOf(path)
    if (crc === undefined) return false
    parts[path] = (crc >>> 0).toString(16).padStart(8, '0')
    return true
  }
  if (!note(WORKBOOK_PATH)) return null
  for (const sheet of parseSheetElements(await source.readText(WORKBOOK_PATH))) {
    const target = targets.get(sheet.relationshipId ?? '')
    if (target === undefined || !note(worksheetPartPath(target))) return null
  }
  return parts
}

const CRC_TABLE = Int32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})
const CHUNK_CHARACTERS = 1024 * 1024

/** Of the text as it is written, in UTF-8; in pieces, a sheet can have 300 MB. */
function crc32(text: string): number {
  const encoder = new TextEncoder()
  let crc = -1
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + CHUNK_CHARACTERS)
    const last = text.charCodeAt(end - 1)
    // a surrogate pair stays together
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end -= 1
    const bytes = encoder.encode(text.slice(start, end))
    for (let at = 0; at < bytes.length; at += 1)
      crc = CRC_TABLE[(crc ^ bytes[at]!) & 0xff]! ^ (crc >>> 8)
    start = end
  }
  return (crc ^ -1) >>> 0
}
