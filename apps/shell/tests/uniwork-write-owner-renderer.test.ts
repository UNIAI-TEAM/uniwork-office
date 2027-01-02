import { afterEach, describe, expect, it } from 'vitest'
import type { AccountStatus } from '../src/shared/home-api'
import {
  bulkSummary,
  runBulk,
  withSkipped,
  type BulkWorkResult,
} from '../src/renderer/src/doclist/bulk'
import type { TFunc } from '../src/renderer/src/locale'
import {
  attachFolderUploadStore,
  folderUploadRuns,
  resetFolderUploadStore,
  startFolderUploadRun,
} from '../src/renderer/src/uniwork-folder-upload/folder-upload-store'
import { createFakeFolderUploadBridge } from './folder-upload-fake-bridge'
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

  it('a window that opened before it was known takes the first one once', () => {
    const opened = writeOwner()
    noteWriteOwner(status('acc-a'))
    expect(opened).toEqual({ accountId: 'acc-a', organizationId: '' })
    onScreen('acc-a', 'org-1')
    expect(opened).toEqual({ accountId: 'acc-a', organizationId: 'org-1' })
    onScreen('acc-a', 'org-2')
    onScreen('acc-b', 'org-3')
    expect(opened).toEqual({ accountId: 'acc-a', organizationId: 'org-1' })
  })

  it('a window that knew its person but no organization takes none of somebody else', () => {
    noteWriteOwner(status('acc-a'))
    const opened = writeOwner()
    onScreen('acc-b', 'org-2')
    expect(opened).toEqual({ accountId: 'acc-a', organizationId: '' })
  })

  describe('the uploads on screen', () => {
    const bridge = createFakeFolderUploadBridge()
    afterEach(() => resetFolderUploadStore())
    const shownAfter = (...statuses: AccountStatus[]) => {
      onScreen('acc-a', 'org-1')
      resetFolderUploadStore()
      attachFolderUploadStore(bridge)
      startFolderUploadRun(bridge, {
        runId: 'run-1',
        mode: 'files',
        name: '',
        targetLabel: 'F',
        phase: 'uploading',
        done: 0,
        failed: 0,
        total: 3,
        failures: [],
      })
      statuses.forEach(noteWriteOwner)
      return folderUploadRuns(bridge).length
    }

    it('stay while the organization list cannot be read for a moment', () => {
      const failed = { ...status('acc-a'), orgsError: 'network' } as AccountStatus
      expect(shownAfter(failed)).toBe(1)
      expect(shownAfter(failed, status('acc-a', 'org-1'))).toBe(1)
    })

    it.each([
      ['another organization', status('acc-a', 'org-2')],
      ['another account', status('acc-b', 'org-1')],
      ['a sign-out', {} as AccountStatus],
    ])('go with %s', (_name, next) => {
      expect(shownAfter(next)).toBe(0)
    })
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
    expect(result).toEqual({
      total: 3,
      ok: [],
      failed: [{ id: 'd1', error: 'not_signed_in' }],
      unsent: 2,
    })
  })

  it('does not send a throttled item again once another lane was refused', async () => {
    const sent: string[] = []
    let wake: () => void = () => undefined
    const run = runBulk(
      [{ id: 'd1' }, { id: 'd2' }],
      async (item): Promise<BulkWorkResult> => {
        sent.push(item.id)
        if (item.id === 'd1') return { ok: false, error: 'rate_limited' }
        return { ok: false, error: 'not_signed_in' }
      },
      { concurrency: 2, sleep: () => new Promise((resolve) => (wake = resolve)) },
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sent).toEqual(['d1', 'd2'])
    wake()
    const result = await run
    expect(sent).toEqual(['d1', 'd2'])
    // it was sent once and refused for the moment: that is what is said of it
    expect(result).toEqual({
      total: 2,
      ok: [],
      failed: [
        { id: 'd1', error: 'rate_limited' },
        { id: 'd2', error: 'not_signed_in' },
      ],
    })
  })

  it('says how many were not sent, and why', () => {
    const t = (key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key)
    const stopped = {
      total: 5,
      ok: ['d1'],
      failed: [{ id: 'd2', error: 'not_signed_in' }],
      unsent: 2,
    }
    expect(bulkSummary('move', withSkipped(stopped, [{ id: 'd5' }]), t as TFunc)).toEqual({
      message: 'dlBulkDoneMove {"ok":1,"total":6}. uwNotSent {"count":2}',
      tone: 'error',
    })
  })
})
