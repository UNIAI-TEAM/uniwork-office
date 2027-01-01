import type { AccountStatus, UniworkWriteOwner } from '../../shared/home-api'

/**
 * UNI-3045: the account and organization on screen, which a write names as who started it; main
 * sends it for nobody else. A window that stays open reads it once as it opens, an inline field
 * or a menu at the press. Empty while not known, which main refuses.
 */
let shown: UniworkWriteOwner = { accountId: '', organizationId: '' }

export function writeOwner(): UniworkWriteOwner {
  return shown
}

export function noteWriteOwner(status: AccountStatus): void {
  const accountId = status.profile?.accountId ?? ''
  // an organization list that could not be read says nothing new about the same person
  const kept = accountId === shown.accountId && status.orgsError ? shown.organizationId : ''
  shown = { accountId, organizationId: status.org?.id ?? kept }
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
