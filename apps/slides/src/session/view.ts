import { DeckGuide, ViewSettings, guideColour, guideColourXml } from '@genoffice/pptx-engine'
import { ViewGuide } from '../shared/ipc'
import { Session, markMetaDirty } from './state'
import { journaledTxn } from './txn'
/** Grid, guides and the view choices a history jump keeps. */

export const toViewGuide = (g: DeckGuide, size: { cx: number; cy: number }): ViewGuide => {
  const colour = guideColour(g.inner)
  return {
    axis: g.orient === 'vert' ? 'v' : 'h',
    pos: g.pos / (g.orient === 'vert' ? size.cx : size.cy),
    ...(g.inner ? { inner: g.inner } : {}),
    ...(colour ? { color: `#${colour}` } : {}),
    ...(g.userDrawn === false ? { userDrawn: false } : {}),
  }
}

/** a colour picked for the guide replaces the one its XML names */
export const toDeckGuide = (g: ViewGuide, size: { cx: number; cy: number }): DeckGuide => {
  const picked =
    g.color &&
    /^#[0-9a-f]{6}$/i.test(g.color) &&
    g.color.slice(1).toUpperCase() !== guideColour(g.inner)
      ? guideColourXml(g.color)
      : g.inner
  return {
    orient: g.axis === 'v' ? 'vert' : 'horz',
    pos: Math.min(1, Math.max(0, g.pos)) * (g.axis === 'v' ? size.cx : size.cy),
    ...(picked ? { inner: picked } : {}),
    ...(g.userDrawn === false ? { userDrawn: false } : {}),
  }
}

export type ViewSettingsPatch = Partial<Pick<ViewSettings, 'snapToGrid' | 'gridSpacing'>> & {
  guides?: DeckGuide[]
}

export function applyViewSettings(session: Session, patch: ViewSettingsPatch): boolean {
  // views stay available read-only; only the file keeps its old choice
  if (Object.keys(patch).length === 0 || session.readOnly) return false
  const r = journaledTxn(session, 'edit', { ops: [{ op: 'setViewSettings', ...patch }] })
  if (r.applied) markMetaDirty(session)
  return !!r.applied
}

// Grid and guides follow the user, not the history: a snapshot from before a
// guide was added must not take the guide away
export const keepView = (session: Session): void => {
  if (session.view) applyViewSettings(session, session.view)
}
