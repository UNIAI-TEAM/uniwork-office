/**
 * What an editing call is about to do, for the card of "ask": the PDF shows no preview. Each line
 * says the kind of change and the page, as the person counts the pages on screen.
 */
import type { AgentToolCall, MindChange } from '@genoffice/agent-core'
import { mindText, type MindStringKey } from '@genoffice/ui'
import type { Lang } from '@genoffice/i18n'
import type { TFunc } from '../i18n/locale'
import { pagesLabel } from './selection-scope'

const TOOL_WORDS: Record<string, MindStringKey> = {
  markup_text: 'willFormat',
  add_note: 'willComment',
  reply_note: 'willComment',
  edit_note: 'willComment',
  delete_markup: 'willDelete',
  delete_note: 'willCommentDelete',
  edit_text: 'willReplace',
  edit_block: 'willReplace',
  move_text_block: 'willMove',
  insert_text: 'willAdd',
  add_form_mark: 'willAdd',
  edit_inserted_text: 'willReplace',
  move_inserted_text: 'willMove',
  delete_inserted_text: 'willDelete',
  generate_image: 'willPicture',
  insert_image: 'willPicture',
  transform_image: 'willPicture',
  rotate_image: 'willPicture',
  replace_image: 'willPicture',
  flip_image: 'willPicture',
  set_image_opacity: 'willPicture',
  crop_image: 'willPicture',
  remove_image_background: 'willPicture',
  delete_image: 'willDelete',
  insert_blank_page: 'willAdd',
  set_page_size: 'willPage',
  crop_pages: 'willPage',
  extract_pages: 'willNewFile',
  split_pdf: 'willNewFile',
  split_pages: 'willNewFile',
  merge_pages: 'willNewFile',
  replace_pages: 'willReplace',
  set_watermark: 'willPage',
  set_header_footer: 'willHeader',
  create_document: 'willNewFile',
}

/** the ops of `apply_ops`; any other one is an edit */
const OP_WORDS: Record<string, MindStringKey> = {
  addMarkup: 'willFormat',
  removeMarkup: 'willDelete',
  deleteSavedAnnot: 'willDelete',
  editSavedNote: 'willComment',
  addDrawing: 'willAdd',
  removeDrawing: 'willDelete',
  setNoteContents: 'willComment',
  moveDrawing: 'willMove',
  putTextEdit: 'willReplace',
  removeTextEdit: 'willDelete',
  addTextInsert: 'willAdd',
  removeTextInsert: 'willDelete',
  addImageEdit: 'willPicture',
  removeImageEdit: 'willDelete',
  addFormField: 'willAdd',
  removeFormField: 'willDelete',
  insertBlankPage: 'willAdd',
  deletePage: 'willDelete',
  setPageOrder: 'willMove',
}

export interface DescribeEditDeps {
  lang: Lang
  t: TFunc
  pageCount(): number
  /** original 0-based page indices in the order on screen */
  pageOrder(): readonly number[]
  textInserts(): readonly { id: string; input: { pageIndex: number } }[]
}

/** the page numbers a call's own arguments name, in the document's numbering */
function namedPages(input: Record<string, unknown>): number[] {
  const one = [input.page, input.after_page].map(Number).filter((n) => Number.isInteger(n) && n > 0)
  const list = Array.isArray(input.pages)
    ? input.pages.map(Number)
    : typeof input.pages === 'string'
      ? input.pages.split(',').flatMap((part) => {
          const [from, to = from] = part.split('-').map(Number)
          return Number.isInteger(from) && Number.isInteger(to) && to! - from! < 10_000
            ? Array.from({ length: to! - from! + 1 }, (_, i) => from! + i)
            : []
        })
      : []
  return [...one, ...list.filter((n) => Number.isInteger(n) && n > 0)]
}

/** true for a call that takes something away rather than adding or changing it */
function removes(name: string, input: Record<string, unknown>): boolean {
  if (name === 'edit_text' || name === 'edit_block') return input.new_text === ''
  if (name === 'set_watermark') return input.text === ''
  if (name === 'set_header_footer') {
    return (
      !input.page_number && !Object.keys(input).some((k) => /^(header|footer)_/.test(k) && input[k])
    )
  }
  return false
}

export function describeEdit(call: AgentToolCall, deps: DescribeEditDeps): MindChange[] {
  const { t, lang } = deps
  const order = deps.pageOrder()
  const line = (key: MindStringKey, pages: readonly number[]): string => {
    const what = mindText(lang, key)
    // where the page stands now: moved and deleted pages shift the ones after them
    const shown = [...new Set(pages.map((page) => order.indexOf(page - 1) + 1 || page))].sort(
      (a, b) => a - b,
    )
    if (shown.length === 0) return what
    if (shown.length >= deps.pageCount()) return t('aiMindWholeDocument', { what })
    return t(shown.length === 1 ? 'aiMindOnPage' : 'aiMindOnPages', {
      what,
      page: pagesLabel(shown),
    })
  }

  const { name, input } = call
  // a new page is found where it will stand, after the one the call names
  if (name === 'insert_blank_page') {
    const after = Number(input.after_page)
    // an earlier call of the same card may be the one that adds the page named
    const at = order.indexOf(after - 1)
    const page = String(after > 0 ? (at < 0 ? after : at + 1) + 1 : 1)
    return [{ where: t('aiMindOnPage', { what: mindText(lang, 'willAdd'), page }) }]
  }
  const lines =
    name === 'apply_ops'
      ? (Array.isArray(input.ops) ? input.ops : []).map((op: unknown) => {
          const fields = (typeof op === 'object' && op !== null ? op : {}) as Record<
            string,
            unknown
          >
          const kind = String(fields.op)
          const edit = fields.input as { remove?: unknown } | undefined
          const gone = kind === 'editFormWidget' && edit?.remove
          return line(gone ? 'willDelete' : (OP_WORDS[kind] ?? 'willEdit'), namedPages(fields))
        })
      : []
  if (lines.length === 0) {
    const insert = deps.textInserts().find((it) => it.id === input.id)
    const pages = insert ? [insert.input.pageIndex + 1] : namedPages(input)
    const key = removes(name, input)
      ? 'willDelete'
      : name === 'find_sensitive_info' && input.mark === true
        ? 'willAdd'
        : (TOOL_WORDS[name] ?? 'willEdit')
    const whole =
      name === 'set_page_size' || name === 'set_watermark' || name === 'set_header_footer'
    lines.push(whole ? t('aiMindWholeDocument', { what: mindText(lang, key) }) : line(key, pages))
  }
  return [...new Set(lines)].map((where) => ({ where }))
}
