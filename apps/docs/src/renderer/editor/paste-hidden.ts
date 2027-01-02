import { getTextSerializersFromSchema } from '@tiptap/core'
import {
  DOMParser as PmDOMParser,
  type DOMOutputSpec,
  type Node as PmNode,
  type Schema,
} from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { REDACT_MARK } from '../ai/redact'
import { holdsHidden } from '../../shared/hidden-copy'
import { showToast } from '../components/toast-bus'
import { t } from '../i18n/locale'
import { pasteLinesSlice } from './paste-text'

/** drawings the HTML parser has no rule for: their words would come in as ordinary text */
const UNPARSED_HIDDEN = ['.doc-nested-table', '.doc-cell-boxes']
  .map((drawing) => `${drawing}[data-redaction-inside]`)
  .join()
/** a whole text box too, in an editor with no block to hold it (inside a box or a header) */
const WHOLE_BOX = '.doc-protected-textboxes[data-redaction-inside]'

/** says that hidden words could not stay hidden, so nothing was pasted */
function refusePaste(): false {
  showToast(t('appPasteHiddenRefused'), 'error')
  return false
}

/**
 * A paste that keeps formatting would still lose the mark on some of this copy's
 * words. True when so, and the person is told: the caller pastes nothing.
 */
export function refuseUnmarkedPaste(html: string, schema: Schema): boolean {
  if (!holdsHidden(html)) return false
  const body = new window.DOMParser().parseFromString(html, 'text/html').body
  const unparsed = schema.nodes.docProtected ? UNPARSED_HIDDEN : `${UNPARSED_HIDDEN},${WHOLE_BOX}`
  if (!body.querySelector(unparsed)) return false
  refusePaste()
  return true
}

/**
 * A cell, field or title edited in place keeps its text only, so no mark can stay
 * there. True when `element` is in one, and the person is told.
 */
export function refusePasteInPlace(element: EventTarget | null): boolean {
  const host = element instanceof Element ? element.closest('[contenteditable="true"]') : null
  if (!host || host.classList.contains('ProseMirror') || !host.closest('.ProseMirror')) return false
  refusePaste()
  return true
}

/** the same for the browser's own paste there, which the editor never sees */
export function stopHiddenPasteInPlace(event: Event): void {
  const html = (event as ClipboardEvent).clipboardData?.getData('text/html') ?? ''
  if (!event.defaultPrevented && holdsHidden(html) && refusePasteInPlace(event.target))
    event.preventDefault()
}

/**
 * A text-only paste of a copy with hidden words. The plain text cannot carry Hide
 * from AI, so the words are read from the HTML: they take the caret's styling like
 * typing, and the hidden ones stay hidden. False when nothing was pasted.
 */
export function pasteHiddenAsText(view: EditorView, html: string): boolean {
  const { state } = view
  const { schema } = state
  const { $from } = state.selection
  // the caret may stand inside hidden words: only what was copied hidden is hidden
  const marks = (state.storedMarks ?? $from.marks()).filter(
    (mark) => mark.type.name !== REDACT_MARK,
  )
  const textOf = getTextSerializersFromSchema(schema)
  const body = new window.DOMParser().parseFromString(html, 'text/html').body
  // words drawn from a block's own data cannot be marked, and leaving them out loses them
  for (const drawn of body.querySelectorAll('[data-redaction-inside="atom"]')) {
    if (drawn.textContent?.trim()) return refusePaste()
    drawn.remove()
  }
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
  if (!lines.some((line) => line.length)) return false
  view.dispatch(
    state.tr
      .replaceSelection(pasteLinesSlice(lines, $from))
      .scrollIntoView()
      .setMeta('paste', true)
      .setMeta('uiEvent', 'paste'),
  )
  return true
}

/**
 * A DOM paste that would bring hidden words in unhidden: a plain one (Shift held),
 * or one of a shape the editor cannot read back. True when it dealt with it.
 */
export function pasteHiddenFromDom(view: EditorView, event: ClipboardEvent): boolean {
  if (!view.editable) return false
  const html = event.clipboardData?.getData('text/html') ?? ''
  if (!holdsHidden(html)) return false
  // ProseMirror's own test for a plain paste: Shift, but not Shift+Insert
  const { input } = view as unknown as { input: { shiftKey: boolean; lastKeyCode: number | null } }
  const plain = input.shiftKey && input.lastKeyCode !== 45
  if (plain) pasteHiddenAsText(view, html)
  else if (!refuseUnmarkedPaste(html, view.state.schema)) return false
  event.preventDefault()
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
