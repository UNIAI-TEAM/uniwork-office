import type { IpcMain } from 'electron'
import {
  ASKUNI_MAX_PROPOSALS,
  ASKUNI_V2_CHANNELS,
  asAskUniWriteMode,
  type AskUniModeResult,
  type AskUniProposal,
  type AskUniProposalResult,
} from '../../shared/askuni-api'
import { UniworkDocError } from '../uniwork-docs/errors'
import type { AskUniProposalClient, AskUniRowCommand } from './proposal-client'
import { proposalsOf } from './proposal-parse'

/**
 * UNI-3062: the service behind `uniwork:askuni:{proposal-*,mode-set}`. The renderer sends ids and
 * the person's choices; each is checked here before the network. Nothing is ever sent twice on its
 * own: a second press while a row's command runs gets the first one's answer, a lost answer is
 * `unknown_outcome` and only the rows are read again. An answer that arrives after a sign-out or an
 * account / organization switch carries nothing.
 */

export interface AskUniProposalServiceDeps {
  isSignedIn(): boolean
  /** account + org */
  scopeKey(): string | null
  client: AskUniProposalClient
}

export interface AskUniProposalService {
  apply(input: unknown): Promise<AskUniProposalResult>
  reject(input: unknown): Promise<AskUniProposalResult>
  undo(input: unknown): Promise<AskUniProposalResult>
  edit(input: unknown): Promise<AskUniProposalResult>
  applyMany(input: unknown): Promise<AskUniProposalResult>
  undoMany(input: unknown): Promise<AskUniProposalResult>
  setMode(input: unknown): Promise<AskUniModeResult>
}

const ID = /^[A-Za-z0-9_-]{1,128}$/
const UPDATED_AT = /^[0-9T:.+Z-]{10,40}$/
const ARGUMENT = /^[a-z_]{1,64}$/
const MAX_CHANGES = 20
const MAX_CHANGE_TEXT = 20_000

const BAD: AskUniProposalResult = { ok: false, error: 'error', rows: [] }
const GONE: AskUniProposalResult = { ok: false, error: 'cancelled', rows: [] }
const BUSY: AskUniProposalResult = { ok: false, error: 'busy', rows: [] }

const record = (input: unknown): Record<string, unknown> | null =>
  input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : null
const idOf = (value: unknown): string | null =>
  typeof value === 'string' && ID.test(value) ? value : null
const versionOf = (value: unknown): string | null =>
  typeof value === 'string' && UPDATED_AT.test(value) ? value : null

/**
 * The code of a failed command. A refusal the server worded keeps its code. Anything that leaves
 * open whether the command ran (no answer, an unreadable one, a bare server failure) is
 * `unknown_outcome`.
 */
function codeOf(error: unknown): string {
  if (!(error instanceof UniworkDocError)) return 'unknown_outcome'
  if (error.code === 'not_signed_in' || error.code === 'session_expired') return 'signed_out'
  const { serverCode, status } = error
  if (serverCode && /^[a-z0-9_]{1,64}$/.test(serverCode)) return serverCode
  return status !== undefined && status < 500 ? 'error' : 'unknown_outcome'
}

function changesOf(raw: unknown): Record<string, string | null> | null {
  const changes = record(raw)
  if (!changes) return null
  const entries = Object.entries(changes)
  if (entries.length < 1 || entries.length > MAX_CHANGES) return null
  const bad = entries.some(
    ([key, value]) =>
      !ARGUMENT.test(key) ||
      !(value === null || (typeof value === 'string' && value.length <= MAX_CHANGE_TEXT)),
  )
  return bad ? null : (changes as Record<string, string | null>)
}

export function createAskUniProposalService(
  deps: AskUniProposalServiceDeps,
): AskUniProposalService {
  /** the commands in flight, by account and by each row and answer they hold: one press, one request */
  const running = new Map<string, { command: string; result: Promise<AskUniProposalResult> }>()

  /**
   * `keys` are what the command holds (a row; for a batch the answer and every chosen row),
   * `command` all of what it sends: the same press again shares the answer, a different one that
   * touches any of them while it runs is refused unsent.
   */
  function once(
    keys: string[],
    command: unknown,
    call: (stale: () => boolean) => Promise<AskUniProposalResult>,
  ): Promise<AskUniProposalResult> {
    if (!deps.isSignedIn()) return Promise.resolve({ ok: false, error: 'signed_out', rows: [] })
    const scope = deps.scopeKey()
    const scoped = keys.map((key) => `${scope}/${key}`)
    const sends = JSON.stringify(command)
    const current = scoped.map((key) => running.get(key)).find((entry) => entry !== undefined)
    if (current) return current.command === sends ? current.result : Promise.resolve(BUSY)
    const stale = () => !deps.isSignedIn() || deps.scopeKey() !== scope
    const started = call(stale)
      .then((result) => (stale() ? GONE : result))
      .finally(() => {
        for (const key of scoped) running.delete(key)
      })
    for (const key of scoped) running.set(key, { command: sends, result: started })
    return started
  }

  /**
   * What a failed command leaves: its code and the rows, those the refusal carried or else read
   * again. Never the command again.
   */
  async function failed(
    error: unknown,
    conversationId: string,
    messageId: string,
  ): Promise<AskUniProposalResult> {
    const carried = error instanceof UniworkDocError ? proposalsOf(error.proposalRows) : []
    const rows =
      carried.length > 0
        ? carried
        : await deps.client.rows(conversationId, messageId).catch(() => null)
    return { ok: false, error: codeOf(error), rows: rows ?? [] }
  }

  async function onRow(
    input: unknown,
    commandOf: (r: Record<string, unknown>) => AskUniRowCommand | null,
  ): Promise<AskUniProposalResult> {
    const r = record(input)
    const conversationId = idOf(r?.conversationId)
    const messageId = idOf(r?.messageId)
    const proposalId = idOf(r?.proposalId)
    const command = r ? commandOf(r) : null
    if (!conversationId || !messageId || !proposalId || !command) return BAD
    return once([proposalId], command, async (stale) => {
      try {
        return { ok: true, rows: [await deps.client.command(proposalId, command)] }
      } catch (error) {
        // another account: nothing of the earlier one is read
        return stale() ? GONE : failed(error, conversationId, messageId)
      }
    })
  }

  const decide = (action: 'apply' | 'reject') => (input: unknown) =>
    onRow(input, (r) => {
      const seenUpdatedAt = versionOf(r.seenUpdatedAt)
      return seenUpdatedAt ? { action, seenUpdatedAt } : null
    })

  // mode saves go one after another, so the one pressed last is the one the server ends with
  let modeSaves: Promise<unknown> = Promise.resolve()

  return {
    apply: decide('apply'),
    reject: decide('reject'),
    undo: (input) => onRow(input, () => ({ action: 'undo' })),
    edit: (input) =>
      onRow(input, (r) => {
        const changes = changesOf(r.changes)
        return changes ? { action: 'edit', changes } : null
      }),

    async applyMany(input) {
      const r = record(input)
      const conversationId = idOf(r?.conversationId)
      const messageId = idOf(r?.messageId)
      if (!r || !conversationId || !messageId) return BAD
      if (!Array.isArray(r.ids) || !Array.isArray(r.shown)) return BAD
      if (r.shown.length > ASKUNI_MAX_PROPOSALS || r.ids.length > r.shown.length) return BAD
      const shown = new Map<string, string>()
      for (const entry of r.shown) {
        const id = idOf(record(entry)?.id)
        const updatedAt = versionOf(record(entry)?.updatedAt)
        if (!id || !updatedAt) return BAD
        shown.set(id, updatedAt)
      }
      const ids = r.ids.map(idOf)
      if (ids.length < 1 || ids.some((id) => !id || !shown.has(id))) return BAD
      const chosen = ids as string[]
      if (new Set(chosen).size !== chosen.length) return BAD

      // approving a plan also rejects the rows left out: every row shown is held
      return once([messageId, ...shown.keys()], [chosen, [...shown]], async (stale) => {
        // the route takes ids only, so the rows are read again right before the press is sent: a
        // row changed, added or gone since the card showed them stops everything
        let now: AskUniProposal[] | null
        try {
          now = await deps.client.rows(conversationId, messageId)
        } catch (error) {
          const code = codeOf(error)
          // nothing was sent, so the outcome is not unknown
          return { ok: false, error: code === 'unknown_outcome' ? 'error' : code, rows: [] }
        }
        if (stale()) return GONE
        if (!now) return { ok: false, error: 'not_found', rows: [] }
        const same = now.length === shown.size && now.every((p) => shown.get(p.id) === p.updatedAt)
        if (!same) return { ok: false, error: 'proposal_changed', rows: now }
        // level 3 and device rows are pressed one by one, whatever the renderer asked
        const single = now.some(
          (p) => chosen.includes(p.id) && (p.level === 'l3' || p.preview.device),
        )
        if (single) return { ok: false, error: 'proposal_single_only', rows: now }
        try {
          return { ok: true, rows: await deps.client.applyMany(conversationId, messageId, chosen) }
        } catch (error) {
          return stale() ? GONE : failed(error, conversationId, messageId)
        }
      })
    },

    async undoMany(input) {
      const r = record(input)
      const conversationId = idOf(r?.conversationId)
      const messageId = idOf(r?.messageId)
      if (!r || !conversationId || !messageId || !Array.isArray(r.ids)) return BAD
      const ids = r.ids.map(idOf)
      if (ids.length < 1 || ids.length > ASKUNI_MAX_PROPOSALS || ids.some((id) => !id)) return BAD
      const chosen = ids as string[]
      if (new Set(chosen).size !== chosen.length) return BAD

      // one row after another, as each would be undone alone: a refusal does not stop the rest,
      // another account or organization does
      return once([messageId, ...chosen], ['undo', chosen], async (stale) => {
        const rows = new Map<string, AskUniProposal>()
        const refused: { id: string; code: string }[] = []
        for (const id of chosen) {
          if (stale()) return GONE
          try {
            const row = await deps.client.command(id, { action: 'undo' })
            rows.set(row.id, row)
          } catch (error) {
            if (stale()) return GONE
            const result = await failed(error, conversationId, messageId)
            for (const row of result.rows) rows.set(row.id, row)
            refused.push({ id, code: codeOf(error) })
          }
        }
        return refused.length > 0
          ? { ok: false, error: refused[0]!.code, rows: [...rows.values()], refused }
          : { ok: true, rows: [...rows.values()] }
      })
    },

    async setMode(input) {
      const mode = asAskUniWriteMode(record(input)?.mode)
      if (!mode) return { ok: false, error: 'error' }
      if (!deps.isSignedIn()) return { ok: false, error: 'signed_out' }
      const scope = deps.scopeKey()
      const stale = () => !deps.isSignedIn() || deps.scopeKey() !== scope
      const save = async (): Promise<AskUniModeResult> => {
        // pressed under another account or organization while it waited: it is not sent
        if (stale()) return { ok: false, error: 'cancelled' }
        try {
          const saved = await deps.client.setMode(mode)
          return stale() ? { ok: false, error: 'cancelled' } : { ok: true, mode: saved }
        } catch (error) {
          return { ok: false, error: codeOf(error) }
        }
      }
      const result = modeSaves.then(save)
      modeSaves = result
      return result
    },
  }
}

/** Registered on the guarded ipc object (UNI-2073, policy `shell`): the guard refuses every other sender first. */
export function registerAskUniProposalIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  service: AskUniProposalService,
): void {
  const channels = ASKUNI_V2_CHANNELS
  ipcMain.handle(channels.proposalApply, (_event, input: unknown) => service.apply(input))
  ipcMain.handle(channels.proposalReject, (_event, input: unknown) => service.reject(input))
  ipcMain.handle(channels.proposalUndo, (_event, input: unknown) => service.undo(input))
  ipcMain.handle(channels.proposalEdit, (_event, input: unknown) => service.edit(input))
  ipcMain.handle(channels.proposalApplyMany, (_event, input: unknown) => service.applyMany(input))
  ipcMain.handle(channels.proposalUndoMany, (_event, input: unknown) => service.undoMany(input))
  ipcMain.handle(channels.modeSet, (_event, input: unknown) => service.setMode(input))
}
