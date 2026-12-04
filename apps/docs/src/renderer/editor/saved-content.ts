import type { Node as PmNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { keepLayoutOnAnchorRebase } from './pagination-gaps'

/** Apply the reparsed file's changes without unmounting page gaps in unchanged content. */
export function rebaseSavedContent(state: EditorState, saved: PmNode): Transaction {
  const tr = state.tr
  const start = tr.doc.content.findDiffStart(saved.content)
  if (start == null) return tr
  const end = tr.doc.content.findDiffEnd(saved.content)!
  // An insertion/deletion of repeated text can make the matching ends overlap.
  const overlap = Math.max(0, start - Math.min(end.a, end.b))
  tr.replace(start, end.a + overlap, saved.slice(start, end.b + overlap))
  keepLayoutOnAnchorRebase(state, tr)
  return tr
}
