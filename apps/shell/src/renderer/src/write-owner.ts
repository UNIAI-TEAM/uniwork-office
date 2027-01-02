import type { AccountStatus, UniworkWriteOwner } from '../../shared/home-api'
import { forgetFolderUploadRuns } from './uniwork-folder-upload/folder-upload-store'

/**
 * UNI-3045: the account and organization on screen, which a write names as who started it; main
 * sends it for nobody else. A window that stays open reads it once as it opens, an inline field
 * or a menu at the press. Empty while not known, which main refuses: what was read then is the
 * same object, filled in once as the person becomes known, and a known one is never changed.
 */
let shown: UniworkWriteOwner = { accountId: '', organizationId: '' }

export function writeOwner(): UniworkWriteOwner {
  return shown
}

export function noteWriteOwner(status: AccountStatus): void {
  const accountId = status.profile?.accountId ?? ''
  // an organization list that could not be read says nothing new about the same person
  const kept = accountId === shown.accountId && status.orgsError ? shown.organizationId : ''
  const next = { accountId, organizationId: status.org?.id ?? kept }
  const unknown = !shown.accountId || (!shown.organizationId && shown.accountId === next.accountId)
  if (unknown) Object.assign(shown, next)
  else if (!isOnScreen(next)) {
    shown = next
    // their bars and report name files
    forgetFolderUploadRuns()
  }
}

/** whether `owner` is the one on screen now */
export function isOnScreen(owner: UniworkWriteOwner): boolean {
  return owner.accountId === shown.accountId && owner.organizationId === shown.organizationId
}

/** follows the account status for as long as the window lives */
export function watchWriteOwner(): void {
  let pushed = false
  window.aiOffice.onAccountStatus?.((status) => {
    pushed = true
    noteWriteOwner(status)
  })
  void window.aiOffice
    .accountStatus?.()
    .then((status) => {
      // a push that came first is newer than this read
      if (!pushed && status) noteWriteOwner(status)
    })
    .catch(() => undefined)
}
