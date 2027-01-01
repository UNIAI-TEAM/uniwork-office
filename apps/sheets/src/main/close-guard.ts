/**
 * Close-guard decisions, kept free of Electron so they can be reasoned about (and
 * tested) on their own.
 *
 * 'proceed' lets the window go without writing anything; 'prompt' asks the user
 * Save / Don't Save / Cancel, also while the app quits or installs an update.
 */
export function closeGuardDecision(state: {
  /** Pending edits the renderer last reported */
  pendingEdits: number
  /** The renderer is already gone */
  destroyed: boolean
}): 'proceed' | 'prompt' {
  if (state.pendingEdits <= 0) return 'proceed'
  if (state.destroyed) return 'proceed'
  return 'prompt'
}

/** The buttons of the close prompt, in their order */
export const CLOSE_SAVE = 0
export const CLOSE_DISCARD = 1
export const CLOSE_CANCEL = 2

/**
 * The button the prompt falls back to. SIGTERM (a restart, an installer, killall)
 * reaches the app as an ordinary quit, and a prompt nobody answers can then resolve
 * to its default button: with Save there, that silently overwrote the user's
 * original file. So during a quit it is Cancel, which writes and drops nothing.
 */
export function closePromptDefault(quitting: boolean): number {
  return quitting ? CLOSE_CANCEL : CLOSE_SAVE
}

/**
 * Tracks an in-flight quit for the close prompt. Set by before-quit / SIGTERM /
 * SIGINT, reset when the quit is vetoed (a prevented window close that ends up not
 * proceeding): later closes are ordinary ones again.
 */
export class ShutdownLatch {
  private shuttingDown = false
  private marks = 0

  /** before-quit / SIGTERM / SIGINT seen */
  mark(): void {
    this.shuttingDown = true
    this.marks += 1
  }

  /** the quit was vetoed (window close prevented and not proceeding) */
  reset(): void {
    this.shuttingDown = false
  }

  /** moves with every quit: one that came and was vetoed while a prompt was open still shows */
  get count(): number {
    return this.marks
  }

  get active(): boolean {
    return this.shuttingDown
  }
}
