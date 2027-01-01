import { afterEach, describe, expect, it } from 'vitest'
import type { AccountStatus } from '../src/shared/home-api'
import { runBulk } from '../src/renderer/src/doclist/bulk'
import { noteWriteOwner, watchWriteOwner, writeOwner } from '../src/renderer/src/write-owner'
import { nobodyOnScreen, onScreen } from './uniwork-write-owner-person'

const status = (accountId: string, organizationId?: string, orgsError?: boolean) =>
  ({
    profile: { accountId },
    org: organizationId ? { id: organizationId } : undefined,
    orgsError,
  }) as unknown as AccountStatus

afterEach(() => {
  nobodyOnScreen()
  delete (globalThis as { window?: unknown }).window
})

describe('UNI-3045: who is on screen', () => {
  it('is empty until a status says, and follows it', () => {
    expect(writeOwner()).toEqual({ accountId: '', organizationId: '' })
    onScreen('acc-a', 'org-1')
    expect(writeOwner()).toEqual({ accountId: 'acc-a', organizationId: 'org-1' })
    noteWriteOwner({} as AccountStatus)
    expect(writeOwner()).toEqual({ accountId: '', organizationId: '' })
  })

  it('keeps the organization over an unread list for the same person only', () => {
    onScreen('acc-a', 'org-1')
    noteWriteOwner(status('acc-a', undefined, true))
    expect(writeOwner().organizationId).toBe('org-1')
    noteWriteOwner(status('acc-b', undefined, true))
    expect(writeOwner()).toEqual({ accountId: 'acc-b', organizationId: '' })
  })

  it('a push that came first wins over the slower first read', async () => {
    let push: (next: AccountStatus) => void = () => undefined
    let answer: (next: AccountStatus) => void = () => undefined
    ;(globalThis as { window?: unknown }).window = {
      aiOffice: {
        onAccountStatus: (listener: (next: AccountStatus) => void) => {
          push = listener
        },
        accountStatus: () => new Promise<AccountStatus>((resolve) => (answer = resolve)),
      },
    }
    watchWriteOwner()
    push(status('acc-b', 'org-2'))
    answer(status('acc-a', 'org-1'))
    await Promise.resolve()
    expect(writeOwner()).toEqual({ accountId: 'acc-b', organizationId: 'org-2' })
  })
})

describe('UNI-3045: a batch that is no longer the person’s', () => {
  it('sends none of the items after the one main refused', async () => {
    const sent: string[] = []
    const result = await runBulk(
      [{ id: 'd1' }, { id: 'd2' }, { id: 'd3' }],
      async (item) => {
        sent.push(item.id)
        return item.id === 'd1' ? { ok: false, error: 'not_signed_in' } : { ok: true }
      },
      { concurrency: 1 },
    )
    expect(sent).toEqual(['d1'])
    expect(result.ok).toEqual([])
    expect(result.failed).toEqual(['d1', 'd2', 'd3'].map((id) => ({ id, error: 'not_signed_in' })))
  })
})
