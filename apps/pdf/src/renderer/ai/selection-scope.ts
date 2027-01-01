import type { AgentToolCall, ToolExecution } from '@genoffice/agent-core'
import { t } from '../i18n/locale'
import type { PdfAiDeps } from './tools'

/**
 * "Selection only" PDF runs (genspark-ai/genoffice#3161): the request is
 * limited to the user's selection, a text selection or a dragged region, so
 * the agent changes nothing outside the pages it covers.
 *
 * Tools that act on one page take a `page`; they run only on the selected
 * pages. Reading the document is refused too: the request promises that only
 * the selection is sent. These act on the whole document or file, or on a pending block
 * addressed by id whose page cannot be checked, and are not offered.
 */
export const SCOPE_OFF_TOOLS: ReadonlySet<string> = new Set([
  'apply_ops',
  'find_sensitive_info',
  'edit_inserted_text',
  'move_inserted_text',
  'delete_inserted_text',
  'insert_blank_page',
  'set_page_size',
  'crop_pages',
  'extract_pages',
  'split_pdf',
  'split_pages',
  'merge_pages',
  'replace_pages',
  'set_watermark',
  'set_header_footer',
  // these read what the request promises to leave out
  'read_pages',
  'search_text',
  'read_annotations',
  'list_inserted_text',
  'list_form_fields',
  'get_outline',
])

/** Tools that neither change nor read the document */
const FREE_TOOLS: ReadonlySet<string> = new Set([
  'goto_page',
  'image_search',
  'generate_image',
  'ask_clarification',
  'create_document',
])

type Selection = NonNullable<ReturnType<PdfAiDeps['selection']>>

/** every page a selection is on, 1-based */
export const selectionPages = (sel: Pick<Selection, 'page' | 'lastPage' | 'pages'>): number[] =>
  sel.pages?.length
    ? [...sel.pages]
    : Array.from({ length: sel.lastPage - sel.page + 1 }, (_, i) => sel.page + i)

/** "3", "2-4", or "1, 3" when pages between are not part of it */
export function pagesLabel(pages: readonly number[]): string {
  const first = pages[0]!
  const last = pages[pages.length - 1]!
  if (first === last) return String(first)
  return last - first === pages.length - 1 ? `${first}-${last}` : pages.join(', ')
}

export const pagesPhrase = (pages: readonly number[]): string =>
  `${pages.length > 1 ? 'pages' : 'page'} ${pagesLabel(pages)}`

export const SCOPE_TOOL_ERROR =
  'Nothing was done: this request is limited to the user’s selection, and this tool reads or changes the document beyond it. Make the change on the selected page, or tell the user to turn off "Selection only" for it.'

export const scopePageError = (pages: readonly number[]): string =>
  `Nothing was changed: this request is limited to the user’s selection on ${pagesPhrase(pages)}; edits on other pages are refused.`

const refused = (output: string): ToolExecution => ({
  output,
  isError: true,
  mutated: false,
  summary: t('aiSumScopeBlocked'),
})

/**
 * The refusal for a tool call of a scoped run, or null when it may run.
 * `pages` are the selection's original page numbers (1-based).
 */
export function scopeRefusal(call: AgentToolCall, pages: readonly number[]): ToolExecution | null {
  if (SCOPE_OFF_TOOLS.has(call.name)) return refused(SCOPE_TOOL_ERROR)
  if (FREE_TOOLS.has(call.name)) return null
  return pages.includes(Math.trunc(Number(call.input.page))) ? null : refused(scopePageError(pages))
}

/** tells one selection from another: a message keeps it, and goes only with the same one */
export function selectionKey(sel: Selection): string {
  const r = sel.region
  // a region's words arrive after the drag: its place alone names it
  return JSON.stringify([selectionPages(sel), r ? [r.x, r.y, r.width, r.height] : sel.text])
}
