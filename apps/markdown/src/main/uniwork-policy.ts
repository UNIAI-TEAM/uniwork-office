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

export type UniworkSaveOrigin = 'user' | 'auto' | 'capture'

export interface UniworkSaveInput {
  /** absent = an explicit user save (the pre-UniWork renderer never sent one) */
  origin?: UniworkSaveOrigin
  mode: 'save' | 'saveAs'
  /** the document's path before this save; absent for an untitled document */
  currentPath?: string
  targetPath: string
  /** the save was started by an agent/MCP save-to, not by the user */
  mcp?: boolean
}

/**
 * Whether a save may write `targetPath`, and whether it counts as the user's
 * explicit Save of the document they already had open (a Save As onto its own
 * file counts). A view-only UniWork
 * copy is never written; a bound copy is never written by autosave.
 */
export function uniworkSaveDecision(input: UniworkSaveInput): {
  write: boolean
  fireHook: boolean
  /** the save the shell asked for: call notifyUniworkCaptured(targetPath) once it is written */
  captured?: true
} {
  const rawOrigin = input.origin ?? 'user'
  const origin: UniworkSaveOrigin =
    !input.mcp && rawOrigin === 'user' && consumeCaptureFor(input.targetPath)
      ? 'capture'
      : rawOrigin
  const captured = !input.mcp && origin === 'capture'
  if (captured ? uniworkCaptureReadOnly(input.targetPath) : uniworkIsReadOnly(input.targetPath))
    return { write: false, fireHook: false }
  if (origin === 'auto' && uniworkIsBound(input.targetPath))
    return { write: false, fireHook: false }
  const samePath = uniworkSamePath(input.currentPath, input.targetPath)
  return {
    write: true,
    fireHook: origin === 'user' && !input.mcp && samePath,
    ...(captured && samePath ? { captured } : {}),
  }
}
