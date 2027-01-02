// Bulk actions of the Documents list. The server has no many-id endpoint, so one batch is a
// client fan-out over the single-document calls (shared list rules): at most 4 at once, one
// retry when the server throttles, and the list is read again once at the end (not after every
// call). A failure never stops the batch, with one exception: `not_signed_in` (UNI-3045).
import type { StringKey, TFunc } from '../locale'
import { UNIWORK_ERROR_KEYS } from '../uniwork-docs-model'
import type { UniworkDocErrorCode, UniworkWriteOwner } from '../../../shared/home-api'
import type { DocumentsHomeDoc } from '../uniwork-home/documents-home-model'
import {
  moveDocument,
  purgeDocument,
  restoreDocument,
  shelveDocument,
  trashDocument,
  trashShelvedDocument,
  unshelveDocument,
} from '../uniwork-library-api'
import type { DocListScreen } from './columns'
import { buildRowMenu, type RowMenuActionId } from './row-menu'

export const BULK_CONCURRENCY = 4
/** pause before the single retry of a throttled call */
const RETRY_DELAY_MS = 1000

/** the row-menu actions a batch can run on many rows */
export type BulkActionId = Extract<
  RowMenuActionId,
  'share' | 'move' | 'restore' | 'unshelve' | 'download' | 'shelve' | 'trash' | 'purge'
>

/**
 * the ones that fan out over single-document calls here; Chia sẻ opens its own dialog and runs the
 * bridge's bulk, Tải xuống plans one file or one zip (uniwork-zip-download). Di chuyển fans out too,
 * but only after the folder picker chose its one target (`bulkWorkFor`'s third argument).
 */
export type BulkWorkActionId = Exclude<BulkActionId, 'share' | 'download'>

// Rules board §3 order: Chia sẻ first (the web's bar), Di chuyển next, the keep actions with Tải xuống
// before the archive entry (live: Share · Move · Download · Archive · Trash; shelf: Unarchive ·
// Download · Trash), the delete entry last (trash: Restore · Delete forever, UNI-2078)
const BULK_ORDER: readonly BulkActionId[] = [
  'share',
  'move',
  'restore',
  'unshelve',
  'download',
  'shelve',
  'trash',
  'purge',
]

/** `retryable`: main marked the failure a throttle (429 / 503); nothing else is worth a second call */
export type BulkWorkResult = { ok: true } | { ok: false; error: string; retryable?: boolean }

export interface BulkResult {
  total: number
  /** ids that went through, in input order */
  ok: string[]
  failed: Array<{ id: string; error: string }>
  /** UNI-3045: how many were never sent, because the batch stopped; absent when none */
  unsent?: number
}

export interface BulkOptions {
  concurrency?: number
  /** the pause before the retry; tests pass a no-op */
  sleep?: (ms: number) => Promise<void>
}

/**
 * main maps the server's 429 (and 503) to server_error and marks it `retryable`
 * (uniwork-docs/service.ts); a rate_limited code is accepted too, should the bridge ever carry
 * it. Any other server_error may already have been applied: a second call would answer
 * conflict / not_found and count the item as failed although it went through.
 */
function isThrottled(outcome: { error: string; retryable?: boolean }): boolean {
  return outcome.error === 'rate_limited' || outcome.retryable === true
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function attempt<T>(
  item: T,
  work: (item: T) => Promise<BulkWorkResult>,
): Promise<BulkWorkResult> {
  try {
    return await work(item)
  } catch {
    return { ok: false, error: 'network' }
  }
}

/**
 * run `work` over `items`, at most `concurrency` at once; never rejects. It stops early only on
 * `not_signed_in`: the batch is no longer the signed-in person's, and the rest is not sent.
 */
export async function runBulk<T extends { id: string }>(
  items: readonly T[],
  work: (item: T) => Promise<BulkWorkResult>,
  options: BulkOptions = {},
): Promise<BulkResult> {
  const sleep = options.sleep ?? wait
  const outcomes: (BulkWorkResult | undefined)[] = new Array(items.length)
  let next = 0
  let ended = false
  const lane = async () => {
    while (next < items.length && !ended) {
      const index = next++
      const item = items[index]!
      let outcome = await attempt(item, work)
      if (!outcome.ok && isThrottled(outcome)) {
        // it was sent: this stays its outcome if another lane is refused during the pause
        outcomes[index] = outcome
        await sleep(RETRY_DELAY_MS)
        if (ended) return
        outcome = await attempt(item, work)
      }
      outcomes[index] = outcome
      if (!outcome.ok && outcome.error === 'not_signed_in') ended = true
    }
  }
  const lanes = Math.min(options.concurrency ?? BULK_CONCURRENCY, items.length)
  await Promise.all(Array.from({ length: lanes }, lane))

  const result: BulkResult = { total: items.length, ok: [], failed: [] }
  items.forEach((item, index) => {
    const outcome = outcomes[index]
    if (!outcome) result.unsent = (result.unsent ?? 0) + 1
    else if (outcome.ok) result.ok.push(item.id)
    else result.failed.push({ id: item.id, error: outcome.error })
  })
  return result
}

/** one batch: fan out, then read the list again once whatever the outcome */
export async function runBulkAction<T extends { id: string }>(
  input: {
    docs: readonly T[]
    work: (item: T) => Promise<BulkWorkResult>
    refresh: () => void
  } & BulkOptions,
): Promise<BulkResult> {
  const { docs, work, refresh, ...options } = input
  const result = await runBulk(docs, work, options)
  refresh()
  return result
}

/**
 * Whether the Share dialog would let the viewer change this row's access: the row menu opens it
 * for any reader, but only a manager (or an administering admin) gets its write half, and a
 * shelved document gives access away only (the web's `canShareWrite`).
 */
function canShareWrite(doc: DocumentsHomeDoc): boolean {
  return (doc.myLevel === 'manage' || doc.adminScope === true) && !doc.shelvedAt
}

const stubRun: Partial<Record<RowMenuActionId, () => void>> = Object.fromEntries(
  BULK_ORDER.map((id) => [id, () => {}]),
)

/** whether this row takes the action: its own menu offers it (and Chia sẻ would let it change) */
function rowTakes(screen: DocListScreen, doc: DocumentsHomeDoc, id: BulkActionId): boolean {
  if (id === 'share' && !canShareWrite(doc)) return false
  return buildRowMenu({
    screen,
    doc,
    run: stubRun,
    offlineLabel: null,
    label: (key) => key,
  }).some((item) => item.id === id)
}

/** the rows one action runs on, and the ones it leaves out unsent (web bulkPlans) */
export function bulkRowsFor(
  action: BulkActionId,
  screen: DocListScreen,
  docs: readonly DocumentsHomeDoc[],
): { docs: DocumentsHomeDoc[]; skipped: DocumentsHomeDoc[] } {
  const takes: DocumentsHomeDoc[] = []
  const skipped: DocumentsHomeDoc[] = []
  for (const doc of docs) (rowTakes(screen, doc, action) ? takes : skipped).push(doc)
  return { docs: takes, skipped }
}

/** a batch's counts with the rows it left out: "3/5", the rest refused */
export function withSkipped(result: BulkResult, skipped: readonly { id: string }[]): BulkResult {
  return {
    ...result,
    total: result.total + skipped.length,
    failed: [...result.failed, ...skipped.map((doc) => ({ id: doc.id, error: 'forbidden' }))],
  }
}

/**
 * The actions of the bulk bar, as the web's: each one the shell can run and at least one selected
 * row allows (its own menu's entry, so the permissions are never a second copy). A row an action
 * does not apply to is left out of that batch and counted. Chia sẻ needs the Share bridge
 * (`canShare`), Tải xuống the zip bridge (`canDownload`), Xóa vĩnh viễn the purge call
 * (`canPurge`): never a dead button.
 */
export function bulkActionsFor(
  screen: DocListScreen,
  docs: readonly DocumentsHomeDoc[],
  canShare = false,
  canDownload = false,
  canPurge = false,
): BulkActionId[] {
  const shellCan: Partial<Record<BulkActionId, boolean>> = {
    share: canShare,
    download: canDownload,
    purge: canPurge,
  }
  return BULK_ORDER.filter(
    (id) => (shellCan[id] ?? true) && docs.some((doc) => rowTakes(screen, doc, id)),
  )
}

/**
 * the single-document call one batch item runs: the same calls the row menu uses. `move` is what a
 * Di chuyển batch needs: the folder it moves into (null = the workspace root) and who its picker
 * opened for; no other action reads it.
 */
export function bulkWorkFor(
  action: BulkWorkActionId,
  screen: DocListScreen,
  move?: { parentId: string | null; owner: UniworkWriteOwner },
): (doc: DocumentsHomeDoc) => Promise<BulkWorkResult> {
  const call = (doc: DocumentsHomeDoc) => {
    switch (action) {
      case 'move':
        // a batch made without its picker names nobody, which main refuses
        return moveDocument({
          documentId: doc.id,
          parentId: move?.parentId ?? null,
          accountId: move?.owner.accountId ?? '',
          organizationId: move?.owner.organizationId ?? '',
        })
      case 'shelve':
        return shelveDocument(doc.id)
      case 'unshelve':
        return unshelveDocument(doc.id)
      case 'restore':
        return restoreDocument(doc.id)
      case 'purge':
        return purgeDocument(doc.id)
      case 'trash':
        // a shelved row has its own trash call; every other screen archives (a folder or a page
        // through the kind-agnostic call, since the archive call is file-only)
        return screen === 'shelved' ? trashShelvedDocument(doc.id) : trashDocument(doc)
    }
  }
  return async (doc) => {
    const res = await call(doc)
    return res.ok
      ? { ok: true }
      : { ok: false, error: res.error, ...(res.retryable ? { retryable: true } : {}) }
  }
}

const DONE_KEYS: Record<BulkWorkActionId, StringKey> = {
  move: 'dlBulkDoneMove',
  shelve: 'dlBulkDoneShelve',
  unshelve: 'dlBulkDoneUnshelve',
  restore: 'dlBulkDoneRestore',
  trash: 'dlBulkDoneTrash',
  purge: 'dlBulkDonePurge',
}

/** the toast of a finished batch: "3/5" counts, plus what was not sent or the commonest reason */
export function bulkSummary(
  action: BulkWorkActionId,
  result: BulkResult,
  t: TFunc,
): { message: string; tone: 'ok' | 'error' } {
  const done = t(DONE_KEYS[action], { ok: result.ok.length, total: result.total })
  if (result.unsent) {
    return { message: `${done}. ${t('uwNotSent', { count: result.unsent })}`, tone: 'error' }
  }
  if (result.failed.length === 0) return { message: done, tone: 'ok' }
  const counts = new Map<string, number>()
  for (const { error } of result.failed) counts.set(error, (counts.get(error) ?? 0) + 1)
  const [reason] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!
  const key = UNIWORK_ERROR_KEYS[reason as UniworkDocErrorCode] ?? 'uwDocActionFailed'
  return { message: `${done}. ${t(key)}`, tone: 'error' }
}
