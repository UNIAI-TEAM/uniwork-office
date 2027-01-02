/**
 * UniWork document seam. The shell decides which open paths are working
 * copies of a UniWork document (bound) and which of those the signed-in user
 * may only view; this module only asks. With no policy installed (standalone
 * app, or the shell before sign-in wiring) every path is a plain local file
 * and nothing here changes behaviour.
 */
import { basename } from 'node:path'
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
 * Where Save As starts for `path`. A UniWork working copy sits in a hidden
 * per-document folder next to its binding, so its Save As offers just the file
 * name (the remembered or default save folder); a local file starts next to itself.
 */
export function uniworkSaveAsDefault(path: string): string {
  return uniworkIsBound(path) ? basename(path) : path
}

/** Who asked for a workbook save: the user (Save, menu, shortcut, close guard), the AutoSave timer / AI-run autosave, or sign-out capture. */
export type UniworkSaveOrigin = 'user' | 'auto' | 'capture'

export interface UniworkSaveInput {
  mode: 'save' | 'save-as'
  /** The handler resolves a request without one from `quiet`; absent here saves as before and never fires the hook. */
  origin: UniworkSaveOrigin | undefined
  /** The document's user-visible file before the save; null while it has none yet (unsaved new workbook, converted import). */
  documentPath: string | null
  /** The user-visible file the bytes land on. */
  targetPath: string
  /** MCP / agent explicit-path save (save_to). */
  mcp: boolean
}

export interface UniworkSaveDecision {
  write: boolean
  fireHook: boolean
  /** the save the shell asked for: call notifyUniworkCaptured(targetPath) once it is written */
  captured?: true
}

/**
 * The origin of a workbook:save request. A renderer that names none is judged by
 * what it asks for: a quiet save is an AutoSave tick, anything else is the user's
 * own Save. (A missing origin must never let AutoSave write a bound document.)
 */
export function uniworkRequestOrigin(request: {
  origin?: UniworkSaveOrigin | undefined
  quiet?: boolean | undefined
}): UniworkSaveOrigin {
  return request.origin ?? (request.quiet ? 'auto' : 'user')
}

/**
 * The user's Save the shell armed as a sign-out flush is a capture. Asking uses
 * the request up, so a handler that decides more than once resolves it here first.
 */
export function uniworkResolveCapture(
  origin: UniworkSaveOrigin | undefined,
  path: string | null,
): UniworkSaveOrigin | undefined {
  return origin === 'user' && consumeCaptureFor(path) ? 'capture' : origin
}

/**
 * Pure save gate for the workbook:save handler. A read-only target is never
 * written; AutoSave never writes a bound document; only an explicit user Save
 * that lands on the file the document already had reports to the shell, and
 * so does a Save As that picks that very file.
 */
export function uniworkSaveDecision(input: UniworkSaveInput): UniworkSaveDecision {
  const { origin, documentPath, targetPath, mcp } = input
  const effectiveOrigin = mcp ? origin : uniworkResolveCapture(origin, targetPath)
  const captured = !mcp && effectiveOrigin === 'capture'
  if (captured ? uniworkCaptureReadOnly(targetPath) : uniworkIsReadOnly(targetPath))
    return { write: false, fireHook: false }
  if (effectiveOrigin === 'auto' && uniworkIsBound(documentPath))
    return { write: false, fireHook: false }
  const samePath = documentPath !== null && uniworkSamePath(documentPath, targetPath)
  const fireHook = !mcp && effectiveOrigin === 'user' && samePath
  return { write: true, fireHook, ...(captured && samePath ? { captured } : {}) }
}
