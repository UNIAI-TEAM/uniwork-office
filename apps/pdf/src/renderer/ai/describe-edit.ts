/**
 * What an editing call is about to do, for the card of "ask": the PDF shows no preview. Each line
 * says the kind of change in plain words, quoting the file's own words where the call names them,
 * and the page as the person counts them on screen. The arguments are read as the tools read them
 * (`tools.ts`), so what empties something is said as a deletion.
 */
import type { AgentToolCall, MindChange } from '@genoffice/agent-core'
import type { Lang } from '@genoffice/i18n'
import { mindExcerpt, mindText, type MindStringKey } from '@genoffice/ui'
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
  delete_image: 'willPictureDelete',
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

/** the kinds of line that take something away: two alike are two things gone */
const GONE = new Set<MindStringKey>([
  'willDelete',
  'willDeleteText',
  'willCommentDelete',
  'willPictureDelete',
  'willWatermarkRemove',
])

/** the tools that change every page */
const WHOLE = new Set(['set_page_size', 'set_watermark', 'set_header_footer'])

/** the ops and tools whose `id` says what they change; any other call goes by its pages */
const BY_ID = new Set([
  'removeMarkup',
  'removeDrawing',
  'moveDrawing',
  'setNoteContents',
  'removeTextEdit',
  'removeTextInsert',
  'patchTextInsert',
  'removeImageEdit',
  'removeFormField',
  'edit_inserted_text',
  'move_inserted_text',
  'delete_inserted_text',
])

export interface DescribeEditDeps {
  lang: Lang
  t: TFunc
  pageCount(): number
  /** original 0-based page indices in the order on screen */
  pageOrder(): readonly number[]
  /** what is added and not saved yet, by record id: inserted text (with its words), markups,
   *  drawings, fields */
  pendingItems(): readonly { id: string; pageIndex: number; text?: string }[]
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
  /** the pending thing an id names, as the tools take the id */
  const pending = (id: unknown) => {
    if (typeof id !== 'string') return undefined
    const bare = [pendingId(id, 'T', ''), pendingId(id, 'P', '')]
    return deps.pendingItems().find((it) => bare.includes(it.id))
  }
  const pendingPage = (id: unknown): number[] => {
    const item = pending(id)
    return item ? [item.pageIndex + 1] : []
  }
  /** the words a value holds, as a line quotes them; empty where it holds none */
  const quote = (value: unknown): string => (typeof value === 'string' ? mindExcerpt(value) : '')
  /** a line that quotes the file, or the plain one where the call gives nothing to quote */
  const quoting = (
    quoted: MindStringKey,
    plain: MindStringKey,
    params: Record<string, string>,
  ): { key: MindStringKey; what: string } =>
    Object.values(params).every(Boolean)
      ? { key: quoted, what: mindText(lang, quoted, params) }
      : { key: plain, what: words(plain) }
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
    lines.push({ where, gone: GONE.has(key) })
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
    // the page goes, not what is written on it: said as the done list says it
    if (kind === 'deletePage') {
      const page = Number(fields.page ?? fields.pageIndex)
      if (Number.isInteger(page) && page > 0) {
        return say('willDelete', t('aiToolDelete', { page: shownAt(page) ?? page }))
      }
    }
    const input = fieldsOf(fields.input)
    const plain =
      kind === 'editFormWidget' && input.remove ? 'willDelete' : (OP_WORDS[kind] ?? 'willEdit')
    const { key, what } =
      kind === 'removeTextInsert'
        ? quoting('willDeleteText', plain, { text: quote(pending(fields.id)?.text) })
        : { key: plain, what: words(plain) }
    // what an id names is where it is, whatever page the call also says
    const pages = BY_ID.has(kind) ? pendingPage(fields.id) : namedPages(fields)
    say(key, onPages(what, pages))
  }

  /** a line about the paragraph a fragment names; `key` is the kind it counts as */
  const paragraph = (
    line: 'aiMindDeleteParagraph' | 'aiMindRewriteParagraph' | 'aiMindMoveBlock',
    key: MindStringKey,
    plain: MindStringKey,
    input: Fields,
  ): { key: MindStringKey; what: string } => {
    const text = quote(input.paragraph_text)
    return text ? { key, what: t(line, { text }) } : { key: plain, what: words(plain) }
  }

  /** what one tool call says it does, before where */
  const deed = (name: string, input: Fields): { key: MindStringKey; what: string } => {
    const plain = (key: MindStringKey) => ({ key, what: words(key) })
    const emptied = (value: unknown): boolean => !replacementText(value)
    switch (name) {
      case 'markup_text': {
        const text = quote(input.text)
        return input.type === 'highlight' && text
          ? { key: 'willFormatText', what: t('aiMindHighlight', { text }) }
          : quoting('willFormatText', 'willFormat', { text })
      }
      case 'add_note':
        return quoting('willCommentOn', 'willComment', { text: quote(input.anchor_text) })
      case 'edit_text':
        return emptied(input.new_text)
          ? quoting('willDeleteText', 'willDelete', { text: quote(input.old_text) })
          : quoting('willReplaceWith', 'willReplace', {
              find: quote(input.old_text),
              replace: quote(replacementText(input.new_text)),
            })
      // the fragment only finds the text: the edit takes the whole of what it is in (one paragraph
      // of it for a rewrite, the whole box for a move), and the line says so
      case 'edit_block':
        return emptied(input.new_text)
          ? paragraph('aiMindDeleteParagraph', 'willDeleteText', 'willDelete', input)
          : paragraph('aiMindRewriteParagraph', 'willReplaceText', 'willReplace', input)
      case 'move_text_block':
        return paragraph('aiMindMoveBlock', 'willMoveText', 'willMove', input)
      case 'insert_text':
      case 'add_form_mark': {
        const before = input.placement === 'above' || input.placement === 'left'
        return quoting(before ? 'willAddBefore' : 'willAddAfter', 'willAdd', {
          text: quote(input.anchor_text),
        })
      }
      case 'edit_inserted_text':
        return quoting('willReplaceText', 'willReplace', {
          text: quote(pending(input.id)?.text),
        })
      case 'move_inserted_text':
        return quoting('willMoveText', 'willMove', { text: quote(pending(input.id)?.text) })
      case 'delete_inserted_text':
        return quoting('willDeleteText', 'willDelete', { text: quote(pending(input.id)?.text) })
      case 'set_watermark':
        return plain(emptied(input.text) ? 'willWatermarkRemove' : 'willPage')
      case 'set_header_footer':
        return plain(removesStamps({ id: '', name, input }) ? 'willDelete' : 'willHeader')
      case 'find_sensitive_info':
        return plain(input.mark === true ? 'willAdd' : 'willEdit')
      default:
        return plain(TOOL_WORDS[name] ?? 'willEdit')
    }
  }

  const tool = (name: string, input: Fields): void => {
    if (name === 'insert_blank_page') return say('willAdd', newPage(input.after_page))
    const { key, what } = deed(name, input)
    if (WHOLE.has(name)) return say(key, t('aiMindWholeDocument', { what }))
    say(key, onPages(what, BY_ID.has(name) ? pendingPage(input.id) : namedPages(input)))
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
