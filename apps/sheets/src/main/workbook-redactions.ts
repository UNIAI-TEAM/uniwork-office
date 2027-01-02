/**
 * Reading the cells the reader withheld from the model, from the workbook
 * package part that records them (`xl/gxRedactions.json`), or — when that part
 * is not there — from the copy of the same marks written into the workbook's
 * defined names.
 *
 * ## Why this is a three-state answer
 *
 * The part is optional — a workbook that never withheld anything has none, and
 * that is the common case — but its absence and a part this version cannot
 * parse mean opposite things:
 *
 * - **absent** — nothing is withheld. Reads go through unchanged.
 * - **unreadable** — the part exists and says something this version does not
 *   understand. `[]` here would be a lie in the worst direction: the model
 *   would receive exactly the values the reader hid, and nothing on screen
 *   would say so.
 *
 * So the failure is carried to the renderer as its own state instead of being
 * smoothed into an empty list, and the renderer withholds rather than reveals
 * (see `renderer/ai/redact-load.ts`).
 *
 * Whether the record is right, what stands in for it, and when nobody can say
 * which cells are withheld is decided in the gateway (`xlsx-redaction-read`),
 * for this process, the web frame and the writer alike.
 */
import { z } from 'zod'

import { crcLookup } from '@genoffice/xlsx-gateway/gateway/xlsx-redaction-note'
import {
  readRedactions,
  type RedactionPartRead,
} from '@genoffice/xlsx-gateway/gateway/xlsx-redaction-read'
import {
  readArchiveEntryText,
  type ArchiveClient,
} from '@genoffice/xlsx-gateway/gateway/xlsx-package-io'

/// Only the entry names are needed, so this stays structural rather than
/// re-validating every CRC and size the save path checks. The CRC is
/// what the note in the record is checked against. Shared with the slicer-state read.
export const manifestNamesSchema = z.object({
  entries: z.array(z.object({ name: z.string(), crc32: z.number().optional() })),
})

/**
 * Read the withheld cells out of an open session's snapshot.
 *
 * Existence is checked through the archive manifest rather than by catching the
 * sidecar's "Workbook is missing …" failure: that string is a user-facing
 * message, not a contract. The snapshot is read rather than the live path so the
 * marks match the bytes this session's pending edits were made against.
 */
export async function readWorkbookRedactionPart(
  client: ArchiveClient,
  snapshotPath: string,
): Promise<RedactionPartRead> {
  const manifest = manifestNamesSchema.parse(await client.archiveManifest(snapshotPath))
  const names = new Set(manifest.entries.map((entry) => entry.name))
  return readRedactions({
    has: async (path) => names.has(path),
    readText: (path) => readArchiveEntryText(client, snapshotPath, path),
    crcOf: crcLookup(manifest.entries),
  })
}
