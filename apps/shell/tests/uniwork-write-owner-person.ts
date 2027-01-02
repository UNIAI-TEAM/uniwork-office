import type { AccountStatus } from '../src/shared/home-api'
import { noteWriteOwner } from '../src/renderer/src/write-owner'

/** UNI-3045: puts an account and organization on screen, as an account status push does */
export function onScreen(accountId: string, organizationId: string): void {
  noteWriteOwner({
    profile: { accountId },
    org: { id: organizationId },
  } as unknown as AccountStatus)
}

export const nobodyOnScreen = (): void => noteWriteOwner({} as AccountStatus)
