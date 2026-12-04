import { resolve } from 'node:path'
import { resolveLibreOfficePaths } from '../packages/electron-utils/src/legacy-converter'
import { version } from '../apps/shell/build/libreoffice-manifest.json'

export const hasLegacyOfficeRuntime = Boolean(
  resolveLibreOfficePaths({
    devCacheRoot: resolve(__dirname, '../apps/shell/build/.cache', `libreoffice-${version}`),
  }),
)
