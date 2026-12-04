import { permRegionsAllow } from './perm-regions'
/**
 * Word's Toggle Field Codes: a field shows `{ INSTR }` instead of its cached
 * result. The result text stays in the document; the code view is a
 * display-time decoration (hidden result + widget), so toggling never dirties
 * the file or the undo stack. Shift/⌥F9 semantics: `all` flips every field,
 * per-field toggles are exceptions to it.
 */
import { Extension } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import type { Mark, Node as PmNode } from '@tiptap/pm/model'
import {
  Plugin,
  PluginKey,
  NodeSelection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { closeHistory } from '@tiptap/pm/history'
import { setHfPageFieldsLocked, unlinkHfPageFields } from './hf-field-lock'
import { insertFieldChars, closeFieldCodes } from './field-chars'

export interface FieldRange {
  from: number
  to: number
  instr: string
  mark: Mark
}

interface Range {
  from: number
  to: number
}

interface FieldCodesState {
  all: boolean
  toggled: Range[]
  decos: DecorationSet
}

type FieldCodesMeta = { toggleAll: true } | { toggle: Range }

export const fieldCodesPluginKey = new PluginKey<FieldCodesState>('fieldCodes')

/** the field (contiguous run of one instrField mark instance) around `pos` */
export function fieldRangeAt(state: EditorState, pos: number): FieldRange | null {
  const markType = state.schema.marks.instrField
  if (!markType || pos < 0 || pos > state.doc.content.size) return null
  const $pos = state.doc.resolve(pos)
  const parent = $pos.parent
  if (!parent.isTextblock) return null
  const markOf = (node: PmNode | null | undefined) =>
    node?.isText
      ? node.marks.find((m) => m.type === markType || m.type.name === 'refField')
      : undefined
  const after = parent.childAfter($pos.parentOffset)
  let mark = markOf(after.node)
  let index = after.index
  if (!mark && $pos.parentOffset > 0) {
    const before = parent.childBefore($pos.parentOffset)
    mark = markOf(before.node)
    index = before.index
  }
  if (!mark) return null
  return fieldAround(parent, $pos.start(), index, mark)
}

function fieldAround(parent: PmNode, base: number, index: number, mark: Mark): FieldRange {
  let start = index
  let end = index + 1
  while (start > 0 && mark.isInSet(parent.child(start - 1).marks)) start--
  while (end < parent.childCount && mark.isInSet(parent.child(end).marks)) end++
  let from = base
  for (let i = 0; i < start; i++) from += parent.child(i).nodeSize
  let to = from
  for (let i = start; i < end; i++) to += parent.child(i).nodeSize
  return {
    from,
    to,
    instr: String(
      mark.attrs.instr ?? (mark.type.name === 'refField' ? `REF ${mark.attrs.name}` : ''),
    ),
    mark,
  }
}

/** every field in the document, in order */
export function collectFields(
  doc: PmNode,
  markType = doc.type.schema.marks.instrField,
): FieldRange[] {
  const out: FieldRange[] = []
  if (!markType) return out
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return
    let i = 0
    let offset = pos + 1
    while (i < node.childCount) {
      const child = node.child(i)
      const mark = child.isText ? child.marks.find((m) => m.type === markType) : undefined
      if (!mark) {
        offset += child.nodeSize
        i++
        continue
      }
      const field = fieldAround(node, pos + 1, i, mark)
      out.push(field)
      while (offset < field.to) {
        offset += node.child(i).nodeSize
        i++
      }
    }
    return false
  })
  return out
}

/** Word's code view text: braces with one space padding around the instruction */
export function fieldCodeText(instr: string): string {
  return `{ ${instr.trim()} }`
}

export const typedFieldCode = (text: string): string => text.replace(/[\u201c\u201d]/g, '"').trim()
export const PAGE_FIELD_INSTR = /^\s*(PAGE|NUMPAGES|SECTIONPAGES|PAGEREF)\b/i

const overlaps = (a: Range, b: Range) => a.from < b.to && b.from < a.to

export function isFieldCodeShown(state: EditorState, range: Range): boolean {
  const s = fieldCodesPluginKey.getState(state)
  if (!s) return false
  return s.all !== s.toggled.some((r) => overlaps(r, range))
}

export function toggleFieldCodes(view: EditorView, range: Range): void {
  const meta: FieldCodesMeta = { toggle: { from: range.from, to: range.to } }
  view.dispatch(view.state.tr.setMeta(fieldCodesPluginKey, meta))
}

export function toggleAllFieldCodes(view: EditorView): void {
  const meta: FieldCodesMeta = { toggleAll: true }
  view.dispatch(view.state.tr.setMeta(fieldCodesPluginKey, meta))
}

function buildDecorations(doc: PmNode, all: boolean, toggled: Range[]): DecorationSet {
  if (!all && toggled.length === 0) return DecorationSet.empty
  const decos: Decoration[] = []
  for (const field of collectFields(doc)) {
    if (field.mark.attrs.codeEdit === true) continue
    if (all === toggled.some((r) => overlaps(r, field))) continue
    const code = fieldCodeText(field.instr)
    decos.push(Decoration.inline(field.from, field.to, { class: 'doc-field-result-hidden' }))
    decos.push(
      Decoration.widget(
        field.from,
        () => {
          const el = document.createElement('span')
          el.className = 'doc-field-code'
          el.textContent = code
          return el
        },
        { side: -1, key: `fc:${field.from}:${code}` },
      ),
    )
  }
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

function applyState(tr: Transaction, old: FieldCodesState): FieldCodesState {
  const meta = tr.getMeta(fieldCodesPluginKey) as FieldCodesMeta | undefined
  let { all, toggled } = old
  if (tr.docChanged && toggled.length) {
    toggled = toggled
      .map((r) => ({ from: tr.mapping.map(r.from, 1), to: tr.mapping.map(r.to, -1) }))
      .filter((r) => r.from < r.to)
  }
  if (meta && 'toggleAll' in meta) {
    all = !all
    toggled = []
  } else if (meta) {
    const hit = toggled.findIndex((r) => overlaps(r, meta.toggle))
    toggled = hit === -1 ? [...toggled, meta.toggle] : toggled.filter((_, i) => i !== hit)
  }
  // a change that deletes the last toggled field must also drop its decorations
  const active = all || toggled.length > 0 || old.toggled.length > 0
  if (!meta && !(active && tr.docChanged)) return old
  return { all, toggled, decos: buildDecorations(tr.doc, all, toggled) }
}

export const FieldCodesExtension = Extension.create({
  name: 'fieldCodes',
  addKeyboardShortcuts() {
    return {
      F11: () => stepField(this.editor, 1),
      'Shift-F11': () => stepField(this.editor, -1),
      'Mod-F9': () => insertFieldChars(this.editor),
      'Mod-F11': () => setFieldsLocked(this.editor, true) > 0,
      'Mod-Shift-F11': () => setFieldsLocked(this.editor, false) > 0,
      'Mod-Shift-F9': () => unlinkFields(this.editor) > 0,
    }
  },
  addProseMirrorPlugins() {
    return [
      new Plugin<FieldCodesState>({
        key: fieldCodesPluginKey,
        state: {
          init: () => ({ all: false, toggled: [], decos: DecorationSet.empty }),
          apply: applyState,
        },
        props: {
          decorations(state) {
            return fieldCodesPluginKey.getState(state)?.decos ?? null
          },
        },
      }),
    ]
  },
})

/** Navigate fields without changing the document, including live header/footer atoms. */
function stepField(editor: Editor, direction: 1 | -1): boolean {
  const { state } = editor
  const fields = [
    ...collectFields(state.doc),
    ...collectFields(state.doc, state.schema.marks.refField),
  ].map((field) => ({ from: field.from, atom: false }))
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'hfField') fields.push({ from: pos, atom: true })
  })
  fields.sort((a, b) => a.from - b.from)
  if (!fields.length) return false
  const ordered = direction > 0 ? fields : fields.reverse()
  const field =
    ordered.find((field) => direction * (field.from - state.selection.from) > 0) ?? ordered[0]
  const selection = field.atom
    ? NodeSelection.create(state.doc, field.from)
    : TextSelection.create(state.doc, field.from)
  editor.view.dispatch(state.tr.setSelection(selection).scrollIntoView())
  return true
}

export const isFieldLocked = (mark: Mark): boolean => mark.attrs.locked === true

/** A multi-paragraph bibliography is one field even when only its middle is selected. */
function selectedFields(state: EditorState, only?: FieldRange): FieldRange[] {
  const all = [
    ...collectFields(state.doc),
    ...collectFields(state.doc, state.schema.marks.refField),
  ]
  const touched = all.filter((field) =>
    only
      ? field.from === only.from && field.to === only.to && field.mark.eq(only.mark)
      : state.selection.ranges.some(
          (range) => field.from <= range.$to.pos && field.to >= range.$from.pos,
        ),
  )
  const ids = new Set(
    touched
      .filter((field) => field.mark.attrs.fieldPart && field.mark.attrs.fieldId != null)
      .map((field) => field.mark.attrs.fieldId),
  )
  return all.filter(
    (field) =>
      touched.includes(field) || (field.mark.attrs.fieldPart && ids.has(field.mark.attrs.fieldId)),
  )
}

/** Lock only the fields the selection touches; all changes use the existing permission filter. */
export function setFieldsLocked(editor: Editor, locked: boolean, only?: FieldRange): number {
  if (editor.isDestroyed || !editor.isEditable) return 0
  const headerCount = only ? 0 : setHfPageFieldsLocked(editor, locked)
  const { state } = editor
  const fields = selectedFields(state, only)
  const tr = closeHistory(state.tr)
  let count = 0
  for (const field of fields) {
    if (isFieldLocked(field.mark) === locked || field.mark.attrs.beginXml) continue
    tr.addMark(field.from, field.to, field.mark.type.create({ ...field.mark.attrs, locked }))
    count++
  }
  if (count) editor.view.dispatch(tr)
  return headerCount + (editor.state.doc === state.doc ? 0 : count)
}

/** Keep each cached result and its formatting, removing only the selected field identity. */
export function unlinkFields(editor: Editor, only?: FieldRange): number {
  if (editor.isDestroyed || !editor.isEditable) return 0
  const headerCount = only ? 0 : unlinkHfPageFields(editor)
  const { state } = editor
  const fields = selectedFields(state, only).filter((field) => !field.mark.attrs.beginXml)
  const tr = closeHistory(state.tr)
  for (const field of fields) tr.removeMark(field.from, field.to, field.mark)
  if (fields.length) editor.view.dispatch(tr)
  return headerCount + (editor.state.doc === state.doc ? 0 : fields.length)
}

/** Update a contiguous field once, even when its saved result has mixed formatting. */
export function updateInlineFields(
  editor: Editor,
  valueOf: (instr: string, field?: FieldRange) => string,
  options: { references?: boolean; clean?: boolean } = {},
): number {
  if (editor.isDestroyed || !editor.isEditable) return 0
  const closed = closeFieldCodes(editor, valueOf)
  const { state } = editor
  const tr = state.tr
  let count = 0
  const fields = [
    ...collectFields(state.doc),
    ...(options.references ? collectFields(state.doc, state.schema.marks.refField) : []),
  ].sort((a, b) => b.from - a.from)
  for (const field of fields) {
    if (isFieldLocked(field.mark) || field.mark.attrs.beginXml || field.mark.attrs.fieldPart)
      continue
    const value = valueOf(field.instr, field)
    if (!value) continue
    const unchanged = value === state.doc.textBetween(field.from, field.to, '')
    if (unchanged && !(options.clean && field.mark.attrs.dirty)) continue
    const nextMark = options.clean
      ? field.mark.type.create({ ...field.mark.attrs, dirty: false })
      : field.mark
    const marks = (state.doc.nodeAt(field.from)?.marks ?? [field.mark]).map((m) =>
      m.eq(field.mark) ? nextMark : m,
    )
    const candidate = unchanged
      ? state.tr.addMark(field.from, field.to, nextMark)
      : state.tr.replaceWith(field.from, field.to, state.schema.text(value, marks))
    if (editor.storage.permRegions?.enabled && !permRegionsAllow(candidate)) continue
    for (const step of candidate.steps) tr.step(step)
    count++
  }
  if (count) editor.view.dispatch(tr)
  return closed + (editor.state.doc === state.doc ? 0 : count)
}

/**
 * Edit Field… OK: rewrite the instruction and refresh the cached result in
 * one step (`value` empty = keep the old result, e.g. REF fields Word
 * recomputes on open). The run's other marks survive.
 */
export function setFieldInstr(
  editor: Editor,
  range: FieldRange,
  instr: string,
  value: string,
): boolean {
  const next = instr.trim()
  if (!next || !editor.isEditable) return false
  const { state } = editor
  const markType = state.schema.marks.instrField
  if (!markType) return false
  const mark = markType.create({ ...range.mark.attrs, instr: next, codeEdit: false, dirty: true })
  const text =
    (!isFieldLocked(range.mark) && value) || state.doc.textBetween(range.from, range.to, '')
  if (!text) return false
  const runMarks = state.doc.nodeAt(range.from)?.marks ?? []
  const marks = [...runMarks.filter((m) => m.type !== markType && m.type.name !== 'refField'), mark]
  const tr = state.tr.replaceWith(range.from, range.to, state.schema.text(text, marks))
  editor.view.dispatch(tr)
  return editor.state.doc !== state.doc
}
