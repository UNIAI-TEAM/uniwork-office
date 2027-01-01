import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import {
  convertLegacyFile,
  LegacyConvertError,
  preflightLegacyBytes,
  readLegacyInput,
  XLS_FILEPASS_DETAIL,
} from '@genoffice/electron-utils/legacy-converter'
import { loadSafeZip } from '@genoffice/xlsx-gateway/gateway/xlsx-gateway'
import { packagedResourcesDir, repoRoot } from '../resources'
import { CliError, EXIT } from '../result'

export function cliLibreOfficeOptions(env: NodeJS.ProcessEnv) {
  const resourcesPath = packagedResourcesDir() ?? undefined
  const root = repoRoot()
  let devCacheRoot: string | undefined
  if (root && !resourcesPath && env.GENOFFICE_LO_DIR === undefined) {
    const build = join(root, 'apps/shell/build')
    const { version } = JSON.parse(readFileSync(join(build, 'libreoffice-manifest.json'), 'utf8'))
    devCacheRoot = join(build, '.cache', `libreoffice-${version}`)
  }
  return { envDir: env.GENOFFICE_LO_DIR, resourcesPath, devCacheRoot }
}

/** An .xls encrypted in place: LibreOffice takes no password, the xlsx sidecar does. */
export async function isProtectedXls(input: string): Promise<boolean> {
  try {
    preflightLegacyBytes(await readLegacyInput(input, 'xls'), 'xls')
    return false
  } catch (err) {
    // any other refusal is the converter's to report
    return err instanceof LegacyConvertError && err.detail === XLS_FILEPASS_DETAIL
  }
}

/** Convert in an isolated LibreOffice job; the caller alone writes the chosen destination. */
export async function convertLegacyOffice(input: string, env: NodeJS.ProcessEnv) {
  try {
    const result = await convertLegacyFile(input, { loOptions: cliLibreOfficeOptions(env) })
    if (result.kind === 'ooxml_misnamed') {
      throw new CliError(
        EXIT.conversion,
        `Input already contains a .${result.targetFormat} package`,
        {
          reason: 'wrong_format',
        },
      )
    }
    const detail: Record<string, unknown> = { via: 'libreoffice', warnings: [] }
    if (result.targetFormat === 'pptx') {
      const zip = await JSZip.loadAsync(result.bytes)
      detail.slides = zip.file(/^ppt\/slides\/slide\d+\.xml$/).length
    } else if (result.targetFormat === 'xlsx') {
      const zip = await loadSafeZip(result.bytes)
      const sheets = zip.file(/^xl\/worksheets\/sheet\d+\.xml$/)
      let cells = 0
      for (const sheet of sheets) {
        const xml = await sheet.async('string')
        const cell = /<c(?=[\s/>])/g
        while (cell.test(xml)) cells++
      }
      detail.sheets = sheets.length
      detail.cells = cells
    }
    return { bytes: result.bytes, detail }
  } catch (err) {
    if (!(err instanceof LegacyConvertError)) throw err
    if (err.code === 'converter_missing') {
      throw new CliError(
        EXIT.app,
        err.message,
        { reason: err.code },
        {
          suggestion:
            'install UniWork Office with its LibreOffice converter, or set GENOFFICE_LO_DIR to the LibreOffice directory',
        },
      )
    }
    throw new CliError(EXIT.conversion, err.message, { reason: err.code })
  }
}
