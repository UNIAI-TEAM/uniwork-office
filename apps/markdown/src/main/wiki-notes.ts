/**
 * Listing the vault's notes for the `[[` suggester. Resolution
 * (`wiki-resolve.ts`) answers for a name that is already written; this answers
 * for the one being written — the same root, the same skips, walked in the
 * same breadth-first order, so what the suggester offers first is what the
 * resolver would have matched first.
 */
import { basename, extname, join, relative } from 'node:path'

import { MAX_DEPTH, SKIP_DIRS, type WikiFs } from './wiki-resolve'
import type { WikiNoteEntry } from '../shared/ipc'

export type { WikiNoteEntry }

/** entries one listing may return, so a huge library cannot stall the popup */
export const MAX_NOTES = 2000

/** file types the suggester offers; resolution's NOTE_EXTS plus embeddable media */
const SUGGEST_EXTS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.avif',
  '.ico',
])

/** Collect at most cap eligible paths, in breadth-first order, for both vault views. */
export async function listWikiFiles(
  root: string,
  fs: WikiFs,
  extensions: ReadonlySet<string>,
  cap: number,
): Promise<Set<string>> {
  const paths = new Set<string>()
  if (!root || cap <= 0) return paths
  let queue = [root]
  let budget = cap * 4
  // The budget ends the walk between levels: a large folder must not hide the ones beside it.
  for (let depth = 0; depth <= MAX_DEPTH && queue.length && budget > 0; depth++) {
    const next: string[] = []
    for (const dir of queue) {
      let listing
      try {
        listing = await fs.list(dir)
      } catch {
        continue
      }
      budget -= listing.files.length + listing.dirs.length
      for (const file of listing.files) {
        if (!extensions.has(extname(file).toLowerCase())) continue
        paths.add(join(dir, file))
        if (paths.size >= cap) return paths
      }
      if (depth < MAX_DEPTH) {
        for (const sub of listing.dirs) if (!SKIP_DIRS.has(sub)) next.push(join(dir, sub))
      }
    }
    queue = next
  }
  return paths
}

export async function listWikiNotes(
  root: string,
  fs: WikiFs,
  cap = MAX_NOTES,
): Promise<WikiNoteEntry[]> {
  return Array.from(await listWikiFiles(root, fs, SUGGEST_EXTS, cap), (path) => ({
    path,
    file: basename(path),
    name: basename(path, extname(path)),
    relPath: relative(root, path),
  }))
}
