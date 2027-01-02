/** Session handlers: Fonts, theme colours, properties and read-only. */
import { sessionPlatform } from '../platform'
import { attachedIds, markMetaDirty, pushHistory, sessions } from '../state'
import {
  listReplaceableFonts,
  patchSlideXml,
  readReadOnlyRecommended,
  readThemeScheme,
  reparseDeck,
  themePalette,
} from '@genoffice/pptx-engine'
import {
  DeckPropertyChanges,
  ReadOnlyState,
  ReplaceFontOp,
  SetThemeColorsOp,
} from '../../shared/ipc'
import { runTxn } from '@genoffice/pptx-ops'
import { journaledTxn, sessionTxn } from '../txn'
import { buildAllRenderSlides } from '../render'
import { applyViewSettings } from '../view'
import type { HandlerContext } from '../host-io'

export const designHandlers = {
  'slides:list-replaceable-fonts': (ctx: HandlerContext) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return []
    return listReplaceableFonts(session.opened, session.opened.deck.slides.map(patchSlideXml))
  },

  // Entry surgery like apply-theme: the deck reparses in memory so resolved fonts refresh
  'slides:replace-font': (ctx: HandlerContext, op: ReplaceFontOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const payload = { op: 'replaceFont', from: op.from, to: op.to }
    const plan = runTxn(session.opened, { ops: [payload], dryRun: true })
    if (plan.failures?.length) return { error: plan.failures[0]!.error }
    pushHistory(session)
    const r = journaledTxn(session, 'edit', { ops: [payload] })
    if (!r.applied) {
      session.undoStack.pop()
      return { error: r.failures?.[0]?.error ?? 'replaceFont failed' }
    }
    session.opened = reparseDeck(session.opened)
    markMetaDirty(session)
    session.fitWidthPx = op.fitWidthPx
    return buildAllRenderSlides(session.opened, op.fitWidthPx)
  },

  'slides:get-theme-colors': (ctx: HandlerContext) => {
    const session = sessions.get(ctx.clientId)
    return session ? readThemeScheme(session.opened) : null
  },

  'slides:get-theme-palette': (ctx: HandlerContext, slideIndex: number) => {
    const session = sessions.get(ctx.clientId)
    const slide = session?.opened.deck.slides[slideIndex]
    if (!session || !slide) return null
    try {
      return themePalette(session.opened.archive, slide)
    } catch {
      return null
    }
  },

  // A variant swaps the theme's colour scheme only; the deck reparses so resolved colours refresh
  'slides:set-theme-colors': (ctx: HandlerContext, op: SetThemeColorsOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const payload = { op: 'setThemeColors', name: op.name, colors: op.colors }
    const plan = runTxn(session.opened, { ops: [payload], dryRun: true })
    if (plan.failures?.length) return null
    pushHistory(session)
    const r = journaledTxn(session, 'edit', { ops: [payload] })
    if (!r.applied) {
      session.undoStack.pop()
      return null
    }
    session.opened = reparseDeck(session.opened)
    markMetaDirty(session)
    session.fitWidthPx = op.fitWidthPx
    return buildAllRenderSlides(session.opened, op.fitWidthPx)
  },

  'slides:set-properties': (ctx: HandlerContext, changes: DeckPropertyChanges) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return false
    const r = sessionTxn(session, { ops: [{ op: 'setProperties', ...changes }] })
    if (!r) return false
    markMetaDirty(session)
    return true
  },

  // File > Always Open Read-Only, and the read-only state the reader chose on opening
  'slides:get-read-only': (ctx: HandlerContext): ReadOnlyState => {
    const session = sessions.get(ctx.clientId)
    return {
      recommended: !!session && readReadOnlyRecommended(session.opened),
      readOnly: !!session?.readOnly,
      // a deck with no file of its own (new, or made from a template) has nothing to keep from changes
      asked: !!session?.readOnlyAsked || !session?.path,
    }
  },

  'slides:set-read-only-recommended': (ctx: HandlerContext, on: boolean) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return false
    const r = sessionTxn(session, { ops: [{ op: 'setReadOnlyRecommended', on: !!on }] })
    if (!r) return false
    // whoever sets the mark is editing the deck: it is not asked again in this session
    session.readOnlyAsked = true
    markMetaDirty(session)
    return true
  },

  'slides:set-read-only': (ctx: HandlerContext, on: boolean) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return
    session.readOnly = !!on
    session.readOnlyAsked = true
    // Grid and Guides chosen while read-only reach the file once it can be edited
    if (!on && session.view) applyViewSettings(session, session.view)
    sessionPlatform().events.readOnlyChanged?.(
      attachedIds(session).filter((id) => id !== ctx.clientId),
      !!on,
    )
  },
}
