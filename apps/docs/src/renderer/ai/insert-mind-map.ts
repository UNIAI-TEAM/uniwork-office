/**
 * A mind map card's "insert": the drawn map as a picture at the caret, or right after the selection.
 * Nothing selected gives way to it: a jump from the card leaves the cited paragraph selected.
 */
import type { Editor } from '@tiptap/core'
import { Selection } from '@tiptap/pm/state'
import { svgToCanvas } from '@genoffice/ui'
import { insertPictureAtSelection } from '../editor/insert-picture'
import type { AiTrack } from './protocol'

/** as the chat's insert: no wider than this on the page */
const MAX_WIDTH_PX = 620

export async function insertMindMapPicture(
  editor: Editor,
  svg: string,
  size: { width: number; height: number },
  label: string,
  /** the panel records its edits as this author's revisions; asked once the picture is drawn */
  track: () => AiTrack | undefined,
  /** the page may still be written to */
  may: () => boolean,
): Promise<void> {
  const doc = editor.state.doc
  // taken now: what the person selects while the picture is drawn is left alone too
  const end = editor.state.selection.to
  const canvas = await svgToCanvas(svg, size.width * 2, size.height * 2)
  if (!canvas || editor.isDestroyed || !editor.isEditable || editor.state.doc !== doc || !may())
    return
  const $end = editor.state.doc.resolve(end)
  const caret = Selection.findFrom($end, -1, true) ?? Selection.findFrom($end, 1, true)
  if (!caret) return
  editor.view.dispatch(editor.state.tr.setSelection(caret))
  const dataUrl = canvas.toDataURL('image/png')
  const scale = Math.min(1, MAX_WIDTH_PX / size.width)
  const recorder = editor.storage.trackChanges
  const own = { enabled: recorder.enabled, author: recorder.author }
  const tracked = track()
  // one transaction: the recorder reads these while it runs
  if (tracked) Object.assign(recorder, { enabled: true, author: tracked.author })
  try {
    insertPictureAtSelection(editor, {
      dataUrl,
      base64: dataUrl.slice(dataUrl.indexOf(',') + 1),
      mime: 'image/png',
      widthPx: Math.max(1, Math.round(size.width * scale)),
      heightPx: Math.max(1, Math.round(size.height * scale)),
      label,
    })
  } finally {
    Object.assign(recorder, own)
  }
}
