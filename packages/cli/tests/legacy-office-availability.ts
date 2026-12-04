import { resolveLibreOfficePaths } from '@genoffice/electron-utils/legacy-converter'
import { cliLibreOfficeOptions } from '../src/formats/legacy-office'

export const hasLibreOffice = Boolean(resolveLibreOfficePaths(cliLibreOfficeOptions(process.env)))
