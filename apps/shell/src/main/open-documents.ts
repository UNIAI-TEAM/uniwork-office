import { randomUUID } from 'node:crypto'
import { closeSync, openSync, readSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'

/**
 * userData/open-documents.json: the files the running shell has open in tabs,
 * for other processes — the genoffice CLI refuses to rewrite a document in place
 * while the editor shows it, since the editor would either warn at its next
 * save or reject a stale working copy. Updated when membership changes,
 * emptied at startup, removed on quit; the pid lets a reader
 * ignore a registry left behind by a crash.
 */
export const OPEN_DOCUMENTS_FILE = 'open-documents.json'

export interface OpenDocumentsRegistry {
  pid: number
  updatedAt: string
  paths: string[]
}

const reportedWriteErrors = new Set<string>()
let lastPublished: { path: string; paths: string[]; bytes: Buffer } | undefined

function matchesPublishedFile(path: string, bytes: Buffer): boolean {
  const fd = openSync(path, 'r')
  try {
    // One extra byte detects a longer replacement without reading its entire contents.
    const actual = Buffer.allocUnsafe(bytes.length + 1)
    return readSync(fd, actual) === bytes.length && bytes.equals(actual.subarray(0, bytes.length))
  } finally {
    closeSync(fd)
  }
}

export function publishOpenDocuments(path: string, paths: readonly string[]): boolean {
  const sorted = [...new Set(paths)].sort()
  const last = lastPublished
  if (
    last?.path === path &&
    sorted.length === last.paths.length &&
    sorted.every((p, i) => p === last.paths[i])
  ) {
    // Focus and reorder do not change membership. Verify the real file is still
    // intact: a deleted or changed registry must be republished for CLI readers.
    try {
      if (matchesPublishedFile(path, last.bytes)) return true
    } catch {
      /* missing or unreadable: use the normal atomic publisher */
    }
  }
  const registry: OpenDocumentsRegistry = {
    pid: process.pid,
    updatedAt: new Date().toISOString(),
    paths: sorted,
  }
  const tempPath = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    const bytes = Buffer.from(JSON.stringify(registry))
    writeFileSync(tempPath, bytes)
    renameSync(tempPath, path)
    lastPublished = { path, paths: sorted, bytes }
    return true
  } catch (err) {
    try {
      unlinkSync(tempPath)
    } catch {}
    const message = err instanceof Error ? err.message : String(err)
    const key = (err as NodeJS.ErrnoException)?.code ?? message
    if (!reportedWriteErrors.has(key)) {
      reportedWriteErrors.add(key)
      console.warn('[shell] open-documents registry write failed:', message)
    }
    return false
  }
}

export function clearOpenDocuments(path: string): void {
  if (lastPublished?.path === path) lastPublished = undefined
  try {
    unlinkSync(path)
  } catch {}
}
