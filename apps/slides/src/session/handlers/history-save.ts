/** Session handlers: History batches, AI rollback points, undo/redo, dirty state, save and save-as. */
import { keepView } from '../view'
import { commitSaved } from '@genoffice/pptx-engine'
import type { HandlerContext, SaveGate } from '../host-io'
import { baseName } from '../../shared/base-name'
import { buildAllRenderSlides } from '../render'
import {
  beginHistoryBatch,
  endHistoryBatch,
  registerAiSnapshot,
  restoreAiSnapshot,
  scheduleDeckBroadcast,
  scheduleHistoryNotify,
  sessionDirty,
  sessions,
  settleStaleHistoryBatch,
  stepHistory,
  type Session,
} from '../state'

async function saveAs(ctx: HandlerContext, defaultName: string) {
  const session = sessions.get(ctx.clientId)
  if (!session) return { ok: false, error: 'no file open' }
  // G5-03a: a locked working copy leaves as nothing, not even a Save As copy
  if (session.path && ctx.host.isLocked?.(session.path)) return { ok: false }
  let target: string | null
  try {
    target = await ctx.host.saveTarget.saveAs(session.path, defaultName)
  } catch (err) {
    // the host refused the chooser's answer (a legacy extension): nothing is written
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
  if (!target || sessions.get(ctx.clientId) !== session) return { ok: false }
  // A view-only UniWork path is refused (cancel shape); picking the deck's own
  // file is an explicit Save of it and reports a user save, any other target is
  // a plain local copy
  const gate = ctx.host.saveGate?.({
    kind: 'save-as',
    origin: 'user',
    currentPath: session.path || null,
    targetPath: target,
  }) ?? { write: true, fireHook: false }
  if (!gate.write) return { ok: false }
  return persistDeck(ctx, session, target, true, gate)
}

/** Both save commands publish the host result before clearing the matching edit snapshot. */
async function persistDeck(
  ctx: HandlerContext,
  session: Session,
  target: string,
  saveAs: boolean,
  gate: SaveGate,
) {
  const previousPath = session.path
  const first = !saveAs && !previousPath
  const metaRev = session.metaRev
  // The web writer exchanges a provisional untitled target for the server file id.
  if (first) session.path = target
  try {
    await ctx.host.writeDeck(session.opened, target, first)
  } catch (err) {
    if (first && session.path === target) session.path = ''
    return { ok: false, error: String(err) }
  }
  const current = () => sessions.get(ctx.clientId) === session
  if (!current()) return { ok: false }
  try {
    if (saveAs) session.path = target
    if (first) {
      await ctx.host.saved({ kind: 'untitled', session, path: session.path })
      if (!current()) return { ok: false }
    }
    await ctx.host.saved({
      kind: saveAs ? 'saveAs' : 'save',
      session,
      path: session.path,
      ...(saveAs && previousPath ? { previousPath } : {}),
    })
    if (!current()) return { ok: false }
    commitSaved(session.opened)
    if (session.metaRev === metaRev) session.metaDirty = false
    if (gate.fireHook) ctx.host.userSaved?.(session.path)
    if (gate.captured) ctx.host.captured?.(session.path)
    return {
      ok: true,
      path: session.path,
      slides: buildAllRenderSlides(session.opened, session.fitWidthPx),
    }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
}

/**
 * One Undo or Redo. A batch still open is closed first, so the step takes what it holds; one whose
 * owner is still at work is opened again, or what it goes on to do would be a step per edit. A
 * Redo of the run's own step opens it again where it first began, so that the run ends as one.
 */
function stepAfterRun(
  session: Session,
  from: Session['undoStack'],
  to: Session['undoStack'],
): boolean {
  // nothing to step to: an open batch is left as it is
  if (from.length === 0) return false
  const held = session.historyBatch?.held ? session.historyBatch : undefined
  const depth = held?.depth ?? 0
  const closed = settleStaleHistoryBatch(session)
  if (held && closed !== undefined) held.own.add(closed)
  const moved = stepHistory(session, from, to)
  if (!held) return moved
  beginHistoryBatch(session, true)
  const batch = session.historyBatch!
  batch.depth = depth
  batch.own = held.own
  const redone = to === session.undoStack ? to.at(-1) : undefined
  if (redone?.step !== undefined && held.own.has(redone.step)) {
    batch.before = redone
    batch.top = to.at(-2)
  }
  return moved
}

export const historySaveHandlers = {
  'slides:history-batch-begin': (ctx: HandlerContext, held?: boolean) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return false
    beginHistoryBatch(session, held === true)
    return true
  },

  'slides:history-batch-end': (ctx: HandlerContext) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const before = endHistoryBatch(session)
    return before ? registerAiSnapshot(session, before) : null
  },

  'slides:ai-snapshot-restore': (ctx: HandlerContext, id: number) => {
    const session = sessions.get(ctx.clientId)
    if (!session || session.masterEdit || session.historyBatch) return null
    if (!restoreAiSnapshot(session, id)) return null
    keepView(session)
    scheduleDeckBroadcast(session)
    return buildAllRenderSlides(session.opened, session.fitWidthPx)
  },

  'slides:undo': (ctx: HandlerContext) => {
    const session = sessions.get(ctx.clientId)
    // Undo disabled in master view: the masterEdit.slide model cannot roll back with snapshots (v1 trade-off; undoable after exiting)
    if (!session || session.masterEdit) return null
    if (!stepAfterRun(session, session.undoStack, session.redoStack)) return null
    keepView(session)
    scheduleHistoryNotify(session)
    scheduleDeckBroadcast(session)
    return buildAllRenderSlides(session.opened, session.fitWidthPx)
  },

  'slides:redo': (ctx: HandlerContext) => {
    const session = sessions.get(ctx.clientId)
    if (!session || session.masterEdit) return null
    if (!stepAfterRun(session, session.redoStack, session.undoStack)) return null
    keepView(session)
    scheduleHistoryNotify(session)
    scheduleDeckBroadcast(session)
    return buildAllRenderSlides(session.opened, session.fitWidthPx)
  },

  'slides:is-dirty': (ctx: HandlerContext) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return false
    return sessionDirty(session)
  },

  'slides:save': async (ctx: HandlerContext, rawOrigin?: unknown) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return { ok: false, error: 'no file open' }
    const pathBefore = session.path || null
    // a converted legacy deck is a temp copy: an explicit Save asks where to write it. AutoSave
    // and the shell's own flush for the UniWork first save ('in-place') write the copy itself.
    if (
      rawOrigin !== 'auto' &&
      rawOrigin !== 'in-place' &&
      pathBefore &&
      ctx.host.saveTarget.convertedSaveAs?.(pathBefore)
    ) {
      const result = await saveAs(ctx, baseName(pathBefore))
      // a cancelled chooser (or a refused target) wrote nothing and is not a failure to report
      return result.ok || 'error' in result ? result : { ...result, canceled: true }
    }
    const gate =
      pathBefore && ctx.host.saveGate
        ? ctx.host.saveGate({
            kind: 'save',
            origin: rawOrigin === 'auto' ? 'auto' : 'user',
            currentPath: pathBefore,
            targetPath: pathBefore,
          })
        : { write: true, fireHook: false }
    // view-only UniWork document, or an AutoSave pass on one: no write, cancel shape
    if (!gate.write) return { ok: false }
    // Untitled (new blank file): the first save goes to the host's untitled target
    // without a dialog (the desktop lands it in the drafts folder; Save As keeps its dialog)
    return persistDeck(ctx, session, pathBefore ?? ctx.host.saveTarget.untitled(), false, gate)
  },

  'slides:save-as': saveAs,

  'slides:recent': (ctx: HandlerContext) => ctx.host.recent(),
}
