import type { ArrangeState } from '../../src/renderer/commands/arrange-menu'
import type { TransitionInfo } from '../../src/shared/ipc'

const transitionInfo: TransitionInfo = {
  kind: 'none',
  variant: null,
  durationMs: null,
  advanceOnClick: true,
  advanceMs: null,
}

const arrange: ArrangeState = {
  hasDoc: true,
  editing: false,
  hasSelection: false,
  canDistribute: false,
  picked: 0,
  canReorder: false,
  canReorderOverlap: false,
  alignTo: 'slide',
}

/** The Ribbon props that are state objects: App always has them, so a mounted Ribbon needs them */
export const RIBBON_STATE = { transitionInfo, arrange, selectionAnimText: 'none' as const }
