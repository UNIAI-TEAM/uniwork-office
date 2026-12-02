import { DOC_OPEN_EXTENSIONS } from '../../../docs/src/shared/open-file'

/**
 * Single source of truth for the open-dialog filter, in shared so the renderer
 * can read it too (the Home hint). Includes the legacy .doc/.xls/.ppt binaries:
 * the desktop converts them to .docx/.xlsx/.pptx on open (legacy-open.ts).
 */
const families: Readonly<Record<string, readonly string[]>> = {
  docx: DOC_OPEN_EXTENSIONS,
  xlsx: ['xlsx', 'xlsm', 'xls', 'csv', 'tsv', 'ods', 'ots'],
  pptx: ['pptx', 'ppt', 'odp', 'otp'],
  md: ['md', 'markdown'],
  html: ['html', 'htm'],
}

export function extensionsForFilter(key: string): readonly string[] {
  return Object.hasOwn(families, key) ? families[key]! : [key]
}

export const OPEN_DIALOG_EXTENSIONS: readonly string[] = [
  'docx',
  'xlsx',
  'pptx',
  'pdf',
  'md',
  'txt',
  'json',
  'html',
].flatMap(extensionsForFilter)

/**
 * Dialog entries that are listed but do not open, so the Home hint leaves them
 * out. Empty since the legacy .doc/.ppt binaries open through the converter.
 */
export const OPEN_DIALOG_UNSUPPORTED_EXTENSIONS: readonly string[] = []

/** `.ext / .ext` text of the formats that actually open, derived from the dialog list */
export function openLocalHint(): string {
  return OPEN_DIALOG_EXTENSIONS.filter((ext) => !OPEN_DIALOG_UNSUPPORTED_EXTENSIONS.includes(ext))
    .map((ext) => `.${ext}`)
    .join(' / ')
}
