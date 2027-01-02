/** Drop every aiChanged flag: the marker is a screen affordance, not content, so never an undo step. */
import type { Editor } from '@tiptap/core'

import { markDocSeen } from './tools'

export function clearAiMarks(editor: Editor): void {
  const view = editor.view
  let tr = view.state.tr
  let touched = false
  view.state.doc.descendants((node, pos) => {
    if (node.attrs.aiChanged) {
      tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, aiChanged: false })
      touched = true
    }
  })
  tr = tr.setMeta('addToHistory', false)
  if (touched) {
    view.dispatch(tr)
    // AI-pipeline housekeeping, not a user edit: keep the freshness baseline current
    markDocSeen(editor)
  }
}
