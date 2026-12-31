import type { AppExportTarget } from './formats/app-export'

/** Headless conversions, including the local LibreOffice and spreadsheet helpers. */
const NODE_ROUTES: Record<string, readonly string[]> = {
  pdf: ['docx', 'pptx', 'xlsx', 'md'],
  csv: ['xlsx'],
  doc: ['docx'],
  hwp: ['docx'],
  hwpx: ['docx'],
  dot: ['docx'],
  ppt: ['pptx'],
  xls: ['xlsx'],
  xlsb: ['xlsx'],
  ods: ['xlsx'],
  ots: ['xlsx'],
  odt: ['docx'],
  ott: ['docx'],
  odp: ['pptx'],
  otp: ['pptx'],
  md: ['docx', 'html'],
  markdown: ['docx', 'html'],
  docx: ['md'],
  xlsx: ['csv'],
  xlsm: ['csv'],
}

/**
 * Conversions the GenOffice binary runs for us in its hidden headless-export
 * mode: anything that needs an app renderer (page layout for pdf, the Word
 * editor's HTML export, html2docx). Mirrors HEADLESS_TARGETS in the shell.
 */
const APP_ROUTES: Record<string, readonly AppExportTarget[]> = {
  pdf: ['html'],
  csv: ['pdf'],
  xls: ['pdf'],
  md: ['pdf'],
  markdown: ['pdf'],
  docx: ['pdf', 'html'],
  xlsx: ['pdf'],
  xlsm: ['pdf'],
  pptx: ['pdf'],
  html: ['pdf', 'docx'],
  htm: ['pdf', 'docx'],
}

export const ROUTES: Record<string, readonly string[]> = Object.fromEntries(
  [...new Set([...Object.keys(NODE_ROUTES), ...Object.keys(APP_ROUTES)])].map((from) => [
    from,
    [...(NODE_ROUTES[from] ?? []), ...(APP_ROUTES[from] ?? [])],
  ]),
)

export function appTarget(from: string, to: string): AppExportTarget | null {
  const target = APP_ROUTES[from]?.find((t) => t === to)
  return target ?? null
}

export function describeRoutes(): string {
  return Object.entries(ROUTES)
    .map(([from, tos]) => `${from}→${tos.join('/')}`)
    .join(', ')
}

/** Default per-page preview: a dense text page is 3-4k characters, so 20 pages stay under 80k. */
export const PDF_PAGE_PREVIEW_CHARS = 4000
export const PDF_DEFAULT_PAGES = 20
/** Default preview of one sheet note, the length `slides read` gives an element's text. */
export const NOTE_PREVIEW_CHARS = 300

export type ReadWhere = 'formula' | 'error' | 'empty' | 'number' | 'text'
export const READ_WHERE: readonly ReadWhere[] = ['formula', 'error', 'empty', 'number', 'text']

export const DEFAULT_PAD_PX = 16
export const DEFAULT_GRID_COLS = 4
export const DEFAULT_TILE_PX = 320

export const CREATE_TYPES = ['pptx', 'xlsx', 'docx', 'pdf'] as const
