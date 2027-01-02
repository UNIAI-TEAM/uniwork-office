/**
 * UniWork document seam. The shell decides which open paths are working
 * copies of a UniWork document (bound) and which of those the signed-in user
 * may only view; this module only asks. With no policy installed (standalone
 * app, or the shell before sign-in wiring) every path is a plain local file
 * and nothing here changes behaviour.
 */
import { createEditorPolicy } from '@genoffice/electron-utils/editor-policy'

export { NEUTRAL_COMMENT_AUTHOR, uniworkSamePath } from '@genoffice/electron-utils/editor-policy'

export interface UniworkDocumentPolicy {
  isBound(path: string): boolean
  docOrg?(path: string): { orgId: string | null; orgName?: string } | null
  isReadOnly(path: string): boolean
  /**
   * G5-03a: the server revoked or deleted this open working copy, so it may not
   * be saved, exported or printed. Optional: no shell, or an older shell, never
   * locks.
   */
  isLocked?(path: string): boolean
  /**
   * G5-04g: true when the path's folder declares a store this build does not
   * read (a working copy the shell must not open). Optional: the shell installs
   * it for the three editor modules that own a working copy.
   */
  refuseOpen?(path: string): boolean
  /**
   * G8-02: author name for a new comment on `path` — the shell's single source
   * (the signed-in account's display name for a bound document, else the
   * neutral constant). Absent = neutral constant; never the OS account name.
   */
  commentAuthor?(path: string): string
  /**
   * G5-11: consumes a one-shot capture request for `path` so a main-triggered
   * save writes the working copy to disk without firing the user-save hook.
   */
  consumeCapture?(path: string): boolean
  captureReadOnly?(path: string): boolean
  captureSaved?(path: string, behind: boolean): void
  /**
   * EL-1(b) fix6 (VEL-1): an explicit Save on a read-only bound document asks
   * the shell to explain the lock / view-only state instead of writing.
   */
  readOnlySave?(path: string): void
}

const editorPolicy = createEditorPolicy<UniworkDocumentPolicy>()
export const {
  setUniworkDocumentPolicy,
  setUniworkUserSaveHook,
  uniworkReadOnlySave,
  uniworkIsBound,
  uniworkDocOrg,
  uniworkIsReadOnly,
  uniworkIsLocked,
  uniworkCommentAuthor,
  uniworkRefusesOpen,
  notifyUniworkUserSave,
} = editorPolicy
const { consumeCaptureFor } = editorPolicy
export const { uniworkCaptureReadOnly, notifyUniworkCaptured } = editorPolicy

/**
 * Where a write came from. `user`: an explicit Save (button, menu, shortcut,
 * close-guard Save) onto the document's own path. `auto`: the module's file
 * autosave or another silent in-place save. `save-as` / `save-new` / `mcp`:
 * writes that land on a path chosen by a dialog, the default folder or an
 * MCP caller. `capture`: sign-out working-copy flush to disk without firing
 * the user-save hook.
 */
export type UniworkSaveOrigin = 'user' | 'auto' | 'save-as' | 'save-new' | 'mcp' | 'capture'

export interface UniworkSaveDecision {
  /** false: refuse the save, no bytes written */
  write: boolean
  /** true: call notifyUniworkUserSave(targetPath) once the write succeeded */
  fireHook: boolean
  /** the save the shell asked for: call notifyUniworkCaptured(targetPath) once it is written */
  captured?: true
  reason?: 'uniwork-read-only' | 'uniwork-bound'
}

/**
 * Seam rules for one save, decided before anything touches the disk:
 * a view-only UniWork path is never written; a bound path is never written by
 * autosave; only an explicit Save onto the same path reports a user save.
 * With no policy installed every save writes and the hook (null) is inert.
 */
export function uniworkSaveDecision(
  origin: UniworkSaveOrigin,
  targetPath: string | null | undefined,
): UniworkSaveDecision {
  const effectiveOrigin: UniworkSaveOrigin =
    origin === 'user' && consumeCaptureFor(targetPath) ? 'capture' : origin
  const captured = effectiveOrigin === 'capture'
  if (captured ? uniworkCaptureReadOnly(targetPath) : uniworkIsReadOnly(targetPath)) {
    return { write: false, fireHook: false, reason: 'uniwork-read-only' }
  }
  if (effectiveOrigin === 'auto' && uniworkIsBound(targetPath)) {
    return { write: false, fireHook: false, reason: 'uniwork-bound' }
  }
  return {
    write: true,
    fireHook: effectiveOrigin === 'user',
    ...(captured ? { captured } : {}),
  }
}

/** What the renderer needs to know about its document (disable autosave / editing). */
export function uniworkDocState(path: string | null | undefined): {
  bound: boolean
  readOnly: boolean
  orgId?: string | null
  orgName?: string
} {
  return {
    bound: uniworkIsBound(path),
    readOnly: uniworkCaptureReadOnly(path),
    ...uniworkDocOrg(path),
  }
}
