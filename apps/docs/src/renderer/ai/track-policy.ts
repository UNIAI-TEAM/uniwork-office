import type { AiTrack } from './protocol'
import type { AiDocProtection } from './docs-skill'

/** whether the AI's edits are recorded as tracked revisions: the panel toggle, or tracked-changes protection (Word forces tracking on; the AI then keeps its author and the highlights stay pending) */
/** persisted UI preference of both AI panels: highlight AI edits and ask for confirmation */
export const TRACK_CHANGES_KEY = 'ai-docs-track-changes'

export function aiTracksChanges(toggle: boolean, protection: AiDocProtection): boolean {
  return toggle || protection === 'trackedChanges'
}

/** the track option the AI tools receive (undefined = untracked edit) */
export function aiTrackFor(
  toggle: boolean,
  protection: AiDocProtection,
  author: string,
): AiTrack | undefined {
  return aiTracksChanges(toggle, protection) ? { author } : undefined
}

/** protection for comments, forms or reading only: no change may be made, nor one that waits accepted */
export function aiTrackSwitchable(protection: AiDocProtection | undefined): boolean {
  return protection === undefined || protection === 'none'
}
