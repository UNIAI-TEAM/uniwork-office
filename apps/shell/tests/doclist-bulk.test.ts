import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BULK_CONCURRENCY,
  bulkActionsFor,
  bulkRowsFor,
  bulkSummary,
  bulkWorkFor,
  runBulk,
  runBulkAction,
  type BulkWorkResult,
} from '../src/renderer/src/doclist/bulk'
import { moveDocument } from '../src/renderer/src/uniwork-library-api'
import type { TFunc } from '../src/renderer/src/locale'
import { pruneSelection, selectedDocsOf } from '../src/renderer/src/doclist/selection'
import type { DocListScreen } from '../src/renderer/src/doclist/columns'
import type { DocumentsHomeDoc } from '../src/renderer/src/uniwork-home/documents-home-model'

vi.mock('../src/renderer/src/uniwork-library-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/renderer/src/uniwork-library-api')>()),
  moveDocument: vi.fn(),
}))

const doc = (id: string, partial: Partial<DocumentsHomeDoc> = {}): DocumentsHomeDoc => ({
  id,
  workspaceId: 'ws-1',
  title: `${id}.docx`,
  format: 'docx',
  updatedAt: '2026-10-21T02:00:00.000Z',
  kind: 'file',
  parentId: null,
  canEdit: true,
  canManage: true,
  ...partial,
})
const docs = (n: number) => Array.from({ length: n }, (_, i) => doc(`d${i + 1}`))
const noSleep = async () => {}
const OK: BulkWorkResult = { ok: true }

/** a worker the test settles by hand, to watch how many run at once */
function gate() {
  let running = 0
  let peak = 0
  const waiting: Array<() => void> = []
  const work = (): Promise<BulkWorkResult> => {
    running++
    peak = Math.max(peak, running)
    return new Promise((resolve) => {
      waiting.push(() => {
        running--
        resolve(OK)
      })
    })
  }
  return {
    work,
    peak: () => peak,
    waiting: () => waiting.length,
    releaseOne: () => waiting.shift()?.(),
  }
}
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('runBulk: fan-out of one batch (UNI-2047 A5)', () => {
  it('never runs more than 4 at once and still finishes every item', async () => {
    expect(BULK_CONCURRENCY).toBe(4)
    const g = gate()
    const done = runBulk(docs(10), g.work, { sleep: noSleep })
    await tick()
    expect(g.waiting()).toBe(4)
    // each finished call lets exactly one more start
    for (let i = 0; i < 10; i++) {
      g.releaseOne()
      await tick()
    }
    const result = await done
    expect(g.peak()).toBe(4)
    expect(result.total).toBe(10)
    expect(result.ok).toHaveLength(10)
  })

  it('retries once when the server throttles (rate_limited, or a server_error main marked retryable)', async () => {
    for (const first of [
      { ok: false, error: 'rate_limited' },
      { ok: false, error: 'server_error', retryable: true },
    ] as const) {
      const calls: Record<string, number> = {}
      const work = vi.fn(async (d: DocumentsHomeDoc): Promise<BulkWorkResult> => {
        calls[d.id] = (calls[d.id] ?? 0) + 1
        return calls[d.id] === 1 ? first : OK
      })
      const sleep = vi.fn(noSleep)
      const result = await runBulk(docs(3), work, { sleep })
      expect(work).toHaveBeenCalledTimes(6)
      expect(sleep).toHaveBeenCalledTimes(3)
      expect(result.ok).toEqual(['d1', 'd2', 'd3'])
      expect(result.failed).toEqual([])
    }
  })

  it('gives up after the one retry: a still-throttled item is a failure, not a loop', async () => {
    const work = vi.fn(async (): Promise<BulkWorkResult> => ({ ok: false, error: 'rate_limited' }))
    const result = await runBulk([doc('d1')], work, { sleep: noSleep })
    expect(work).toHaveBeenCalledTimes(2)
    expect(result.failed).toEqual([{ id: 'd1', error: 'rate_limited' }])
  })

  // A-FIX4 m4: a 500 after the server applied the change would answer conflict / not_found on the
  // second call, so the item would count as failed although it went through
  it('does not retry a server_error that is not a throttle, and a throttle is still one failure after the retry', async () => {
    const plain = vi.fn(async (): Promise<BulkWorkResult> => ({ ok: false, error: 'server_error' }))
    const result = await runBulk([doc('d1')], plain, { sleep: noSleep })
    expect(plain).toHaveBeenCalledTimes(1)
    expect(result.failed).toEqual([{ id: 'd1', error: 'server_error' }])

    const throttled = vi.fn(async (): Promise<BulkWorkResult> => ({
      ok: false,
      error: 'server_error',
      retryable: true,
    }))
    const again = await runBulk([doc('d1')], throttled, { sleep: noSleep })
    expect(throttled).toHaveBeenCalledTimes(2)
    expect(again.failed).toEqual([{ id: 'd1', error: 'server_error' }])
  })

  it('does not retry a refusal (forbidden, not_found, conflict)', async () => {
    for (const error of ['forbidden', 'not_found', 'conflict', 'deleted']) {
      const work = vi.fn(async (): Promise<BulkWorkResult> => ({ ok: false, error }))
      await runBulk([doc('d1')], work, { sleep: noSleep })
      expect(work).toHaveBeenCalledTimes(1)
    }
  })

  it('does not stop on a failure: the other items still run and a throw counts as a failure', async () => {
    const work = vi.fn(async (d: DocumentsHomeDoc): Promise<BulkWorkResult> => {
      if (d.id === 'd2') return { ok: false, error: 'forbidden' }
      if (d.id === 'd4') throw new Error('boom')
      return OK
    })
    const result = await runBulk(docs(5), work, { sleep: noSleep })
    expect(work).toHaveBeenCalledTimes(5)
    expect(result.total).toBe(5)
    expect(result.ok).toEqual(['d1', 'd3', 'd5'])
    expect(result.failed).toEqual([
      { id: 'd2', error: 'forbidden' },
      { id: 'd4', error: 'network' },
    ])
  })

  it('counts a mixed batch right (3 of 5) and keeps the order of the input', async () => {
    const work = async (d: DocumentsHomeDoc): Promise<BulkWorkResult> =>
      d.id === 'd1' || d.id === 'd5' ? { ok: false, error: 'conflict' } : OK
    const result = await runBulk(docs(5), work, { sleep: noSleep })
    expect(result.ok).toHaveLength(3)
    expect(result.failed.map((f) => f.id)).toEqual(['d1', 'd5'])
    expect(result.ok.length + result.failed.length).toBe(result.total)
  })

  it('an empty batch does nothing', async () => {
    const work = vi.fn(async () => OK)
    expect(await runBulk([], work, { sleep: noSleep })).toEqual({ total: 0, ok: [], failed: [] })
    expect(work).not.toHaveBeenCalled()
  })
})

describe('runBulkAction: one refresh at the end (UNI-2047 A5)', () => {
  it('refreshes the list once, after the last item settled', async () => {
    const order: string[] = []
    const work = async (d: DocumentsHomeDoc): Promise<BulkWorkResult> => {
      await tick()
      order.push(`done:${d.id}`)
      return d.id === 'd3' ? { ok: false, error: 'forbidden' } : OK
    }
    const refresh = vi.fn(() => order.push('refresh'))
    const result = await runBulkAction({ docs: docs(6), work, refresh, sleep: noSleep })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(order[order.length - 1]).toBe('refresh')
    expect(order.filter((o) => o.startsWith('done:'))).toHaveLength(6)
    expect(result.ok).toHaveLength(5)
  })

  it('refreshes once even when every item failed', async () => {
    const refresh = vi.fn()
    await runBulkAction({
      docs: docs(2),
      work: async () => ({ ok: false, error: 'forbidden' }),
      refresh,
      sleep: noSleep,
    })
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})

describe('bulkActionsFor: Tải xuống takes the any-row rule (UNI-2068 ZB)', () => {
  const viewer = (id: string, partial: Partial<DocumentsHomeDoc> = {}) =>
    doc(id, { canManage: false, canEdit: false, ...partial })
  const folder = (id: string) => doc(id, { kind: 'folder' })
  const page = (id: string) => doc(id, { kind: 'page' })
  const shelved = (id: string) => doc(id, { shelvedAt: '2026-10-19T08:00:00.000Z' })

  it('is hidden without the zip bridge, whatever the rows', () => {
    expect(bulkActionsFor('workspace', [doc('a'), doc('b')])).not.toContain('download')
    expect(bulkActionsFor('workspace', [doc('a')], false, false)).not.toContain('download')
  })

  it('sits before Lưu trữ on the live list', () => {
    expect(bulkActionsFor('workspace', [doc('a'), doc('b')], false, true)).toEqual([
      'move',
      'download',
      'shelve',
      'trash',
    ])
  })

  it('shows for a viewer too: reading is enough to download', () => {
    expect(bulkActionsFor('workspace', [viewer('v')], false, true)).toEqual(['download'])
  })

  it('one row that allows an action is enough, for Tải xuống as for the others', () => {
    const mixed = [doc('a'), folder('f'), page('p')]
    expect(bulkActionsFor('workspace', mixed, false, true)).toEqual([
      'move',
      'download',
      'shelve',
      'trash',
    ])
    expect(
      bulkActionsFor('workspace', [doc('a'), viewer('v', { kind: 'file' })], false, true),
    ).toEqual(['move', 'download', 'shelve', 'trash'])
  })

  it('a folder-only or page-only selection has no Download', () => {
    expect(bulkActionsFor('workspace', [folder('f')], false, true)).not.toContain('download')
    expect(bulkActionsFor('workspace', [folder('f'), page('p')], false, true)).not.toContain(
      'download',
    )
  })

  it('the shelf offers it between Bỏ lưu trữ and the trash', () => {
    expect(bulkActionsFor('shelved', [shelved('a'), shelved('b')], false, true)).toEqual([
      'unshelve',
      'download',
      'trash',
    ])
    expect(bulkActionsFor('shelved', [viewer('v', { shelvedAt: 'x' })], false, true)).toEqual([
      'download',
    ])
  })

  it('the trash screen and a trashed row have none', () => {
    const trashed = (id: string) => doc(id, { archived: true })
    expect(bulkActionsFor('trash', [trashed('a'), trashed('b')], false, true)).toEqual(['restore'])
    expect(bulkActionsFor('workspace', [trashed('a')], false, true)).not.toContain('download')
  })
})

describe('bulkActionsFor: the actions every selected row has (UNI-2047 A5)', () => {
  const MANAGER = (id: string) => doc(id)
  const live: DocListScreen[] = ['workspace', 'recent', 'shared', 'shared-by-me']

  it.each(live)('%s: managers of every row get Lưu trữ + Chuyển vào thùng rác', (screen) => {
    expect(bulkActionsFor(screen, [MANAGER('a'), MANAGER('b')])).toEqual([
      'move',
      'shelve',
      'trash',
    ])
  })

  it('a row without the right is left out of the batch, not the action out of the bar (web)', () => {
    const viewer = doc('v', { canManage: false, canEdit: false })
    expect(bulkActionsFor('workspace', [MANAGER('a'), viewer])).toEqual(['move', 'shelve', 'trash'])
    expect(bulkActionsFor('workspace', [viewer])).toEqual([])
    const plan = bulkRowsFor('trash', 'workspace', [MANAGER('a'), viewer])
    expect([plan.docs.map((d) => d.id), plan.skipped.map((d) => d.id)]).toEqual([['a'], ['v']])
  })

  it('a folder cannot be shelved: Lưu trữ runs on the files of the batch only', () => {
    const rows = [MANAGER('a'), doc('f', { kind: 'folder' })]
    expect(bulkActionsFor('workspace', rows)).toEqual(['move', 'shelve', 'trash'])
    expect(bulkRowsFor('shelve', 'workspace', rows).skipped.map((d) => d.id)).toEqual(['f'])
  })

  it('a shelved search hit cannot be shelved again', () => {
    const hit = doc('h', { shelvedAt: '2026-10-19T08:00:00.000Z' })
    expect(bulkActionsFor('workspace', [hit])).toEqual(['trash'])
    expect(bulkRowsFor('shelve', 'workspace', [MANAGER('a'), hit]).docs.map((d) => d.id)).toEqual([
      'a',
    ])
  })

  it('shelved: Bỏ lưu trữ + Chuyển vào thùng rác for rows the person manages', () => {
    const shelved = (id: string) => doc(id, { shelvedAt: '2026-10-19T08:00:00.000Z' })
    expect(bulkActionsFor('shelved', [shelved('a'), shelved('b')])).toEqual(['unshelve', 'trash'])
    expect(bulkActionsFor('shelved', [{ ...shelved('b'), canManage: false }])).toEqual([])
    expect(
      bulkRowsFor('trash', 'shelved', [shelved('a'), { ...shelved('b'), canManage: false }])
        .skipped,
    ).toHaveLength(1)
  })

  it('trash: only Khôi phục, and only for rows the person manages', () => {
    const trashed = (id: string, canManage = true) =>
      doc(id, { archived: true, canManage, archivedAt: '2026-10-19T08:00:00.000Z' })
    expect(bulkActionsFor('trash', [trashed('a'), trashed('b')])).toEqual(['restore'])
    expect(bulkActionsFor('trash', [trashed('a'), trashed('b', false)])).toEqual(['restore'])
    expect(bulkActionsFor('trash', [trashed('b', false)])).toEqual([])
  })

  it('no rows, no actions', () => {
    expect(bulkActionsFor('workspace', [])).toEqual([])
  })
})

describe('bulkActionsFor: Di chuyển (UNI-2078 slice 3)', () => {
  const editor = (id: string, partial: Partial<DocumentsHomeDoc> = {}) =>
    doc(id, { canManage: false, canEdit: true, myLevel: 'edit', ...partial })
  const viewer = (id: string) => doc(id, { canManage: false, canEdit: false })

  it("is offered when a selected row's menu offers move (an editor moves without managing)", () => {
    expect(bulkActionsFor('workspace', [editor('a'), editor('b')])).toEqual(['move'])
    expect(bulkRowsFor('move', 'workspace', [doc('a'), editor('b')]).docs).toHaveLength(2)
  })

  it('a row without move stays where it is: a viewer, a shelved hit', () => {
    expect(bulkActionsFor('workspace', [editor('a'), viewer('v')])).toEqual(['move'])
    const hit = doc('h', { shelvedAt: '2026-10-19T08:00:00.000Z' })
    expect(bulkRowsFor('move', 'workspace', [doc('a'), hit]).skipped.map((d) => d.id)).toEqual([
      'h',
    ])
    expect(bulkActionsFor('workspace', [viewer('v')])).not.toContain('move')
  })

  it('a folder row can move along with files and pages', () => {
    const rows = [doc('a'), doc('f', { kind: 'folder' }), doc('p', { kind: 'page' })]
    expect(bulkActionsFor('workspace', rows)).toEqual(['move', 'shelve', 'trash'])
    expect(bulkRowsFor('move', 'workspace', rows).docs).toHaveLength(3)
  })

  it('sits right after Chia sẻ on the live bar: Share, Move, Download, Archive, Trash', () => {
    const managed = (id: string) => doc(id, { myLevel: 'manage' })
    expect(bulkActionsFor('workspace', [managed('a'), managed('b')], true, true)).toEqual([
      'share',
      'move',
      'download',
      'shelve',
      'trash',
    ])
  })

  it('the shelf, the trash and a trashed row never move', () => {
    const shelved = (id: string) => doc(id, { shelvedAt: '2026-10-19T08:00:00.000Z' })
    const trashed = (id: string) =>
      doc(id, { archived: true, archivedAt: '2026-10-19T08:00:00.000Z' })
    expect(bulkActionsFor('shelved', [shelved('a'), shelved('b')], true, true)).not.toContain(
      'move',
    )
    expect(bulkActionsFor('trash', [trashed('a'), trashed('b')], true, true)).not.toContain('move')
    expect(bulkRowsFor('move', 'workspace', [doc('a'), trashed('t')]).skipped).toHaveLength(1)
  })
})

describe('bulkWorkFor("move") and its summary (UNI-2078 slice 3)', () => {
  const move = vi.mocked(moveDocument)
  const moved = (id = 'x') => ({ ok: true, value: { id, title: id, renamedTo: null } }) as never
  const owner = { accountId: 'acc_1', organizationId: 'org_1' }
  const to = (parentId: string | null) => ({ parentId, owner })
  const t: TFunc = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key)

  it('moves each row into the one chosen folder, null = the workspace root', async () => {
    move.mockReset()
    move.mockResolvedValue(moved())
    expect(await bulkWorkFor('move', 'workspace', to('target-folder'))(doc('d1'))).toEqual({
      ok: true,
    })
    expect(move).toHaveBeenCalledWith({ documentId: 'd1', parentId: 'target-folder', ...owner })
    await bulkWorkFor('move', 'workspace', to(null))(doc('d2'))
    expect(move).toHaveBeenLastCalledWith({ documentId: 'd2', parentId: null, ...owner })
    await bulkWorkFor('move', 'workspace')(doc('d3'))
    // no picker, so it names nobody, which main refuses
    expect(move).toHaveBeenLastCalledWith({
      documentId: 'd3',
      parentId: null,
      accountId: '',
      organizationId: '',
    })
  })

  it('passes the refusal on, with the throttle mark', async () => {
    move.mockReset()
    move.mockResolvedValueOnce({ ok: false, error: 'document_too_deep' } as never)
    move.mockResolvedValueOnce({ ok: false, error: 'server_error', retryable: true } as never)
    const work = bulkWorkFor('move', 'workspace', to('f'))
    expect(await work(doc('a'))).toEqual({ ok: false, error: 'document_too_deep' })
    expect(await work(doc('b'))).toEqual({ ok: false, error: 'server_error', retryable: true })
  })

  it('fans out with the target, one failure keeps the batch going, and the list is read once', async () => {
    move.mockReset()
    move.mockImplementation((async ({ documentId }: { documentId: string }) =>
      documentId === 'd2'
        ? { ok: false, error: 'folder_into_my_folder' }
        : moved(documentId)) as never)
    const refresh = vi.fn()
    const result = await runBulkAction({
      docs: docs(5),
      work: bulkWorkFor('move', 'workspace', to('dest')),
      refresh,
      sleep: noSleep,
    })
    expect(move).toHaveBeenCalledTimes(5)
    for (const call of move.mock.calls) expect(call[0].parentId).toBe('dest')
    expect(result.ok).toEqual(['d1', 'd3', 'd4', 'd5'])
    expect(result.failed).toEqual([{ id: 'd2', error: 'folder_into_my_folder' }])
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('retries a throttled move once', async () => {
    move.mockReset()
    move
      .mockResolvedValueOnce({ ok: false, error: 'server_error', retryable: true } as never)
      .mockResolvedValueOnce(moved('d1'))
    const result = await runBulk([doc('d1')], bulkWorkFor('move', 'workspace', to('dest')), {
      sleep: noSleep,
    })
    expect(move).toHaveBeenCalledTimes(2)
    expect(result.ok).toEqual(['d1'])
  })

  it('summarises "ok/total" with its own key', () => {
    const summary = bulkSummary('move', { total: 3, ok: ['a', 'b', 'c'], failed: [] }, t)
    expect(summary.tone).toBe('ok')
    expect(summary.message).toBe('dlBulkDoneMove {"ok":3,"total":3}')
  })

  it.each([
    ['folder_into_my_folder', 'ufIntoMyFolder'],
    ['document_too_deep', 'ufTooDeep'],
    ['document_cycle', 'ufCycle'],
  ])('names the commonest failure reason: %s', (error, key) => {
    const summary = bulkSummary(
      'move',
      {
        total: 4,
        ok: ['a'],
        failed: [
          { id: 'b', error: 'forbidden' },
          { id: 'c', error },
          { id: 'd', error },
        ],
      },
      t,
    )
    expect(summary.tone).toBe('error')
    expect(summary.message).toBe(`dlBulkDoneMove {"ok":1,"total":4}. ${key}`)
  })
})

describe('selection helpers (UNI-2047 A5)', () => {
  const items = docs(4)

  it('selectedDocsOf keeps the list order and ignores ids that are not loaded', () => {
    expect(selectedDocsOf(items, new Set(['d3', 'ghost', 'd1'])).map((d) => d.id)).toEqual([
      'd1',
      'd3',
    ])
    expect(selectedDocsOf(items, new Set())).toEqual([])
  })

  it('pruneSelection drops rows that left the list and keeps the same set when nothing changed', () => {
    const same = new Set(['d1', 'd2'])
    expect(pruneSelection(same, items)).toBe(same)
    const pruned = pruneSelection(new Set(['d1', 'gone']), items)
    expect([...pruned]).toEqual(['d1'])
  })
})

// UNI-2078 slice 2: Xóa vĩnh viễn on the trash bar
describe('bulk: delete forever (UNI-2078)', () => {
  // the library API reads `window.aiOffice`; this file runs in the node environment
  const setBridge = (bridge: Record<string, unknown>) => {
    ;(globalThis as { window?: unknown }).window = { aiOffice: bridge }
  }
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window
  })
  const trashed = (id: string, partial: Partial<DocumentsHomeDoc> = {}) =>
    doc(id, { archived: true, archivedAt: '2026-10-19T08:00:00.000Z', ...partial })
  const admin = (id: string) =>
    trashed(id, { canManage: false, canEdit: false, myLevel: 'view', adminScope: true })

  it('trash bar order is Khôi phục, then Xóa vĩnh viễn (the shell has the purge call)', () => {
    expect(bulkActionsFor('trash', [trashed('a'), trashed('b')], false, false, true)).toEqual([
      'restore',
      'purge',
    ])
  })

  it('stays out of the bar while this shell has no purge call (never a dead button)', () => {
    expect(bulkActionsFor('trash', [trashed('a')])).toEqual(['restore'])
    expect(bulkActionsFor('trash', [trashed('a')], false, false, false)).toEqual(['restore'])
  })

  it('a row below manage (and no admin scope) is never purged', () => {
    const edit = trashed('e', { canManage: false, canEdit: true, myLevel: 'edit' })
    expect(bulkActionsFor('trash', [edit], false, false, true)).toEqual([])
    expect(bulkRowsFor('purge', 'trash', [trashed('a'), edit]).skipped.map((d) => d.id)).toEqual([
      'e',
    ])
  })

  it('admin_scope rows offer purge but not restore (the web’s canManageTrashed)', () => {
    expect(bulkActionsFor('trash', [admin('a'), admin('b')], false, false, true)).toEqual(['purge'])
    // a mixed manager + admin selection offers both; Khôi phục runs on the manager's row only
    const mixed = [trashed('a'), admin('b')]
    expect(bulkActionsFor('trash', mixed, false, false, true)).toEqual(['restore', 'purge'])
    expect(bulkRowsFor('restore', 'trash', mixed).skipped.map((d) => d.id)).toEqual(['b'])
  })

  it('only a trashed row is ever purged', () => {
    expect(
      bulkRowsFor('purge', 'workspace', [doc('a'), trashed('b')]).docs.map((d) => d.id),
    ).toEqual(['b'])
    expect(bulkActionsFor('workspace', [doc('a')], false, false, true)).not.toContain('purge')
    expect(
      bulkActionsFor('shelved', [doc('a', { shelvedAt: 'x' })], false, true, true),
    ).not.toContain('purge')
  })

  it('a folder in the trash is purgeable like any row', () => {
    expect(bulkActionsFor('trash', [trashed('f', { kind: 'folder' })], false, false, true)).toEqual(
      ['restore', 'purge'],
    )
  })

  it('no rows, no actions', () => {
    expect(bulkActionsFor('trash', [], false, false, true)).toEqual([])
  })

  it('bulkWorkFor("purge") fans out purgeDocument by id and carries retryable', async () => {
    const purge = vi.fn(async (id: string) =>
      id === 'b'
        ? { ok: false as const, error: 'server_error', retryable: true }
        : id === 'c'
          ? { ok: false as const, error: 'document_not_in_trash' }
          : { ok: true as const, value: { id } },
    )
    setBridge({ uniworkPurgeDocument: purge })
    const work = bulkWorkFor('purge', 'trash')
    expect(await work(trashed('a'))).toEqual({ ok: true })
    expect(await work(trashed('b'))).toEqual({ ok: false, error: 'server_error', retryable: true })
    expect(await work(trashed('c'))).toEqual({ ok: false, error: 'document_not_in_trash' })
    expect(purge.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'c'])
  })

  it('a throttled purge is retried once through runBulk, a refusal is not', async () => {
    const calls: Record<string, number> = {}
    const purge = vi.fn(async (id: string) => {
      calls[id] = (calls[id] ?? 0) + 1
      if (id === 'a') {
        return calls[id] === 1
          ? { ok: false as const, error: 'server_error', retryable: true }
          : { ok: true as const, value: { id } }
      }
      return { ok: false as const, error: 'forbidden' }
    })
    setBridge({ uniworkPurgeDocument: purge })
    const result = await runBulk([trashed('a'), trashed('b')], bulkWorkFor('purge', 'trash'), {
      sleep: noSleep,
    })
    expect(calls).toEqual({ a: 2, b: 1 })
    expect(result.ok).toEqual(['a'])
    expect(result.failed).toEqual([{ id: 'b', error: 'forbidden' }])
  })

  it('a shell without the call answers a failure per row, never throws', async () => {
    setBridge({})
    expect(await bulkWorkFor('purge', 'trash')(trashed('a'))).toMatchObject({ ok: false })
  })

  describe('bulkSummary', () => {
    const t = ((key: string, vars?: Record<string, unknown>) =>
      `${key}:${JSON.stringify(vars ?? {})}`) as never
    it('all ok: the done sentence with ok/total and an ok tone', () => {
      const { message, tone } = bulkSummary(
        'purge',
        { total: 3, ok: ['a', 'b', 'c'], failed: [] },
        t,
      )
      expect(tone).toBe('ok')
      expect(message).toBe('dlBulkDonePurge:{"ok":3,"total":3}')
    })

    it('partial failure: the counts plus the commonest reason', () => {
      const { message, tone } = bulkSummary(
        'purge',
        {
          total: 5,
          ok: ['a', 'b'],
          failed: [
            { id: 'c', error: 'document_not_in_trash' },
            { id: 'd', error: 'forbidden' },
            { id: 'e', error: 'forbidden' },
          ],
        },
        t,
      )
      expect(tone).toBe('error')
      expect(message).toContain('dlBulkDonePurge:{"ok":2,"total":5}')
      expect(message).toContain('uwErrForbidden')
    })

    it('names the purge refusals with their own sentence', () => {
      const { message } = bulkSummary(
        'purge',
        { total: 1, ok: [], failed: [{ id: 'a', error: 'folder_too_large' }] },
        t,
      )
      expect(message).toContain('uwErrFolderTooLarge')
    })
  })
})
