import { Session } from './state'
import { EditTextOp } from '../shared/ipc'
import { TxnRequest, TxnResult } from '@genoffice/pptx-ops'
import { RenderSlide } from '@genoffice/pptx-render'
import { applyAutofitResize, rebuildSlide, syncAutofitScale } from './render'
/** The text set an editor asks for, with the autofit write-back. */

/** The text set the editor asks for, with the autofit write-back a text edit brings. Null when nothing applied. */
export function setTextInSession(
  session: Session,
  op: EditTextOp,
  run: (req: TxnRequest) => TxnResult,
): { slide: RenderSlide | null } | null {
  const r = run({
    ops: [
      {
        op: 'setText',
        target: { slide: op.slideIndex, el: op.sourceId },
        paragraphs: op.paragraphs,
        ...(op.groupId ? { group: op.groupId } : {}),
      },
    ],
  })
  if (!r.applied) return null
  const levelDirty = (r.records?.[0]?.after as { levelDirty?: boolean } | undefined)?.levelDirty
  if (op.groupId || levelDirty) return { slide: rebuildSlide(session, op.slideIndex) }
  const rendered = applyAutofitResize(
    session,
    op.slideIndex,
    op.sourceId,
    rebuildSlide(session, op.slideIndex),
  )
  return { slide: syncAutofitScale(session, op.slideIndex, op.sourceId, rendered) }
}
