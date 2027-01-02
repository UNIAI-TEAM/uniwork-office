import { getTextSerializersFromSchema } from '@tiptap/core'
import { DOMParser as PmDOMParser, type Node as PmNode } from '@tiptap/pm/model'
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
  const marks = state.storedMarks ?? $from.marks()
  const textOf = getTextSerializersFromSchema(schema)
  const body = new window.DOMParser().parseFromString(html, 'text/html').body
  const lines: PmNode[][] = [[]]
  let inBlock = false
  PmDOMParser.fromSchema(schema)
    .parseSlice(body)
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
