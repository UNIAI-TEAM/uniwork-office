/**
 * What an editing call is about to do, for the card of "ask": the PDF shows no preview. Each line
 * says the kind of change and where, as the person counts the pages on screen. The arguments are
 * read as the tools read them (`tools.ts`), so what empties something is said as a deletion.
 */
import type { AgentToolCall, MindChange } from '@genoffice/agent-core'
import type { Lang } from '@genoffice/i18n'
import { mindText, type MindStringKey } from '@genoffice/ui'
import type { TFunc } from '../i18n/locale'
import { parsePageRanges } from '../view-config'
import { pagesLabel } from './selection-scope'
import { headerFooterSlots, pendingId, replacementText } from './tools'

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
  deletePage: 'willDelete',
  setPageOrder: 'willMove',
}

/** the tools that change every page */
const WHOLE = new Set(['set_page_size', 'set_watermark', 'set_header_footer'])

export interface DescribeEditDeps {
  lang: Lang
  t: TFunc
  pageCount(): number
  /** original 0-based page indices in the order on screen */
  pageOrder(): readonly number[]
  /** what is added and not saved yet, by record id: inserted text, markups, drawings, fields */
  pendingItems(): readonly { id: string; pageIndex: number }[]
  formFieldKind(name: string): string | undefined
}

type Fields = Record<string, unknown>

const fieldsOf = (value: unknown): Fields =>
  (typeof value === 'object' && value !== null ? value : {}) as Fields

/** true for a call that takes away the watermark or the header and footer added this session */
export function removesStamps({ name, input }: AgentToolCall): boolean {
  if (name === 'set_watermark') return !replacementText(input.text)
  if (name === 'set_header_footer') {
    return (
      input.page_number !== true && Object.values(headerFooterSlots(input)).every((slot) => !slot)
    )
  }
  return name === 'apply_ops' && Array.isArray(input.ops)
    ? input.ops.some((op: unknown) => fieldsOf(op).op === 'setStamps')
    : false
}

export function describeEdit(call: AgentToolCall, deps: DescribeEditDeps): MindChange[] {
  const { t, lang } = deps
  const order = deps.pageOrder()
  const words = (key: MindStringKey): string => mindText(lang, key)
  /** where the page of this number stands now: moved and deleted pages shift those after them */
  const shownAt = (page: number): number | undefined => {
    const at = order.indexOf(page - 1)
    return at < 0 ? undefined : at + 1
  }
  const onPages = (what: string, pages: readonly number[]): string => {
    const shown = [...new Set(pages.map((page) => shownAt(page) ?? page))].sort((a, b) => a - b)
    if (shown.length === 0) return what
    if (shown.length >= deps.pageCount() && deps.pageCount() > 1) {
      return t('aiMindWholeDocument', { what })
    }
    return t(shown.length === 1 ? 'aiMindOnPage' : 'aiMindOnPages', {
      what,
      page: pagesLabel(shown),
    })
  }
  /** the page numbers a call's own arguments name, in the document's numbering */
  const namedPages = (input: Fields): number[] => {
    if (Array.isArray(input.pages)) return input.pages.map(Number).filter((n) => n > 0)
    if (typeof input.pages === 'string') {
      const text = input.pages.trim()
      if (text.toLowerCase() === 'all') return order.map((i) => i + 1)
      return parsePageRanges(text, deps.pageCount()) ?? []
    }
    const page = Number(input.page ?? fieldsOf(input.field).pageIndex ?? undefined)
    if (Number.isInteger(page) && page > 0) return [page]
    const field = Number(fieldsOf(input.field).page)
    return Number.isInteger(field) && field > 0 ? [field] : []
  }
  /** the page of the pending thing an id names, as the tools take the id */
  const pendingPage = (id: unknown): number[] => {
    if (typeof id !== 'string') return []
    const bare = [pendingId(id, 'T', ''), pendingId(id, 'P', '')]
    const item = deps.pendingItems().find((it) => bare.includes(it.id))
    return item ? [item.pageIndex + 1] : []
  }
  const newPage = (after: unknown): string => {
    const what = words('willAdd')
    if (Number(after) === 0) return t('aiMindNewFirstPage', { what })
    const page = shownAt(Number(after))
    // a page an earlier call of the same card adds has no place yet
    return page === undefined
      ? t('aiMindNewPage', { what })
      : t('aiMindNewPageAfter', { what, page: String(page) })
  }

  /** a deletion is listed every time: two alike are two things gone */
  const lines: { where: string; gone: boolean }[] = []
  const say = (key: MindStringKey, where: string): void => {
    lines.push({ where, gone: key === 'willDelete' || key === 'willCommentDelete' })
  }
  const named = (
    key: MindStringKey,
    text: 'aiMindFormField' | 'aiMindProperty',
    name: string,
  ): void => say(key, t(text, { what: words(key), name }))

  const op = (fields: Fields): void => {
    const kind = String(fields.op)
    if (kind === 'insertBlankPage')
      return say('willAdd', newPage(fields.after ?? fields.after_page))
    if (kind === 'setFormValue') {
      const value = fieldsOf(fields.value)
      const name = String(value.name ?? '')
      // as the tool takes it: a checkbox goes by its tick, every other field by its text
      const field = deps.formFieldKind(name)
      const emptied =
        field !== 'checkbox' &&
        !(field === undefined && value.checked === true) &&
        String(value.value ?? '') === ''
      return named(emptied ? 'willDelete' : 'willEdit', 'aiMindFormField', name)
    }
    if (kind === 'setMetadata') {
      // null forgets the pending properties: the file keeps its own
      if (fields.metadata === null) {
        return say('willEdit', t('aiMindWholeDocument', { what: words('willEdit') }))
      }
      for (const [name, value] of Object.entries(fieldsOf(fields.metadata))) {
        if (value === undefined || value === null) continue
        const key = String(value).trim() === '' ? 'willDelete' : 'willEdit'
        named(key, 'aiMindProperty', name)
      }
      return
    }
    const input = fieldsOf(fields.input)
    const key =
      kind === 'editFormWidget' && input.remove ? 'willDelete' : (OP_WORDS[kind] ?? 'willEdit')
    // what an id names is where it is, whatever page the call also says
    const pages = typeof fields.id === 'string' ? pendingPage(fields.id) : namedPages(fields)
    say(key, onPages(words(key), pages))
  }

  const tool = (name: string, input: Fields): void => {
    if (name === 'insert_blank_page') return say('willAdd', newPage(input.after_page))
    const emptied =
      ((name === 'edit_text' || name === 'edit_block') && !replacementText(input.new_text)) ||
      removesStamps({ id: '', name, input })
    const key = emptied
      ? 'willDelete'
      : name === 'find_sensitive_info' && input.mark === true
        ? 'willAdd'
        : (TOOL_WORDS[name] ?? 'willEdit')
    if (WHOLE.has(name)) return say(key, t('aiMindWholeDocument', { what: words(key) }))
    say(
      key,
      onPages(words(key), typeof input.id === 'string' ? pendingPage(input.id) : namedPages(input)),
    )
  }

  if (call.name === 'apply_ops') {
    for (const item of Array.isArray(call.input.ops) ? call.input.ops : []) op(fieldsOf(item))
  }
  if (lines.length === 0) tool(call.name, call.input)
  const seen = new Set<string>()
  return lines
    .filter(({ where, gone }) => {
      if (gone) return true
      const first = !seen.has(where)
      seen.add(where)
      return first
    })
    .map(({ where }) => ({ where }))
}
