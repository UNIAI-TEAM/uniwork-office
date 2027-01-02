import type { ActionCtx } from './action-context'

let commitOpenText: (() => void) | null = null

/** The open text editor's commit, for a save while a toolbar field has the focus; null when it closes. */
export function setOpenTextCommit(commit: (() => void) | null): void {
  commitOpenText = commit
}

/**
 * If a text box/table is still being edited on ⌘S/close-save, blur first so the
 * overlay commits (blur→commitEdit), and save only after the commit lands —
 * otherwise we save pre-edit content and get a dirty-close prompt again.
 */
export async function flushActiveEdit(ctx: ActionCtx): Promise<void> {
  const active = document.activeElement as HTMLElement | null
  if (active?.isContentEditable) active.blur()
  else if (commitOpenText) commitOpenText()
  else return
  for (let i = 0; i < 40 && ctx.editingActiveRef.current; i++) {
    await new Promise((r) => setTimeout(r, 50))
  }
}
