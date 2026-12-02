/**
 * Node-only: reads and writes ai-settings.json, which holds `gskToolsEnabled` and nothing else
 * (see `aiSettingsFileOf`). Kept out of the package index so renderer bundles never pull `node:fs`.
 */
import { randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'
import { aiSettingsFileOf } from './providers'

function readStored(path: string): unknown {
  let fd: number | undefined
  try {
    const posix = process.platform !== 'win32'
    fd = openSync(
      path,
      constants.O_RDONLY | (posix ? constants.O_NOFOLLOW | constants.O_NONBLOCK : 0),
    )
    const file = fstatSync(fd)
    if (!file.isFile()) return undefined
    // Old builds could store provider keys, even in an incomplete JSON file.
    // Restrict the opened file before parsing; Windows uses the profile ACL.
    if (posix && (file.mode & 0o777) !== 0o600) {
      try {
        fchmodSync(fd, 0o600)
      } catch {
        /* still scrub legacy keys if replacement is possible */
      }
    }
    return JSON.parse(readFileSync(fd, 'utf8')) as unknown
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/**
 * Atomic and flushed, as replaceAppSettings writes app-settings.json: a torn file would read back
 * as nothing, and the default would turn back on the cloud tools the user switched off.
 */
function write(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(value, null, 2), {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
      flush: true,
    })
    renameSync(tmp, path)
  } catch (error) {
    try {
      unlinkSync(tmp)
    } catch {
      // the write may have failed before the temporary file was created
    }
    throw error
  }
}

/**
 * Rewrites a file left by an older build (provider keys, base URLs, media/search keys) down to the
 * opt-out. A missing, unreadable or corrupt file is left alone; never throws.
 */
export function scrubAiSettingsFile(path: string): void {
  try {
    const stored = readStored(path)
    if (stored === undefined) return
    const clean = aiSettingsFileOf(stored)
    if (JSON.stringify(stored) !== JSON.stringify(clean)) write(path, clean)
  } catch {
    /* startup must not fail on an unwritable settings file */
  }
}

/** Saves the cloud-tools opt-out into the file, dropping every other field of the old content. */
export function saveAiSettingsFile(path: string, incoming: unknown): void {
  const gsk = (incoming as { gskToolsEnabled?: unknown } | null | undefined)?.gskToolsEnabled
  const stored = readStored(path)
  write(
    path,
    aiSettingsFileOf({
      ...(typeof stored === 'object' && stored !== null ? stored : {}),
      ...(typeof gsk === 'boolean' ? { gskToolsEnabled: gsk } : {}),
    }),
  )
}
