import { withExclusiveFileWriter } from '@genoffice/electron-utils/atomic-write'

export function publishNewDocx(
  dir: string,
  target: () => string,
  bytes: Buffer,
  retryName: boolean,
) {
  return withExclusiveFileWriter(dir, (write) => write(target, bytes, retryName))
}
