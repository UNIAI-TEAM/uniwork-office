/** Session handlers: Master edit view: only parts the user actively changed are written back. */
import {
  buildMasterRenderSlide,
  enterPageMaster,
  inMasterStep,
  masterEditDone,
  masterSize,
} from '../masters'
import { MasterViewKind } from '../../shared/ipc'
import {
  EMU_PER_PT,
  listMasterParts,
  parseMasterPart,
  type Paragraph,
  type Slide,
} from '@genoffice/pptx-engine'
import { runTxn, type Op } from '@genoffice/pptx-ops'
import { EMU_PER_PX_96, buildRenderSlide } from '@genoffice/pptx-render'
import type {
  MasterAddElementOp,
  MasterDeleteElementOp,
  MasterEditFillOp,
  MasterEditStrokeOp,
  MasterEditTextOp,
  MasterEditTransformOp,
  MasterEnterResult,
} from '../../shared/ipc'
import { gradientFillTo, gradientPathKind, gradientStops } from '../fill'
import type { HandlerContext } from '../host-io'
import { getFontMetrics } from '../platform'
import { buildAllRenderSlides, makeMediaResolver } from '../render'
import { cancelTransformPreview, sessions, withTransformHistory, type Session } from '../state'
import { journaledTxn, sessionTxn } from '../txn'

// Exception to the fidelity rule: only parts the user actively changed in master view are
// written back, using the same byte surgery as slides. Every commit writes the entry + fully
// reparses all slides — inheritance takes effect immediately, and each undo snapshot's
// (slides model, entries) pair stays self-consistent (rendering and file don't diverge after
// undo).
// Master edits run as part-addressed op transactions seeded with the live
// master slide: ops mutate me.slide itself (parse-time ids stay stable for
// the renderer's selection/editing state — a fresh parse would re-mint them)
// and the executor's flush serializes that same object to the entry.
const masterTxn = (session: Session, me: { partPath: string; slide: Slide }, op: Op) =>
  inMasterStep(session, () =>
    sessionTxn(session, { ops: [op], parts: new Map([[me.partPath, me.slide]]) }),
  )

export const masterHandlers = {
  'slides:master-enter': (
    ctx: HandlerContext,
    fitWidthPx: number,
    view: MasterViewKind = 'slide',
  ): MasterEnterResult | null => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    // coming from another master view, that one's edit target is dropped first
    session.masterEdit = null
    if (view !== 'slide') return enterPageMaster(session, view, fitWidthPx)
    session.fitWidthPx = fitWidthPx
    const items: MasterEnterResult['items'] = []
    for (const p of listMasterParts(session.opened.archive)) {
      const slide = parseMasterPart(session.opened.archive, p.partPath)
      if (!slide) continue
      const rendered = buildRenderSlide(slide, session.opened.deck.size, {
        fitWidthPx,
        media: makeMediaResolver(session.opened),
        metrics: getFontMetrics(),
        now: new Date(),
      })
      items.push({ partPath: p.partPath, kind: p.kind, name: p.name, slide: rendered })
      if (!session.masterEdit) session.masterEdit = { partPath: p.partPath, slide }
    }
    return items.length ? { view: 'slide', items } : null
  },

  'slides:master-open': (ctx: HandlerContext, partPath: string) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    // a page master not written yet has no part to read: the one being shown stays
    const now = session.masterEdit
    if (now?.page && now.partPath === partPath) return buildMasterRenderSlide(session)
    const slide = parseMasterPart(session.opened.archive, partPath)
    if (!slide) return null
    session.masterEdit = { partPath, slide }
    return buildMasterRenderSlide(session)
  },

  'slides:master-close': (ctx: HandlerContext) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    session.masterEdit = null
    // Edits were materialized one by one; here we only fetch the full render tree
    return buildAllRenderSlides(session.opened, session.fitWidthPx)
  },

  'slides:master-edit-text': (ctx: HandlerContext, op: MasterEditTextOp) => {
    const session = sessions.get(ctx.clientId)
    const me = session?.masterEdit
    if (!session || !me) return null
    const r = masterTxn(session, me, {
      op: 'setText',
      target: { part: me.partPath, el: op.sourceId },
      paragraphs: op.paragraphs,
    })
    if (!r) return null
    return masterEditDone(session)
  },

  'slides:master-edit-transform': (ctx: HandlerContext, op: MasterEditTransformOp) => {
    const session = sessions.get(ctx.clientId)
    const me = session?.masterEdit
    if (!session || !me) return null
    const el = me.slide.elements.find((x) => x.id === op.sourceId)
    if (!el) return null
    const baseWidthPx = masterSize(session).cx / EMU_PER_PX_96
    const scale = op.fitWidthPx / baseWidthPx
    const toEmu = (px: number) => Math.round((px / scale) * EMU_PER_PX_96)
    const box = { x: toEmu(op.xPx), y: toEmu(op.yPx), cx: toEmu(op.wPx), cy: toEmu(op.hPx) }
    const payload: Op = {
      op: 'setTransform',
      target: { part: me.partPath, el: op.sourceId },
      box,
      rotDeg: op.rotationDeg,
    }
    const parts = new Map([[me.partPath, me.slide]])
    if (runTxn(session.opened, { ops: [payload], parts, dryRun: true }).failures?.length)
      return null
    const result = withTransformHistory(
      session,
      ctx.clientId,
      `master:${me.partPath}:${op.sourceId}`,
      op.preview,
      () => {
        if (!op.preview)
          return (
            inMasterStep(session, () =>
              journaledTxn(session, 'edit', { ops: [payload], parts }),
            ) ?? {
              applied: false,
            }
          )
        // Master previews stay in the live part; only the final transaction persists it.
        el.transform = { ...el.transform, offset: box, rot: Math.round(op.rotationDeg * 60000) }
        return { applied: true }
      },
    )
    if (!result.applied) return null
    if (op.preview) return buildMasterRenderSlide(session)
    return masterEditDone(session)
  },

  'slides:master-cancel-transform-preview': (ctx: HandlerContext) => {
    const session = sessions.get(ctx.clientId)
    const part = session?.masterEdit?.partPath
    if (!session || !part || !cancelTransformPreview(session, ctx.clientId, `master:${part}:`))
      return null
    return buildMasterRenderSlide(session)
  },

  'slides:master-edit-fill': (ctx: HandlerContext, op: MasterEditFillOp) => {
    const session = sessions.get(ctx.clientId)
    const me = session?.masterEdit
    if (!session || !me) return null
    const fill =
      typeof op.fill === 'string'
        ? op.fill
        : {
            stops: gradientStops(op.fill.gradient),
            ...((pk) =>
              pk
                ? {
                    path: pk,
                    ...((ft) => (ft ? { fillTo: ft } : {}))(gradientFillTo(op.fill.gradient)),
                  }
                : { angle: Math.round((op.fill.gradient.angleDeg ?? 0) * 60000) })(
              gradientPathKind(op.fill.gradient),
            ),
          }
    const r = masterTxn(session, me, {
      op: 'setFill',
      target: { part: me.partPath, el: op.sourceId },
      fill,
    })
    if (!r) return null
    return masterEditDone(session)
  },

  'slides:master-edit-stroke': (ctx: HandlerContext, op: MasterEditStrokeOp) => {
    const session = sessions.get(ctx.clientId)
    const me = session?.masterEdit
    if (!session || !me) return null
    const r = masterTxn(session, me, {
      op: 'setStroke',
      target: { part: me.partPath, el: op.sourceId },
      stroke: op.stroke
        ? { color: op.stroke.color, widthEmu: Math.round(op.stroke.widthPt * EMU_PER_PT) }
        : null,
    })
    if (!r) return null
    return masterEditDone(session)
  },

  'slides:master-delete-element': (ctx: HandlerContext, op: MasterDeleteElementOp) => {
    const session = sessions.get(ctx.clientId)
    const me = session?.masterEdit
    if (!session || !me) return null
    const r = masterTxn(session, me, {
      op: 'deleteElement',
      target: { part: me.partPath, el: op.sourceId },
    })
    if (!r) return null
    return masterEditDone(session)
  },

  // Insert a text box / preset shape / line onto the current master or layout
  // part. Pixel geometry converts like slides:add-element; the op is the same
  // part-addressed addElement the slide path runs, so undo/journal/save all
  // behave like the other master edits.
  'slides:master-add-element': (ctx: HandlerContext, op: MasterAddElementOp) => {
    const session = sessions.get(ctx.clientId)
    const me = session?.masterEdit
    if (!session || !me) return null
    const baseWidthPx = masterSize(session).cx / EMU_PER_PX_96
    const scale = op.fitWidthPx / baseWidthPx
    const toEmu = (px: number) => Math.round((px / scale) * EMU_PER_PX_96)
    const r = masterTxn(session, me, {
      op: 'addElement',
      target: { part: me.partPath },
      kind: op.kind,
      offset: { x: toEmu(op.xPx), y: toEmu(op.yPx), cx: toEmu(op.wPx), cy: toEmu(op.hPx) },
      ...(op.paragraphs?.length ? { paragraphs: op.paragraphs as Paragraph[] } : {}),
      ...(op.fillColor ? { fill: op.fillColor } : {}),
      ...(op.stroke
        ? {
            stroke: {
              color: op.stroke.color,
              widthEmu: Math.round(op.stroke.widthPt * EMU_PER_PT),
            },
          }
        : {}),
      ...(op.bodyPr ? { bodyPr: op.bodyPr } : {}),
    })
    const sourceId = r?.records?.[0]?.created?.[0]
    if (!r || !sourceId) return null
    return { slide: masterEditDone(session), sourceId }
  },
}
