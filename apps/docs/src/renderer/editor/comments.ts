/**
 * Comment mark operations for Review → New/Delete Comment.
 *
 * The comment mark stores space-separated ids so overlapping comments share
 * one mark instance; adding/removing an id therefore rewrites the ids attr
 * per text node instead of blindly stacking marks.
 */
import type { Editor } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { isHistoryTransaction } from '@tiptap/pm/history'
import type { CommentInfo } from '@genoffice/docx-engine'
import { TRACK_IGNORE } from './revisions'
import { nearestWordSegment, wordSegmentAt } from './word-range'

// Only the anchors live in ProseMirror. Keep the cards for removed anchors
// until that editor discards its history or restores the anchor.
interface RemovedComment {
  card: CommentInfo
  // Replies without their own anchor follow the parent that removed them.
  anchorId: string
}
const removedComments = new WeakMap<Editor, Map<string, RemovedComment>>()

export function clearCommentHistory(editor: Editor): void {
  removedComments.get(editor)?.clear()
}

export function nextCommentId(comments: CommentInfo[], editor?: Editor): string {
  let max = comments.reduce((acc, c) => Math.max(acc, parseInt(c.id, 10) || 0), 0)
  if (editor)
    for (const id of removedComments.get(editor)?.keys() ?? []) max = Math.max(max, Number(id) || 0)
  return String(max + 1)
}

export function observeCommentHistory(
  editor: Editor,
  getComments: () => CommentInfo[] | null,
  setComments: (rows: CommentInfo[]) => void,
): () => void {
  const removed = new Map<string, RemovedComment>()
  removedComments.set(editor, removed)
  // Unchanged paragraphs keep their ProseMirror nodes. Cache their IDs so
  // typing does not rescan the text of the whole document each time.
  const cached = new WeakMap<PmNode, Set<string>>()
  const idsOf = (node: PmNode): Set<string> => {
    const found = cached.get(node)
    if (found) return found
    const ids = new Set<string>()
    if (node.isText) {
      const mark = node.marks.find((m) => m.type === node.type.schema.marks.comment)
      if (mark) for (const id of String(mark.attrs.ids ?? '').split(' ')) if (id) ids.add(id)
    } else {
      for (const id of node.attrs.commentStarts ?? []) ids.add(id)
      for (const id of node.attrs.commentEnds ?? []) ids.add(id)
      node.forEach((child) => {
        for (const id of idsOf(child)) ids.add(id)
      })
    }
    cached.set(node, ids)
    return ids
  }
  const sync = ({ transaction: tr }: { transaction: Transaction }) => {
    if (!tr.docChanged || tr.getMeta('addToHistory') === false) return
    const live = getComments()
    if (!live || (!live.length && !removed.size)) return
    const before = idsOf(tr.before)
    const after = idsOf(editor.state.doc)
    const lost = (id: string) => before.has(id) && !after.has(id)
    const restored = (id: string) => !before.has(id) && after.has(id)
    const next = live.filter((card) => {
      if (!lost(card.id) && !(card.parentId && lost(card.parentId) && !after.has(card.id)))
        return true
      removed.set(card.id, { card, anchorId: lost(card.id) ? card.id : card.parentId! })
      return false
    })
    // A forward add supplies its own metadata after dispatch. Only the
    // history plugin brings back an old anchor without writing its card.
    if (isHistoryTransaction(tr)) {
      for (const [id, { card, anchorId }] of removed) {
        if (restored(anchorId)) {
          removed.delete(id)
          if (!next.some((existing) => existing.id === id)) next.push(card)
        }
      }
    }
    if (next.length !== live.length || next.some((card, i) => card !== live[i])) setComments(next)
  }
  editor.on('transaction', sync)
  return () => {
    editor.off('transaction', sync)
    removedComments.delete(editor)
  }
}

/**
 * The word under a collapsed caret, as Word anchors a new comment when
 * nothing is selected. Null for a non-empty selection, a caret outside any
 * word, or a caret in a non-text block.
 */
export function wordRangeAtCaret(editor: Editor): { from: number; to: number } | null {
  const { $from, empty } = editor.state.selection
  if (!empty || !$from.parent.isTextblock) return null
  // NUL stands in for leaf nodes: never word-like, so offsets stay aligned
  const text = $from.parent.textBetween(0, $from.parent.content.size, '\0', '\0')
  const seg = wordSegmentAt(text, $from.parentOffset)
  if (!seg) return null
  const start = $from.start()
  return { from: start + seg.start, to: start + seg.end }
}

/**
 * What a new comment holds on to at a collapsed caret: the word there, or in
 * a paragraph whose caret touches no word the nearest one, the one before the
 * caret first. A paragraph without a word gives its nearest character.
 */
export function commentRangeAtCaret(editor: Editor): { from: number; to: number } | null {
  const word = wordRangeAtCaret(editor)
  if (word) return word
  const { $from, empty } = editor.state.selection
  if (!empty || !$from.parent.isTextblock) return null
  const text = $from.parent.textBetween(0, $from.parent.content.size, '\0', '\0')
  const start = $from.start()
  const at = $from.parentOffset
  const seg = nearestWordSegment(text, at)
  if (seg) return { from: start + seg.start, to: start + seg.end }
  const isText = (offset: number) => offset >= 0 && offset < text.length && text[offset] !== '\0'
  for (let reach = 0; reach <= text.length; reach++) {
    const offset = [at - 1 - reach, at + reach].find(isText)
    if (offset === undefined) continue
    // the whole character: half of an emoji would be two broken runs in the file
    const whole = new Intl.Segmenter().segment(text).containing(offset)!
    return { from: start + whole.index, to: start + whole.index + whole.segment.length }
  }
  return null
}

const idList = (value: unknown): string[] => (Array.isArray(value) ? (value as string[]) : [])

const CELL_TYPES = new Set(['docTableCell', 'docTableHeader'])

/**
 * The empty paragraph of the body or of a table cell the caret is in, as its
 * position: a comment there has no text to mark, so the paragraph holds its
 * range, opening and closing around nothing (what Word writes for a comment
 * on an empty paragraph). Null anywhere else.
 */
export function emptyParagraphAtCaret(state: EditorState): number | null {
  const { $from, empty } = state.selection
  if (!empty || !$from.parent.isTextblock) return null
  const inCell = $from.depth === 4 && CELL_TYPES.has($from.node(3).type.name)
  if ($from.depth !== 1 && !inCell) return null
  if ($from.parent.content.size > 0 || !$from.parent.type.spec.attrs?.commentStarts) return null
  return $from.before()
}

/** whether New Comment has something to hold on to: a selection, text in the caret's paragraph, or an empty paragraph */
export const canCommentAt = (editor: Editor): boolean =>
  !editor.state.selection.empty ||
  commentRangeAtCaret(editor) !== null ||
  emptyParagraphAtCaret(editor.state) !== null

/** attach `id` to the selection's text, or to the empty paragraph a bare caret is in; false with neither */
export function addCommentToSelection(editor: Editor, id: string): boolean {
  const { from, to } = editor.state.selection
  if (addCommentToRange(editor, from, to, id)) return true
  const pos = emptyParagraphAtCaret(editor.state)
  const node = pos === null ? null : editor.state.doc.nodeAt(pos)
  if (pos === null || !node) return false
  const before = editor.state.doc
  const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
    ...node.attrs,
    commentStarts: [...idList(node.attrs.commentStarts), id],
    commentEnds: [...idList(node.attrs.commentEnds), id],
  })
  editor.view.dispatch(tr.setMeta(TRACK_IGNORE, true))
  // refused (an AI run held to the selection): no anchor, so no comment
  return editor.state.doc !== before
}

/** attach `id` to every text node between the positions; false for an empty range */
export function addCommentToRange(editor: Editor, from: number, to: number, id: string): boolean {
  const { state } = editor
  if (from >= to) return false
  const markType = state.schema.marks.comment
  const tr = state.tr
  tr.setMeta(TRACK_IGNORE, true)
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return
    const start = Math.max(pos, from)
    const end = Math.min(pos + node.nodeSize, to)
    if (start >= end) return
    const existing = node.marks.find((m) => m.type === markType)
    const ids = new Set(
      String(existing?.attrs.ids ?? '')
        .split(' ')
        .filter(Boolean),
    )
    ids.add(id)
    tr.addMark(start, end, markType.create({ ids: [...ids].sort().join(' ') }))
  })
  editor.view.dispatch(tr)
  // refused (an AI run held to the selection): no anchor, so no comment
  return !tr.docChanged || editor.state.doc !== state.doc
}

/** strip `id` from every comment mark in the document (mark removed when it was the last id) */
export function removeCommentFromDoc(editor: Editor, id: string): void {
  removeCommentsFromDoc(editor, [id])
}

/** one pass for a whole batch (Delete All Comments): per-id passes would rescan the document each time */
export function removeCommentsFromDoc(editor: Editor, victims: Iterable<string>): void {
  const gone = new Set(victims)
  if (gone.size === 0) return
  const { state } = editor
  const markType = state.schema.marks.comment
  const tr = state.tr
  tr.setMeta(TRACK_IGNORE, true)
  state.doc.descendants((node, pos) => {
    if (node.isText) {
      const existing = node.marks.find((m) => m.type === markType)
      if (!existing) return
      const ids = String(existing.attrs.ids ?? '')
        .split(' ')
        .filter(Boolean)
      if (!ids.some((x) => gone.has(x))) return
      const remaining = ids.filter((x) => !gone.has(x))
      const from = pos
      const to = pos + node.nodeSize
      if (remaining.length === 0) tr.removeMark(from, to, markType)
      else tr.addMark(from, to, markType.create({ ids: remaining.join(' ') }))
      return
    }

    // Cross-paragraph ranges live on block attrs rather than text marks.
    // Clear both endpoints in the same transaction so a deleted comment can
    // never be serialized back as orphaned commentRangeStart/End markers.
    const starts = Array.isArray(node.attrs?.commentStarts)
      ? (node.attrs.commentStarts as string[])
      : []
    const ends = Array.isArray(node.attrs?.commentEnds) ? (node.attrs.commentEnds as string[]) : []
    if (!starts.some((x) => gone.has(x)) && !ends.some((x) => gone.has(x))) return
    const remainingStarts = starts.filter((value) => !gone.has(value))
    const remainingEnds = ends.filter((value) => !gone.has(value))
    tr.setNodeMarkup(pos, undefined, {
      ...node.attrs,
      commentStarts: remainingStarts.length > 0 ? remainingStarts : null,
      commentEnds: remainingEnds.length > 0 ? remainingEnds : null,
    })
  })
  if (tr.steps.length > 0) editor.view.dispatch(tr)
}

/** Append `newId` to every text range anchored by the `parentId` comment (Word: replies share the parent anchor) */
export function addReplyToCommentRange(editor: Editor, parentId: string, newId: string): boolean {
  const { state } = editor
  const markType = state.schema.marks.comment
  const tr = state.tr
  tr.setMeta(TRACK_IGNORE, true)
  let found = false
  state.doc.descendants((node, pos) => {
    if (!node.isText) {
      // a range the paragraph holds: the reply opens and closes where its parent does
      const starts = idList(node.attrs?.commentStarts)
      const ends = idList(node.attrs?.commentEnds)
      if (!starts.includes(parentId) && !ends.includes(parentId)) return
      found = true
      tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        commentStarts: starts.includes(parentId) ? [...starts, newId] : node.attrs.commentStarts,
        commentEnds: ends.includes(parentId) ? [...ends, newId] : node.attrs.commentEnds,
      })
      return
    }
    const existing = node.marks.find((m) => m.type === markType)
    if (!existing) return
    const ids = String(existing.attrs.ids ?? '')
      .split(' ')
      .filter(Boolean)
    if (!ids.includes(parentId)) return
    found = true
    const merged = [...new Set([...ids, newId])].sort()
    tr.addMark(pos, pos + node.nodeSize, markType.create({ ids: merged.join(' ') }))
  })
  if (found && tr.steps.length > 0) editor.view.dispatch(tr)
  return found
}

export interface CommentAnchor {
  id: string
  from: number
  to: number
}

/** first anchored range of every comment id, in document order (block-attr ranges count from the block start) */
export function commentAnchors(doc: PmNode): CommentAnchor[] {
  const markType = doc.type.schema.marks.comment
  const seen = new Map<string, CommentAnchor>()
  doc.descendants((node, pos) => {
    if (node.isText) {
      const mark = markType && node.marks.find((m) => m.type === markType)
      if (!mark) return
      for (const id of String(mark.attrs.ids ?? '').split(' ')) {
        if (!id) continue
        const hit = seen.get(id)
        if (!hit) seen.set(id, { id, from: pos, to: pos + node.nodeSize })
        else if (hit.to === pos) hit.to = pos + node.nodeSize
      }
      return
    }
    const starts = Array.isArray(node.attrs?.commentStarts)
      ? (node.attrs.commentStarts as string[])
      : []
    for (const id of starts) {
      if (!seen.has(id)) seen.set(id, { id, from: pos + 1, to: pos + 1 })
    }
  })
  return [...seen.values()].sort((a, b) => a.from - b.from)
}

/** comment ids whose mark covers `pos` (either side of a boundary) */
export function commentIdsAt(state: EditorState, pos: number): string[] {
  const markType = state.schema.marks.comment
  if (!markType || pos < 0 || pos > state.doc.content.size) return []
  const $pos = state.doc.resolve(pos)
  const ids = new Set<string>()
  for (const node of [$pos.nodeAfter, $pos.nodeBefore]) {
    const mark = node?.isText ? node.marks.find((m) => m.type === markType) : undefined
    if (!mark) continue
    for (const id of String(mark.attrs.ids ?? '').split(' ')) if (id) ids.add(id)
  }
  // a range that opens and closes on the caret's own paragraph covers the caret
  const ends = idList($pos.parent.attrs?.commentEnds)
  for (const id of idList($pos.parent.attrs?.commentStarts)) if (ends.includes(id)) ids.add(id)
  return [...ids]
}
