import { join } from 'node:path'
import { withExclusiveFileWriter } from '@genoffice/electron-utils/atomic-write'

/**
 * Where a merged document is written.
 *
 * The renderer picks the name (it comes from the record), so the main process
 * keeps only its last part: a name must not carry a folder into the directory
 * the user chose, and two records of the same name must not overwrite each
 * other. genoffice#2097.
 */

/** the name a merged document is written under, as a .docx file name */
export function mergeOutputFileName(name: string): string {
  const base = name
    .split(/[\\/]/)
    .pop()!
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim()
  const safe = base === '' || base === '.' || base === '..' ? 'document' : base
  return safe.toLowerCase().endsWith('.docx') ? safe : `${safe}.docx`
}

/** Remember suffixes within one batch. Exclusive publication also handles a
 * second batch writing into the same directory between name selection and save. */
export function withMergeOutputWriter<T>(
  dir: string,
  run: (write: (name: string, bytes: Buffer) => Promise<string>) => Promise<T>,
): Promise<T> {
  const next = new Map<string, number>()
  return withExclusiveFileWriter(dir, (publish) =>
    run((name, bytes) => {
      const file = mergeOutputFileName(name)
      return publish(
        () => {
          const n = next.get(file) ?? 1
          next.set(file, n + 1)
          return join(dir, n === 1 ? file : `${file.slice(0, -5)}-${n}${file.slice(-5)}`)
        },
        bytes,
        true,
      )
    }),
  )
}
