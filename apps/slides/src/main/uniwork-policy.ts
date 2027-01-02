/**
 * UniWork document seam. The shell decides which open paths are working
 * copies of a UniWork document (bound) and which of those the signed-in user
 * may only view; this module only asks. With no policy installed (standalone
 * app, or the shell before sign-in wiring) every path is a plain local file
 * and nothing here changes behaviour.
 */
import { createEditorPolicy, uniworkSamePath } from '@genoffice/electron-utils/editor-policy'

export { uniworkSamePath }
export { NEUTRAL_COMMENT_AUTHOR } from '@genoffice/electron-utils/editor-policy'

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
 * Who started a save. `'auto'` is the AutoSave timer / blur tick and the silent
 * close-guard save of an AutoSave-on deck; `'capture'` is a sign-out working-copy
 * flush; everything else (button, menu, shortcut, close-guard "Save") is `'user'`.
 * A missing value reads as `'user'`, which keeps every existing caller on today's path.
 */
export type UniworkSaveOrigin = 'user' | 'auto' | 'capture'

export function parseUniworkSaveOrigin(value: unknown): UniworkSaveOrigin {
  if (value === 'auto') return 'auto'
  if (value === 'capture') return 'capture'
  return 'user'
}

export interface UniworkSaveInput {
  /** `save` = in-place Save, `save-as` = dialog-picked path, `mcp` = agent save-to-path */
  kind: 'save' | 'save-as' | 'mcp'
  origin: UniworkSaveOrigin
  /** The path the document had before this save (null for an untitled deck) */
  currentPath: string | null
  /** Where the bytes would be written */
  targetPath: string
}

export interface UniworkSaveDecision {
  write: boolean
  fireHook: boolean
  /** the save the shell asked for: call notifyUniworkCaptured(targetPath) once it is written */
  captured?: true
}

/**
 * Pure save gate (no Electron): a read-only UniWork path is never written; an
 * AutoSave pass never writes a bound path (UniWork only takes explicit saves);
 * the user-save hook fires only for an explicit Save (or a Save As that picks
 * the deck's own file) of a deck that already had that path. With no policy installed this always writes and the
 * hook (null outside the shell) is the only difference.
 */
export function uniworkSaveDecision(input: UniworkSaveInput): UniworkSaveDecision {
  const effectiveOrigin: UniworkSaveOrigin =
    input.kind !== 'mcp' && input.origin === 'user' && consumeCaptureFor(input.targetPath)
      ? 'capture'
      : input.origin
  const captured = input.kind !== 'mcp' && effectiveOrigin === 'capture'
  if (captured ? uniworkCaptureReadOnly(input.targetPath) : uniworkIsReadOnly(input.targetPath))
    return { write: false, fireHook: false }
  if (effectiveOrigin === 'auto' && uniworkIsBound(input.targetPath)) {
    return { write: false, fireHook: false }
  }
  const samePath = uniworkSamePath(input.currentPath, input.targetPath)
  const fireHook = input.kind !== 'mcp' && effectiveOrigin === 'user' && samePath
  return { write: true, fireHook, ...(captured && samePath ? { captured } : {}) }
}
