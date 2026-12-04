import { link, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { atomicCopyFileExclusive } from '@genoffice/electron-utils/atomic-write'
import { atomicWriteFile } from './atomic-write'

/** Publish complete bytes without replacing another writer's file. A first save can
 * request the next available name on EEXIST; an explicit save-to may not retarget. */
export async function publishNewDocx(
  dir: string,
  target: () => string,
  bytes: Buffer,
  retryName: boolean,
): Promise<string> {
  const work = await mkdtemp(join(dir, '.uniwork-save-'))
  const staged = join(work, 'document')
  try {
    await atomicWriteFile(staged, bytes)
    let lastCollision: string | undefined
    for (;;) {
      const path = target()
      try {
        try {
          await link(staged, path)
        } catch (err) {
          if (
            !['EPERM', 'EXDEV', 'ENOTSUP', 'ENOSYS', 'EINVAL'].includes(
              (err as NodeJS.ErrnoException).code ?? '',
            )
          )
            throw err
          // FAT and some network mounts cannot link. The shared copy still creates exclusively.
          await atomicCopyFileExclusive(staged, path)
        }
        return path
      } catch (err) {
        // A broken link can occupy a name the suggestion's existsSync cannot see.
        // Do not spin if the chooser repeatedly gives us that same occupied path.
        if (
          !retryName ||
          (err as NodeJS.ErrnoException).code !== 'EEXIST' ||
          path === lastCollision
        )
          throw err
        lastCollision = path
      }
    }
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {})
  }
}
