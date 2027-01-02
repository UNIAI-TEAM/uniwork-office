/**
 * UniWork document seam. The shell decides which open paths are working
 * copies of a UniWork document (bound) and which of those the signed-in user
 * may only view; this module only asks. With no policy installed (standalone
 * app, or the shell before sign-in wiring) every path is a plain local file
 * and nothing here changes behaviour.
 */
import { createEditorPolicy, uniworkSamePath } from '@genoffice/electron-utils/editor-policy'
import { PDF_UNIWORK_AUTOSAVE_OFF, PDF_UNIWORK_VIEW_ONLY } from '../shared/uniwork-refusal'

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
  notifyUniworkUserSave,
} = editorPolicy
const { consumeCaptureFor } = editorPolicy
export const { uniworkCaptureReadOnly, notifyUniworkCaptured } = editorPolicy

/**
 * Who asked for a pdf:save. `user` = an explicit Save (toolbar, ⌘S, menu Save,
 * close-guard Save); `auto` = the renderer's autosave tick / blur; `internal` =
 * a flush the app does on its own before another operation (page tools,
 * exports); `capture` = sign-out working-copy flush to disk without firing
 * the user-save hook. Absent (older renderer, Save As) behaves like today and
 * never fires the user-save hook.
 */
export type UniworkSaveOrigin = 'user' | 'auto' | 'internal' | 'capture'

export interface UniworkSaveInput {
  origin: UniworkSaveOrigin | undefined
  /** The document the view has open */
  currentPath: string
  /** Where the bytes go (equals currentPath for a plain Save) */
  targetPath: string
  /** Save As / redaction copy flow (granted by the main-process dialog) */
  saveAs: boolean
}

export interface UniworkSaveDecision {
  /** false = refuse the save: nothing is written and the hook does not fire */
  write: boolean
  /** Fire the user-save hook after the write succeeds */
  fireHook: boolean
  /** the save the shell asked for: call notifyUniworkCaptured(targetPath) once it is written */
  captured?: true
  /** Write even when there are no pending edits (bound document, explicit Save) */
  forceWrite: boolean
  /** Readable reason when write is false */
  reason?: string
}

/** Pure save policy for one pdf:save request; with no policy installed it is a pass-through. */
export function uniworkSaveDecision(input: UniworkSaveInput): UniworkSaveDecision {
  const { origin, currentPath, targetPath, saveAs } = input
  const effectiveOrigin: UniworkSaveOrigin | undefined =
    (origin === 'user' || origin === 'internal') && consumeCaptureFor(targetPath)
      ? 'capture'
      : origin
  const sameFile = uniworkSamePath(currentPath, targetPath)
  const captured = effectiveOrigin === 'capture'
  if (captured ? uniworkCaptureReadOnly(targetPath) : uniworkIsReadOnly(targetPath)) {
    return {
      write: false,
      fireHook: false,
      forceWrite: false,
      reason: PDF_UNIWORK_VIEW_ONLY,
    }
  }
  if (effectiveOrigin === 'auto' && uniworkIsBound(targetPath)) {
    return {
      write: false,
      fireHook: false,
      forceWrite: false,
      reason: PDF_UNIWORK_AUTOSAVE_OFF,
    }
  }
  // A Save As that picks the open file itself is an explicit Save of it (the
  // renderer sends no origin on that path); onto any other file it is a copy.
  const explicitInPlace =
    sameFile &&
    (saveAs
      ? effectiveOrigin === undefined || effectiveOrigin === 'user'
      : effectiveOrigin === 'user')
  const captureInPlace = sameFile && !saveAs && captured
  return {
    write: true,
    fireHook: explicitInPlace,
    ...(captureInPlace ? { captured: true as const } : {}),
    forceWrite: (explicitInPlace || captureInPlace) && uniworkIsBound(currentPath),
  }
}

/** Page tools and other immediate rewrites of the open file: refused for view-only documents. */
export function uniworkMayRewriteInPlace(path: string): boolean {
  return !uniworkIsReadOnly(path)
}
