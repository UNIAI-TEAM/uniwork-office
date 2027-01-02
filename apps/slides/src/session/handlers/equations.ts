/** Session handlers: Equations and the text kept by an undo. */
import { Slide, TableElement, TextBody, TextElement, findGroupMember } from '@genoffice/pptx-engine'
import { matchesElementRef } from '@genoffice/pptx-engine/identity'
import {
  HistorySnapshot,
  Session,
  restoreSnapshot,
  scheduleHistoryNotify,
  sessions,
  takeSnapshot,
} from '../state'
import { EquationPlace, InsertEquationOp, UndoneTextOp } from '../../shared/ipc'
import { setTextInSession } from '../set-text'
import { equationLatex, runTxn } from '@genoffice/pptx-ops'
import { EMU_PER_PX_96 } from '@genoffice/pptx-render'
import { sessionTxn } from '../txn'
import { applyAutofitResize, rebuildSlide } from '../render'
import type { HandlerContext } from '../host-io'

function findEl(slide: Slide, sourceId: string): TextElement | undefined {
  const el = slide.elements.find((e) => matchesElementRef(e, sourceId))
  if (el && (el.type === 'text' || el.type === 'shape')) return el as TextElement
  return undefined
}

/**
 * Typed in a text and taken back there: each state becomes a redo step of the deck, the first
 * one redone first. Every state is set on the deck as it is now, which is what its paragraphs
 * are traced to. The deck and the undo stack stay as they are; false when nothing was kept.
 */
export function keepUndoneText(session: Session, op: UndoneTextOp): boolean {
  if (session.readOnly) return false
  const { states, ...target } = op
  const base = takeSnapshot(session)
  const journal = { log: session.opLog?.slice(), seq: session.opSeq }
  const redo: HistorySnapshot[] = []
  try {
    for (const paragraphs of states) {
      const set = setTextInSession(session, { ...target, paragraphs }, (req) =>
        runTxn(session.opened, req),
      )
      if (set) redo.unshift(takeSnapshot(session))
      restoreSnapshot(session, base)
    }
  } catch (err) {
    restoreSnapshot(session, base)
    throw err
  } finally {
    // the deck is where it was: nothing for the journal to tell
    session.opLog = journal.log
    session.opSeq = journal.seq
  }
  if (redo.length === 0) return false
  session.redoStack = redo
  scheduleHistoryNotify(session)
  return true
}

export const equationHandlers = {
  'slides:insert-equation': (ctx: HandlerContext, op: InsertEquationOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const scale = op.fitWidthPx / (session.opened.deck.size.cx / EMU_PER_PX_96)
    const toEmu = (px: number) => Math.round((px / scale) * EMU_PER_PX_96)
    const r = sessionTxn(session, {
      ops: [
        {
          op: 'insertEquation',
          target: { slide: op.slideIndex },
          latex: op.latex,
          box: { x: toEmu(op.xPx), y: toEmu(op.yPx), cx: toEmu(op.wPx), cy: toEmu(op.hPx) },
        },
      ],
    })
    if (!r) return null
    const sourceId = r.records![0]!.created![0]!
    // PowerPoint fits the box to the equation and leaves it centred where the box was asked for
    let rebuilt = applyAutofitResize(
      session,
      op.slideIndex,
      sourceId,
      rebuildSlide(session, op.slideIndex),
    )
    const el = findEl(session.opened.deck.slides[op.slideIndex]!, sourceId)
    if (el) {
      const o = el.transform.offset
      const x = Math.round(toEmu(op.xPx + op.wPx / 2) - o.cx / 2)
      const y = Math.round(toEmu(op.yPx + op.hPx / 2) - o.cy / 2)
      el.transform = { ...el.transform, offset: { ...o, x, y } }
      el.dirtyTransform = true
      rebuilt = rebuildSlide(session, op.slideIndex)
    }
    return rebuilt ? { slide: rebuilt, sourceId } : null
  },

  'slides:equation-latex': (
    ctx: HandlerContext,
    slideIndex: number,
    sourceId: string,
    para: number,
    run: number,
    where?: EquationPlace,
  ) => {
    const slide = sessions.get(ctx.clientId)?.opened.deck.slides[slideIndex]
    if (!slide) return null
    let text: TextBody | undefined
    if (where?.cell) {
      const table = slide.elements.find((el) => matchesElementRef(el, sourceId))
      if (table?.type === 'table')
        text = (table as TableElement).rows[where.cell.row]?.[where.cell.col]?.text
    } else if (where?.groupId) {
      const member = findGroupMember(slide, where.groupId, sourceId)?.chain.at(-1)
      text = (member as TextElement | undefined)?.text
    } else text = findEl(slide, sourceId)?.text
    const found = text?.paragraphs[para]?.runs[run]
    return found?.rawXml ? equationLatex(found) : null
  },

  'slides:keep-undone-text': (ctx: HandlerContext, op: UndoneTextOp) => {
    const session = sessions.get(ctx.clientId)
    return !!session && keepUndoneText(session, op)
  },
}
