import { join } from 'node:path'
import { exportImageName } from '../shared/export-image-name'

/** File paths for a page-image export, in page order. */
export function buildExportImagePaths(
  dir: string,
  baseName: string,
  count: number,
  ext: 'png' | 'jpg',
): string[] {
  return Array.from({ length: count }, (_, i) =>
    join(dir, exportImageName(baseName, i + 1, count, ext)),
  )
}
