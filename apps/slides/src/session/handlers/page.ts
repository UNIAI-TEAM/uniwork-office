/** Session handlers: Masters, notes and handout pages, view settings, header and footer. */
import { Session, markMetaDirty, sessions } from '../state'
import {
  DeckViewSettings,
  HandoutPageTexts,
  InheritedGuides,
  MasterSetPlaceholderOp,
  NotesFramesInfo,
  SetViewSettingsOp,
  ViewGuide,
} from '../../shared/ipc'
import {
  HandoutSetup,
  NotesPageText,
  PageHeaderFooter,
  defaultNotesPageFrames,
  firstSlideNumber,
  getSlideNotesEquations,
  guidePartKind,
  handoutPageTexts,
  notesPageFrames,
  notesPageSize,
  notesPageTexts,
  notesPathForSlide,
  parseMasterPart,
  parsePartGuides,
  readHandoutSetup,
  readPageHeaderFooter,
  readViewSettings,
} from '@genoffice/pptx-engine'
import { ViewSettingsPatch, applyViewSettings, toDeckGuide, toViewGuide } from '../view'
import { RenderSlide, formatDateField } from '@genoffice/pptx-render'
import { sessionTxn } from '../txn'
import { enterPageMaster, masterEditDone } from '../masters'
import type { HandlerContext } from '../host-io'

const partGuidesOf = (session: Session, partPath: string | undefined): ViewGuide[] => {
  const kind = partPath ? guidePartKind(partPath) : null
  if (!partPath || !kind) return []
  return parsePartGuides(session.opened.archive.readText(partPath), kind).map((g) =>
    toViewGuide(g, session.opened.deck.size),
  )
}

export const pageHandlers = {
  'slides:master-set-placeholder': (
    ctx: HandlerContext,
    op: MasterSetPlaceholderOp,
  ): RenderSlide | null => {
    const session = sessions.get(ctx.clientId)
    const me = session?.masterEdit
    if (!session || !me?.page) return null
    const r = sessionTxn(session, {
      ops: [
        {
          op: 'setMasterPlaceholder',
          master: me.page.kind,
          placeholder: op.placeholder,
          visible: op.visible,
        },
      ],
    })
    if (!r) return null
    // the op wrote the part itself: the model is read again from it
    const slide = parseMasterPart(session.opened.archive, me.partPath)
    if (!slide) return null
    me.slide = slide
    me.page.pending = false
    return masterEditDone(session)
  },

  'slides:notes-page-texts': (ctx: HandlerContext, slideIndexes: number[]): NotesPageText[][] => {
    const session = sessions.get(ctx.clientId)
    if (!session) return []
    const { archive, deck } = session.opened
    const first = firstSlideNumber(archive)
    const now = new Date()
    const dateText = (type: string, lang: string | undefined) => formatDateField(type, now, lang)
    return slideIndexes.map((i) => {
      const slide = deck.slides[i]
      return slide
        ? notesPageTexts(archive, notesPathForSlide(archive, slide.path), first + i, dateText)
        : []
    })
  },

  'slides:handout-page-texts': (ctx: HandlerContext, pages: number): HandoutPageTexts | null => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const { archive } = session.opened
    const now = new Date()
    const dateText = (type: string, lang: string | undefined) => formatDateField(type, now, lang)
    return {
      page: notesPageSize(archive),
      pages: Array.from({ length: Math.max(0, Math.min(pages, 5000)) }, (_, i) =>
        handoutPageTexts(archive, i + 1, dateText),
      ),
    }
  },

  'slides:handout-setup': (ctx: HandlerContext): HandoutSetup | null => {
    const session = sessions.get(ctx.clientId)
    return session ? readHandoutSetup(session.opened) : null
  },

  'slides:master-set-handout-setup': (
    ctx: HandlerContext,
    op: Pick<HandoutSetup, 'orientation'>,
  ): RenderSlide | null => {
    const session = sessions.get(ctx.clientId)
    const page = session?.masterEdit?.page
    if (!session || !page) return null
    const r = sessionTxn(session, {
      ops: [{ op: 'setHandoutSetup', orientation: op.orientation }],
    })
    if (!r) return null
    markMetaDirty(session)
    // the page may have turned: the master is read again on the page as it now is
    return enterPageMaster(session, page.kind, page.fitWidthPx)?.items[0]?.slide ?? null
  },

  'slides:notes-page-frames': (ctx: HandlerContext): NotesFramesInfo | null => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const own = notesPageFrames(session.opened.archive)
    return {
      frames: own ?? defaultNotesPageFrames(session.opened.archive),
      fromMaster: !!own,
    }
  },

  'slides:get-view-settings': (ctx: HandlerContext): DeckViewSettings | null => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const { cx, cy } = session.opened.deck.size
    const view = readViewSettings(session.opened)
    return {
      showGuides: view.showGuides,
      snapToGrid: view.snapToGrid,
      gridSpacing: view.gridSpacing / cx,
      gridSpacingEmu: view.gridSpacing,
      guides: view.guides?.map((g) => toViewGuide(g, { cx, cy })) ?? null,
    }
  },

  'slides:master-guides': (ctx: HandlerContext): ViewGuide[] => {
    const session = sessions.get(ctx.clientId)
    const me = session?.masterEdit
    return session && me && !me.page ? partGuidesOf(session, me.partPath) : []
  },

  'slides:master-set-guides': (ctx: HandlerContext, guides: ViewGuide[]): boolean => {
    const session = sessions.get(ctx.clientId)
    const me = session?.masterEdit
    if (!session || !me || me.page || session.readOnly || !Array.isArray(guides)) return false
    const r = sessionTxn(session, {
      ops: [
        {
          op: 'setPartGuides',
          part: me.partPath,
          guides: guides.map((g) => toDeckGuide(g, session.opened.deck.size)),
        },
      ],
      parts: new Map([[me.partPath, me.slide]]),
    })
    if (!r) return false
    markMetaDirty(session)
    return true
  },

  'slides:inherited-guides': (ctx: HandlerContext, of: number | string): InheritedGuides => {
    const session = sessions.get(ctx.clientId)
    if (!session) return { layout: [], master: [] }
    if (typeof of === 'string') {
      if (guidePartKind(of) !== 'layout') return { layout: [], master: [] }
      const open = session.masterEdit?.partPath === of ? session.masterEdit.slide : null
      const master = (open ?? parseMasterPart(session.opened.archive, of))?.masterPath
      return { layout: [], master: partGuidesOf(session, master) }
    }
    const slide = session.opened.deck.slides[of]
    return {
      layout: partGuidesOf(session, slide?.layoutPath),
      master: partGuidesOf(session, slide?.masterPath),
    }
  },

  'slides:set-view-settings': (ctx: HandlerContext, op: SetViewSettingsOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return false
    const { cx, cy } = session.opened.deck.size
    const patch: ViewSettingsPatch = {
      ...(typeof op.snapToGrid === 'boolean' ? { snapToGrid: op.snapToGrid } : {}),
      ...(typeof op.gridSpacingEmu === 'number' ? { gridSpacing: op.gridSpacingEmu } : {}),
      ...(Array.isArray(op.guides)
        ? {
            guides: op.guides.map((g) => toDeckGuide(g, { cx, cy })),
          }
        : {}),
    }
    session.view = { ...session.view, ...patch }
    return applyViewSettings(session, patch)
  },

  'slides:get-page-header-footer': (ctx: HandlerContext): PageHeaderFooter | null => {
    const session = sessions.get(ctx.clientId)
    return session ? readPageHeaderFooter(session.opened.archive) : null
  },

  'slides:apply-page-header-footer': (ctx: HandlerContext, settings: PageHeaderFooter): boolean => {
    const session = sessions.get(ctx.clientId)
    if (!session) return false
    const r = sessionTxn(session, { ops: [{ op: 'applyPageHeaderFooter', settings }] })
    if (!r) return false
    markMetaDirty(session)
    return true
  },

  'slides:get-notes-equations': (ctx: HandlerContext, slideIndex: number) => {
    const session = sessions.get(ctx.clientId)
    const slide = session?.opened.deck.slides[slideIndex]
    return session && slide ? getSlideNotesEquations(session.opened.archive, slide.path) : []
  },
}
