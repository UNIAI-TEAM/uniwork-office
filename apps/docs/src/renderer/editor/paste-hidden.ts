import { getTextSerializersFromSchema } from '@tiptap/core'
import { DOMParser as PmDOMParser, type DOMOutputSpec, type Node as PmNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { REDACT_MARK } from '../ai/redact'
import { holdsHidden } from '../../shared/hidden-copy'
import { pasteLinesSlice } from './paste-text'

/**
 * A text-only paste of a copy with hidden words. The plain text cannot carry Hide
 * from AI, so the words are read from the HTML: they take the caret's styling like
 * typing, and the hidden ones stay hidden.
 */
export function pasteHiddenAsText(view: EditorView, html: string): void {
  const { state } = view
  const { schema } = state
  const { $from } = state.selection
  // the caret may stand inside hidden words: only what was copied hidden is hidden
  const marks = (state.storedMarks ?? $from.marks()).filter(
    (mark) => mark.type.name !== REDACT_MARK,
  )
  const textOf = getTextSerializersFromSchema(schema)
  const body = new window.DOMParser().parseFromString(html, 'text/html').body
  // words drawn from a block's own data cannot be marked: they stay out
  for (const drawn of body.querySelectorAll('[data-redaction-inside="atom"]')) drawn.remove()
  // a system clipboard puts line breaks around the copy, which are not words
  for (const node of [...body.childNodes])
    if (node.nodeType === 3 && /^\s*[\r\n]\s*$/.test(node.nodeValue ?? '')) node.remove()
  const lines: PmNode[][] = [[]]
  let inBlock = false
  PmDOMParser.fromSchema(schema)
    .parseSlice(body, { preserveWhitespace: true })
    .content.descendants((node, pos, parent, index) => {
      if (node.isTextblock) {
        if (inBlock) lines.push([])
        inBlock = true
      } else if (node.type.name === 'hardBreak') {
        lines.push([])
      } else if (node.isInline) {
        const range = { from: 0, to: 0 }
        const text =
          node.text ?? textOf[node.type.name]?.({ node, pos, parent: parent!, index, range }) ?? ''
        const hidden = node.marks.find((mark) => mark.type.name === REDACT_MARK)
        if (text) lines.at(-1)!.push(schema.text(text, hidden ? hidden.addToSet(marks) : marks))
      }
    })
  if (!lines.some((line) => line.length)) return
  view.dispatch(
    state.tr
      .replaceSelection(pasteLinesSlice(lines, $from))
      .scrollIntoView()
      .setMeta('paste', true)
      .setMeta('uiEvent', 'paste'),
  )
}

/**
 * A DOM paste with Shift held is a plain paste, which would bring hidden words in
 * unhidden. True when it pasted them itself.
 */
export function pasteShiftedHidden(view: EditorView, event: ClipboardEvent): boolean {
  // ProseMirror's own test for a plain paste: Shift, but not Shift+Insert
  const { input } = view as unknown as { input: { shiftKey: boolean; lastKeyCode: number | null } }
  if (!input.shiftKey || input.lastKeyCode === 45 || !view.editable) return false
  const html = event.clipboardData?.getData('text/html') ?? ''
  if (!holdsHidden(html)) return false
  event.preventDefault()
  pasteHiddenAsText(view, html)
  return true
}

type Draw = (node: PmNode) => DOMOutputSpec

/** words a block draws from its own data, where no mark can show in the copy */
const holdsHiddenData = (node: PmNode) =>
  !!node.attrs.withheld || JSON.stringify(node.attrs).includes('<go:redact')

/** the copy's drawing of such a block says it holds hidden words */
export function markHiddenDraws(nodes: Record<string, Draw>): Record<string, Draw> {
  return Object.fromEntries(
    Object.entries(nodes).map(([name, draw]): [string, Draw] => [
      name,
      (node) => {
        const spec = draw(node)
        if (!Array.isArray(spec) || !holdsHiddenData(node)) return spec
        const [tag, second, ...rest] = spec as unknown as [string, unknown, ...unknown[]]
        const isAttrs =
          !!second &&
          typeof second === 'object' &&
          !Array.isArray(second) &&
          !('nodeType' in second)
        const mark = { 'data-redaction-inside': node.type.isAtom ? 'atom' : '' }
        return (isAttrs
          ? [tag, { ...mark, ...(second as object) }, ...rest]
          : [tag, mark, ...spec.slice(1)]) as unknown as DOMOutputSpec
      },
    ]),
  )
}
