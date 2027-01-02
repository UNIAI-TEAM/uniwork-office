import { resolve } from 'node:path'

type FilePath = string | null | undefined

/** Optional hooks are installed by the desktop shell. Standalone editors have no policy. */
interface PolicyCallbacks {
  isBound(path: string): boolean
  /** the organization of a UniWork document, for the Mind notice */
  docOrg?(path: string): UniworkDocOrg | null
  isReadOnly(path: string): boolean
  isLocked?(path: string): boolean
  peekLocked?(path: string): boolean
  refuseOpen?(path: string): boolean
  consumeCapture?(path: string): boolean
  /** `isReadOnly` for the page that is asked for its last save, and for that save alone */
  captureReadOnly?(path: string): boolean
  /** that save is written; `behind` as below */
  captureSaved?(path: string, behind: boolean): void
  commentAuthor?(path: string): string
  readOnlySave?(path: string): void
}

/** `behind`: the editor still holds work that this file does not have. */
export type UserSaveHook = (path: string, behind?: boolean) => void

export const NEUTRAL_COMMENT_AUTHOR = 'User'

export interface UniworkDocOrg {
  /** `null`: the file is no document, so its question goes to the selected organization */
  orgId: string | null
  orgName?: string
}

export function uniworkSamePath(a: FilePath, b: FilePath): boolean {
  if (!a || !b) return false
  const left = resolve(a)
  const right = resolve(b)
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

/**
 * One instance per editor main module, including when the shell bundles them all together.
 * Which operations count as saves and which path each operation checks belong to that editor.
 */
export function createEditorPolicy<P extends PolicyCallbacks>() {
  let policy: P | null = null
  let userSaveHook: UserSaveHook | null = null

  function setUniworkDocumentPolicy(next: P | null): void {
    policy = next
  }

  function setUniworkUserSaveHook(hook: UserSaveHook | null): void {
    userSaveHook = hook
  }

  function uniworkIsBound(path: FilePath): boolean {
    if (!path || !policy) return false
    try {
      return policy.isBound(path)
    } catch {
      return false
    }
  }

  /** spread into a binding answer: nothing when the organization cannot be named */
  function uniworkDocOrg(path: FilePath): Partial<UniworkDocOrg> {
    if (!path || !policy?.docOrg) return {}
    try {
      return policy.docOrg(path) ?? {}
    } catch {
      return {}
    }
  }

  function uniworkIsReadOnly(path: FilePath): boolean {
    if (!path || !policy) return false
    try {
      return policy.isReadOnly(path)
    } catch {
      return false
    }
  }

  function uniworkIsLocked(path: FilePath): boolean {
    if (!path || !policy?.isLocked) return false
    try {
      return policy.isLocked(path)
    } catch {
      return false
    }
  }

  function uniworkPeekLocked(path: FilePath): boolean {
    if (!path || !policy) return false
    if (!policy.peekLocked) return uniworkIsLocked(path)
    try {
      return policy.peekLocked(path)
    } catch {
      return false
    }
  }

  function uniworkRefusesOpen(path: FilePath): boolean {
    if (!path || !policy?.refuseOpen) return false
    try {
      return policy.refuseOpen(path)
    } catch {
      return false
    }
  }

  function consumeCaptureFor(path: FilePath): boolean {
    if (!path || !policy?.consumeCapture) return false
    try {
      return policy.consumeCapture(path) === true
    } catch {
      return false
    }
  }

  function uniworkCaptureReadOnly(path: FilePath): boolean {
    if (!path || !policy?.captureReadOnly) return uniworkIsReadOnly(path)
    try {
      return policy.captureReadOnly(path)
    } catch {
      return uniworkIsReadOnly(path)
    }
  }

  function notifyUniworkCaptured(path: string, behind = false): void {
    try {
      policy?.captureSaved?.(path, behind)
    } catch (err) {
      console.error('[uniwork] capture hook failed', err)
    }
  }

  function uniworkCommentAuthor(path: FilePath): string {
    if (!path || !policy?.commentAuthor) return NEUTRAL_COMMENT_AUTHOR
    try {
      const name = policy.commentAuthor(path).trim()
      return name.length > 0 ? name : NEUTRAL_COMMENT_AUTHOR
    } catch {
      return NEUTRAL_COMMENT_AUTHOR
    }
  }

  function uniworkReadOnlySave(path: FilePath): void {
    if (!path || !policy?.readOnlySave) return
    try {
      policy.readOnlySave(path)
    } catch {
      /* best-effort explanation */
    }
  }

  function notifyUniworkUserSave(path: string, behind = false): void {
    if (!userSaveHook) return
    try {
      if (behind) userSaveHook(path, true)
      else userSaveHook(path)
    } catch (err) {
      console.error('[uniwork] user-save hook failed', err)
    }
  }

  return {
    setUniworkDocumentPolicy,
    setUniworkUserSaveHook,
    uniworkIsBound,
    uniworkDocOrg,
    uniworkIsReadOnly,
    uniworkIsLocked,
    uniworkPeekLocked,
    uniworkRefusesOpen,
    consumeCaptureFor,
    uniworkCaptureReadOnly,
    notifyUniworkCaptured,
    uniworkCommentAuthor,
    uniworkReadOnlySave,
    notifyUniworkUserSave,
  }
}
