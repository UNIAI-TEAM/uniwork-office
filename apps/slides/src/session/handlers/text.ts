/** Session handlers: Text edits, find/replace, text-body props, raw transactions and the edit-script surface. */
import { setTextInSession } from '../set-text'
import { sessionPlatform } from '../platform'
import { linkedDeckOf } from '../state'
import { buildAllRenderSlides } from '../render'
import { materializeSlide } from '@genoffice/pptx-engine'
import { mapScriptOps, runTxn } from '@genoffice/pptx-ops'
import type {
  ApplyEditScriptOp,
  ApplyTxnOp,
  ApplyTxnResult,
  EditTextOp,
  FindReplaceOp,
  SetElementFontOp,
  SetElementParagraphFormatOp,
} from '../../shared/ipc'
import { applySessionTxn } from '../apply-txn'
import type { HandlerContext } from '../host-io'
import { applyAutofitResize, buildSlideUpdate, rebuildSlide, syncAutofitScale } from '../render'
import { pushHistory, sessions, withModelHistory } from '../state'
import { journaledTxn, sessionTxn } from '../txn'

export const textHandlers = {
  // Read-only: RenderSlide for every page of the current session (E2E driver/debug use, no state change)
  'slides:get-render-slides': (ctx: HandlerContext) => {
    // the editor's window keeps reading its own deck; only its audience window follows the show
    const linked =
      sessionPlatform().presenterOf?.(ctx.clientId) != null ? linkedDeckOf(ctx.clientId) : undefined
    if (linked) return buildAllRenderSlides(linked.opened, linked.fitWidthPx)
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    return session.opened.deck.slides.map((_, i) => rebuildSlide(session, i))
  },

  // Shim over the canonical setText op (rich-text rebuild, link rels, resource cleanup,
  // level rematerialization live in the op); autofit is a render concern and stays here.
  'slides:edit-text': (ctx: HandlerContext, op: EditTextOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    pushHistory(session)
    const r = setTextInSession(session, op, (req) => journaledTxn(session, 'edit', req))
    if (!r) {
      session.undoStack.pop()
      return null
    }
    return r.slide
  },

  // Shim over the canonical setFont op: one per_op transaction covers the whole
  // selection (non-text elements fail their own op and are skipped, matching the
  // legacy "changed if any succeeded" semantics).
  'slides:set-element-font': (ctx: HandlerContext, op: SetElementFontOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const font = {
      fontFamily: op.fontFamily,
      fontSizePt: op.fontSizePt,
      fontSizeStep: op.fontSizeStep,
      strike: op.strike,
      bold: op.bold,
      italic: op.italic,
      underline: op.underline,
      color: op.color,
      colorScheme: op.colorScheme,
      cap: op.cap,
      letterSpacingPt: op.letterSpacingPt,
      kernPt: op.kernPt,
      underlineStyle: op.underlineStyle,
      underlineColor: op.underlineColor,
      strikeStyle: op.strikeStyle,
      baselinePct: op.baselinePct,
      eaFontFamily: op.eaFontFamily,
      lang: op.lang,
      noProof: op.noProof,
      outline: op.outline,
      shadow: op.shadow,
      glow: op.glow,
      reflection: op.reflection,
    }
    pushHistory(session)
    const r = journaledTxn(session, 'edit', {
      isolation: 'per_op',
      ops: [
        ...op.sourceIds.map((id) => ({
          op: 'setFont',
          target: { slide: op.slideIndex, el: id },
          font,
          ...(op.groupId ? { group: op.groupId } : {}),
          ...(op.cells ? { cells: op.cells } : {}),
          ...(op.smartArtNode ? { node: op.smartArtNode } : {}),
        })),
        ...(op.members ?? []).map((m) => ({
          op: 'setFont',
          target: { slide: op.slideIndex, el: m.sourceId },
          font,
          group: m.groupId,
        })),
      ],
    })
    if (!r.applied) {
      session.undoStack.pop() // All non-text elements (images etc.): nothing happened, pop the just-pushed history
      return null
    }
    let rendered = rebuildSlide(session, op.slideIndex)
    for (const id of op.sourceIds) {
      rendered = applyAutofitResize(session, op.slideIndex, id, rendered)
      rendered = syncAutofitScale(session, op.slideIndex, id, rendered)
    }
    return rendered
  },

  // Shim over the canonical setParagraphFormat op (same per_op selection semantics as setFont).
  'slides:set-element-paragraph-format': (ctx: HandlerContext, op: SetElementParagraphFormatOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const format = {
      bullet: op.bullet,
      bulletChar: op.bulletChar,
      bulletFont: op.bulletFont,
      numType: op.numType,
      startAt: op.startAt,
      bulletImage: op.bulletImage,
      bulletHangEmu: op.bulletHangEmu,
      bulletSizePct: op.bulletSizePct,
      bulletColor: op.bulletColor,
      lineSpacingPct: op.lineSpacingPct,
      lineSpacingPt: op.lineSpacingPt,
      marLEmu: op.marLEmu,
      indentEmu: op.indentEmu,
      spaceBeforePt: op.spaceBeforePt,
      spaceAfterPt: op.spaceAfterPt,
      align: op.align,
      rtl: op.rtl,
      indentDelta: op.indentDelta,
    }
    pushHistory(session)
    const r = journaledTxn(session, 'edit', {
      isolation: 'per_op',
      ops: [
        ...op.sourceIds.map((id) => ({
          op: 'setParagraphFormat',
          target: { slide: op.slideIndex, el: id },
          format,
          ...(op.groupId ? { group: op.groupId } : {}),
          ...(op.cells ? { cells: op.cells } : {}),
        })),
        ...(op.members ?? []).map((m) => ({
          op: 'setParagraphFormat',
          target: { slide: op.slideIndex, el: m.sourceId },
          format,
          group: m.groupId,
        })),
      ],
    })
    if (!r.applied) {
      session.undoStack.pop()
      return null
    }
    if (op.indentDelta) {
      // Level changes affect inherited defaults; bake into bytes then reparse
      materializeSlide(session.opened, op.slideIndex)
      return rebuildSlide(session, op.slideIndex)
    }
    let rendered = rebuildSlide(session, op.slideIndex)
    for (const id of op.sourceIds) {
      rendered = applyAutofitResize(session, op.slideIndex, id, rendered)
      rendered = syncAutofitScale(session, op.slideIndex, id, rendered)
    }
    return rendered
  },

  'slides:find-replace': (ctx: HandlerContext, op: FindReplaceOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const before = session.opened.deck.slides.map((s) => s.path)
    const r = sessionTxn(session, {
      ops: [
        {
          op: 'findReplace',
          find: op.find,
          replace: op.replace,
          matchCase: op.matchCase,
          firstOnly: op.firstOnly,
          slideIndex: op.slideIndex,
          elementId: op.elementId,
        },
      ],
    })
    if (!r) return { count: 0, update: null }
    const { count, changedSlides } = r.records![0]!.after as {
      count: number
      changedSlides: number[]
    }
    return { count, update: buildSlideUpdate(session, before, changedSlides) }
  },

  'slides:set-text-anchor': (
    ctx: HandlerContext,
    op: {
      slideIndex: number
      sourceId: string
      sourceIds?: string[]
      members?: Array<{ sourceId: string; groupId: string }>
      anchor: 'top' | 'middle' | 'bottom'
    },
  ) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const r = sessionTxn(session, {
      ops: [
        ...(op.sourceIds ?? [op.sourceId]).map((el) => ({
          op: 'setTextAnchor',
          target: { slide: op.slideIndex, el },
          anchor: op.anchor,
        })),
        ...(op.members ?? []).map((m) => ({
          op: 'setTextAnchor',
          target: { slide: op.slideIndex, el: m.sourceId },
          anchor: op.anchor,
          group: m.groupId,
        })),
      ],
    })
    return r ? rebuildSlide(session, op.slideIndex) : null
  },

  'slides:set-text-body-props': (
    ctx: HandlerContext,
    op: {
      slideIndex: number
      sourceId: string
      groupId?: string
      targets?: Array<{ sourceId: string; groupId?: string }>
      props: {
        vert?: 'horz' | 'eaVert' | 'vert' | 'vert270' | 'wordArtVert'
        autofit?: 'none' | 'shrink' | 'resize'
        insets?: Partial<{ l: number; t: number; r: number; b: number }>
        wrap?: boolean
        numCol?: number
        /** Gap between columns (EMU) */
        spcCol?: number
      }
    },
  ) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const targets = op.targets ?? [{ sourceId: op.sourceId, groupId: op.groupId }]
    const r = sessionTxn(session, {
      ops: targets.map((t) => ({
        op: 'setTextBodyProps',
        target: { slide: op.slideIndex, el: t.sourceId },
        props: op.props,
        ...(t.groupId ? { group: t.groupId } : {}),
      })),
    })
    if (!r) return null
    if (op.targets) {
      let rendered = rebuildSlide(session, op.slideIndex)
      for (const t of targets) {
        if (t.groupId) continue
        rendered = applyAutofitResize(session, op.slideIndex, t.sourceId, rendered)
        rendered = syncAutofitScale(session, op.slideIndex, t.sourceId, rendered)
      }
      return rendered
    }
    // the autofit pass below measures top-level elements only
    if (op.groupId) return rebuildSlide(session, op.slideIndex)
    // Autofit must take effect immediately on toggle, not only on the next text edit:
    // 'resize' fits the shape height to the content now, 'shrink' runs the ladder and
    // writes the used fontScale back into bodyPr (a bare <a:normAutofit/> opens at
    // 100% in PowerPoint). Insets/wrap/vert changes re-fit under the same rules.
    const rendered = applyAutofitResize(
      session,
      op.slideIndex,
      op.sourceId,
      rebuildSlide(session, op.slideIndex),
    )
    return syncAutofitScale(session, op.slideIndex, op.sourceId, rendered)
  },

  // The whole edit script as ONE transaction: the collected primitives arrive in a
  // single IPC, compile to ops (script-map), and apply atomically — the executor
  // owns validation, rollback and the journal. Autofit is a render concern and
  // stays here, mirroring the per-op shims the script used to fan out to.
  'slides:apply-edit-script': (ctx: HandlerContext, op: ApplyEditScriptOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const ops = mapScriptOps(session.opened, op)
    if (ops.length === 0) return null
    const plan = runTxn(session.opened, { ops, dryRun: true })
    if (plan.failures?.length) return { error: plan.failures[0]!.error }
    const r = withModelHistory(session, () =>
      journaledTxn(session, 'script', { ops, keepWithheld: true }),
    )
    if (!r.applied)
      return { error: r.failures?.[0]?.error ?? 'the transaction could not be applied' }
    let rendered = rebuildSlide(session, op.slideIndex)
    for (const rec of r.records ?? []) {
      const o = rec.op
      const id = o.target?.el
      if (!id || o.group || !rendered) continue
      if (o.op === 'setText') {
        // Level changes rematerialized inside the op; autofit would fight the reparse
        if ((rec.after as { levelDirty?: boolean } | undefined)?.levelDirty) continue
        rendered = applyAutofitResize(session, op.slideIndex, id, rendered)
        rendered = syncAutofitScale(session, op.slideIndex, id, rendered)
      } else if (o.op === 'setFont' || o.op === 'setParagraphFormat') {
        rendered = applyAutofitResize(session, op.slideIndex, id, rendered)
        rendered = syncAutofitScale(session, op.slideIndex, id, rendered)
      }
    }
    const notes = (r.records ?? []).flatMap((rec) => {
      const note = (rec.after as { note?: string } | undefined)?.note
      return note ? [note] : []
    })
    return rendered ? { slide: rendered, ...(notes.length ? { notes } : {}) } : null
  },

  // AI batch surface: raw ops arrive as one transaction — the shared core in
  // applySessionTxn (validation, atomicity/rollback/journal, autofit render pass)
  // is the same code the shell's MCP slides bridge drives.
  'slides:apply-txn': (ctx: HandlerContext, req: ApplyTxnOp): ApplyTxnResult | null => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    return applySessionTxn(session, req)
  },
}
