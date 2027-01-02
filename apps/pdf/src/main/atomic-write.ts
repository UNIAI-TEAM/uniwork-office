import { randomUUID } from 'node:crypto'
import { rename, rm, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
const RENAME_RETRY_DELAYS_MS = [50, 100, 200, 400]

/**
 * Write PDF bytes beside the destination, then atomically replace it.
 * Retry the short-lived Windows rename locks seen with previews and indexers.
 * Keep the PDF's replace-only contract: a persistent failure removes the temp
 * and leaves the existing target intact, without an in-place write fallback.
 */
export async function writePdfAtomically(targetPath: string, bytes: Uint8Array): Promise<void> {
  await writePdfVia(targetPath, (tmp) => writeFile(tmp, bytes, { flag: 'wx' }))
}

/** The same contract for a file that `fill` builds at the temporary path (an
 *  appended save, a copy of a file on disk). `fill` must create it anew. */
export async function writePdfVia(
  targetPath: string,
  fill: (tempPath: string) => Promise<void>,
): Promise<void> {
  const tmp = `${targetPath}.gensave-${process.pid}-${randomUUID()}.tmp`
  try {
    await fill(tmp)
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(tmp, targetPath)
        return
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? ''
        const wait = RENAME_RETRY_DELAYS_MS[attempt]
        if (!RETRYABLE_RENAME_CODES.has(code) || wait === undefined) throw err
        await delay(wait)
      }
    }
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}
