import { Session, beginHistoryBatch, endHistoryBatch, markMetaDirty } from './state'
import {
  PageMasterKind,
  SlideSize,
  ensurePageMaster,
  notesPageSize,
  pageMasterPath,
  parseMasterPart,
} from '@genoffice/pptx-engine'
import { RenderSlide, buildRenderSlide } from '@genoffice/pptx-render'
import { makeMediaResolver } from './render'
import { getFontMetrics } from './platform'
import { MasterEnterResult } from '../shared/ipc'
/** The slide, notes and handout master being edited. */

export const masterSize = (session: Session): SlideSize =>
  session.masterEdit?.page?.size ?? session.opened.deck.size

// ── Master edit view ───────────────────────────────────────────────
// Exception to the fidelity rule: only parts the user actively changed in master view are
// written back, using the same byte surgery as slides. Every commit writes the entry + fully
// reparses all slides — inheritance takes effect immediately, and each undo snapshot's
// (slides model, entries) pair stays self-consistent (rendering and file don't diverge after
// undo).
export const buildMasterRenderSlide = (session: Session): RenderSlide | null => {
  const me = session.masterEdit
  if (!me) return null
  return buildRenderSlide(me.slide, masterSize(session), {
    fitWidthPx: me.page?.fitWidthPx ?? session.fitWidthPx,
    media: makeMediaResolver(session.opened),
    metrics: getFontMetrics(),
    now: new Date(),
  })
}

export const enterPageMaster = (
  session: Session,
  kind: PageMasterKind,
  fitWidthPx: number,
): MasterEnterResult | null => {
  const { archive } = session.opened
  const entries = archive.entries as Map<string, Uint8Array>
  const have = pageMasterPath(archive, kind)
  const before = have ? null : new Map(entries)
  const partPath = have ?? ensurePageMaster(archive, kind)
  const slide = partPath ? parseMasterPart(archive, partPath) : null
  if (before) {
    entries.clear()
    for (const [path, bytes] of before) entries.set(path, bytes)
  }
  if (!partPath || !slide) return null
  session.masterEdit = {
    partPath,
    slide,
    page: {
      kind,
      size: notesPageSize(archive),
      fitWidthPx,
      ...(before ? { pending: true } : {}),
    },
  }
  const rendered = buildMasterRenderSlide(session)
  return rendered
    ? { view: kind, items: [{ partPath, kind: 'master', name: '', slide: rendered }] }
    : null
}

export const masterEditDone = (session: Session): RenderSlide | null => {
  markMetaDirty(session)
  return buildMasterRenderSlide(session)
}

/** The first edit of a page master shown from PowerPoint's default writes the part, as one step */
export const inMasterStep = <T>(session: Session, run: () => T | null): T | null => {
  const page = session.masterEdit?.page
  if (!page?.pending) return run()
  const entries = session.opened.archive.entries as Map<string, Uint8Array>
  const before = new Map(entries)
  beginHistoryBatch(session)
  ensurePageMaster(session.opened.archive, page.kind)
  const r = run()
  if (r) {
    page.pending = false
  } else {
    entries.clear()
    for (const [path, bytes] of before) entries.set(path, bytes)
  }
  endHistoryBatch(session)
  return r
}
