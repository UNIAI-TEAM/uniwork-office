import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { afterRespellKick, beginSpellingEdit } from './respell-kick-gate'

const WORD_CHAR = /[\p{L}\p{N}\p{M}'’_-]/u

const isWordChar = (ch: string | undefined) => ch !== undefined && WORD_CHAR.test(ch)

/**
 * Document range of Chromium's misspelled word around `pos` (the right-click
 * position). The word text is matched inside the clicked textblock at word
 * boundaries; when it occurs several times the occurrence containing (or
 * touching) the click wins. Null when the click is not on that word.
 */
export function misspelledRangeAt(
  doc: PMNode,
  pos: number,
  word: string,
): { from: number; to: number } | null {
  if (!word || pos < 0 || pos > doc.content.size) return null
  const $pos = doc.resolve(pos)
  const parent = $pos.parent
  if (!parent.isTextblock) return null
  const start = $pos.start()
  // one placeholder char per inline atom keeps string offsets aligned with positions
  const text = parent.textBetween(0, parent.content.size, undefined, '￼')
  const offset = pos - start
  let best: { from: number; to: number } | null = null
  let bestDist = Infinity
  let idx = text.indexOf(word)
  while (idx !== -1) {
    const end = idx + word.length
    if (!isWordChar(text[idx - 1]) && !isWordChar(text[end])) {
      const dist = offset < idx ? idx - offset : offset > end ? offset - end : 0
      if (dist < bestDist) {
        bestDist = dist
        best = { from: start + idx, to: start + end }
      }
    }
    idx = text.indexOf(word, idx + 1)
  }
  return best && bestDist <= 1 ? best : null
}

/** Replace the misspelled word at the right-click position through ProseMirror so undo and marks survive. */
export function replaceMisspelledWord(
  editor: Editor,
  pos: number,
  word: string,
  replacement: string,
): boolean {
  const range = misspelledRangeAt(editor.state.doc, pos, word)
  if (!range) return false
  return editor
    .chain()
    .focus()
    .command(({ tr }) => {
      tr.insertText(replacement, range.from, range.to)
      return true
    })
    .run()
}

/**
 * Blink's edit and the IPC reply travel on different pipes, and on a loaded
 * machine the edit can trail the reply by well over a frame. The fallback
 * waits for the document to change, up to this long.
 */
const BLINK_REPLACE_GRACE_MS = 1500

/**
 * Let Blink edit the clicked word in place so sibling spelling markers survive
 * and ProseMirror records a single undo step. Prefer the located word's range;
 * the native marker can still be used when the DOM range edit is unavailable.
 */
export function applySpellingSuggestion(
  editor: Editor,
  pos: number | null,
  word: string,
  replacement: string,
  blinkReplace?: (replacement: string) => Promise<void>,
): void {
  // the right-click position goes stale if the document changes while the
  // edit waits: follow it through every transaction until the edit runs
  let at = pos
  const follow = ({ transaction }: { transaction: Transaction }) => {
    if (at != null) at = transaction.mapping.map(at)
  }
  editor.on('transaction', follow)
  // after Add to Dictionary the respell kick may still own the caret text node
  afterRespellKick(() => {
    editor.off('transaction', follow)
    applyNow(editor, at, word, replacement, blinkReplace)
  })
}

function applyNow(
  editor: Editor,
  pos: number | null,
  word: string,
  replacement: string,
  blinkReplace?: (replacement: string) => Promise<void>,
): void {
  if (editor.isDestroyed) return
  const range = pos != null ? misspelledRangeAt(editor.state.doc, pos, word) : null
  const fallback = () => {
    if (range) replaceMisspelledWord(editor, range.from, word, replacement)
  }
  if (!blinkReplace) return fallback()
  // Blink replaces the marker under the selection, and a right-click inside a
  // range keeps that range: aim it at the clicked word first
  if (range) editor.commands.setTextSelection(range)
  else if (!editor.state.selection.empty) return
  const before = editor.state.doc
  // a respell kick must not snapshot the caret text node until Blink's edit
  // (or the fallback) has landed: its scrub would restore the pre-edit text
  const endEdit = beginSpellingEdit()
  editor.view.focus()
  let settled = false
  const finish = (landed: boolean) => {
    if (settled) return
    settled = true
    editor.off('transaction', onTransaction)
    clearTimeout(timer)
    try {
      if (!landed && !editor.isDestroyed) fallback()
    } finally {
      endEdit()
    }
  }
  const onTransaction = () => {
    if (editor.state.doc !== before) finish(true)
  }
  editor.on('transaction', onTransaction)
  const timer = setTimeout(
    () => finish(editor.isDestroyed || editor.state.doc !== before),
    BLINK_REPLACE_GRACE_MS,
  )
  // A dictionary refresh can move Blink's private spelling marker while the
  // menu is open. Replace the verified selection with a browser edit: this
  // keeps the sibling markers and undo, without relying on the old marker.
  const view = editor.view
  const doc = view.dom.ownerDocument
  if (range && typeof doc.execCommand === 'function') {
    const sel = doc.getSelection()
    const active = sel?.rangeCount ? sel.getRangeAt(0) : null
    try {
      if (
        active &&
        view.dom.contains(active.commonAncestorContainer) &&
        view.posAtDOM(active.startContainer, active.startOffset) === range.from &&
        view.posAtDOM(active.endContainer, active.endOffset) === range.to &&
        active.toString() === word &&
        doc.execCommand('insertText', false, replacement)
      )
        return
    } catch {
      // The view or the selection can disappear; recheck the model in the fallback.
    }
    finish(false)
    return
  }
  void blinkReplace(replacement).catch(() => finish(false))
}
