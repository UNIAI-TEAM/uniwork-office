import { randomUUID } from 'node:crypto'
import type { IpcMain } from 'electron'
import {
  ASKUNI_FOCUS_KINDS,
  ASKUNI_MAX_MENTIONS,
  ASKUNI_MENTION_KINDS,
  ASKUNI_V2_CHANNELS,
  asAskUniWriteMode,
  type AskUniEffort,
  type AskUniErrorCode,
  type AskUniFlags,
  type AskUniFocusKind,
  type AskUniMentionKind,
  type AskUniModel,
  type AskUniObjectRef,
  type AskUniOkResult,
  type AskUniStreamEvent,
  type AskUniStreamRequest,
  type AskUniStreamStart,
} from '../../shared/askuni-api'
import { ASKUNI_MAX_QUESTION } from './service'
import type { AskUniStreamClient, AskUniStreamPayload, AskUniStreamTerminal } from './stream-client'

/**
 * The Ask UNI v2 stream service behind `uniwork:askuni:stream*`: validates
 * what the renderer sends (a refused input never reaches the network), checks
 * the workspace like P1, runs one stream per sender and pushes its events to
 * that sender only (`uniwork:askuni:stream-event`, never a broadcast). A
 * stream ends on its terminal event, a cancel from the same sender, a newer
 * stream of that sender, the sender going away, or a sign-out / account
 * switch - and each request gets exactly one terminal event. A cancel with
 * `stop` (the person's Stop) asks the server to end the run and reads on to
 * its own terminal, since the server's run outlives a dropped connection. A
 * stopped stream that ends any other way says `unconfirmed`.
 */

/** the part of a webContents the service uses */
export interface AskUniStreamSender {
  readonly id: number
  isDestroyed(): boolean
  send(channel: string, ev: AskUniStreamEvent): void
  once(event: 'destroyed', listener: () => void): unknown
  /** the page navigating (reload) ends the run like a destroyed one */
  on(event: 'did-navigate', listener: () => void): unknown
  removeListener(event: 'destroyed' | 'did-navigate', listener: () => void): unknown
}

export interface AskUniStreamServiceDeps {
  isSignedIn(): boolean
  /** account + org; a change (sign-out, switch) cancels every stream */
  scopeKey(): string | null
  /** null when the workspace is one of the account's (P1 cached list), else the code */
  checkWorkspace(workspaceId: string): Promise<AskUniErrorCode | null>
  client: AskUniStreamClient
  newRequestId?(): string
  /** how often a running stream checks the scope (default 1 s) */
  scopeCheckMs?: number
}

export interface AskUniStreamService {
  start(sender: AskUniStreamSender, input: unknown): Promise<AskUniStreamStart>
  cancel(sender: AskUniStreamSender, input: unknown): AskUniOkResult
  /** cancels every running stream (sign-out) */
  abortAll(): void
  /** running streams (tests) */
  active(): number
}

const ID = /^[A-Za-z0-9_-]{1,128}$/
const FOCUS: ReadonlySet<string> = new Set(ASKUNI_FOCUS_KINDS)
const MENTION: ReadonlySet<string> = new Set(ASKUNI_MENTION_KINDS)
const MODELS: ReadonlySet<string> = new Set<AskUniModel>(['', 'haiku', 'sonnet', 'opus'])
const EFFORTS: ReadonlySet<string> = new Set<AskUniEffort>(['low', 'medium', 'high'])

function refOf<K extends string>(
  raw: unknown,
  kinds: ReadonlySet<string>,
): AskUniObjectRef<K> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { kind, id } = raw as Record<string, unknown>
  if (typeof kind !== 'string' || !kinds.has(kind)) return null
  if (typeof id !== 'string' || !ID.test(id)) return null
  return { kind: kind as K, id }
}

/** P1's rules (question, locale, ids) plus focus, mentions, model and effort; only contract fields survive */
export function parseStreamRequest(input: unknown): AskUniStreamRequest | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const r = input as Record<string, unknown>
  if (typeof r.question !== 'string') return null
  const question = r.question.trim()
  if (question.length < 1 || question.length > ASKUNI_MAX_QUESTION) return null
  if (r.locale !== 'vi' && r.locale !== 'en') return null
  if (typeof r.workspaceId !== 'string' || !ID.test(r.workspaceId)) return null
  const req: AskUniStreamRequest = { workspaceId: r.workspaceId, question, locale: r.locale }
  if (r.conversationId !== undefined) {
    if (typeof r.conversationId !== 'string' || !ID.test(r.conversationId)) return null
    req.conversationId = r.conversationId
  }
  if (r.focus !== undefined) {
    const focus = refOf<AskUniFocusKind>(r.focus, FOCUS)
    if (!focus) return null
    req.focus = focus
  }
  if (r.mentions !== undefined) {
    if (!Array.isArray(r.mentions) || r.mentions.length > ASKUNI_MAX_MENTIONS) return null
    const mentions = r.mentions.map((m) => refOf<AskUniMentionKind>(m, MENTION))
    if (mentions.some((m) => m === null)) return null
    req.mentions = mentions as AskUniObjectRef<AskUniMentionKind>[]
  }
  if (r.model !== undefined) {
    if (typeof r.model !== 'string' || !MODELS.has(r.model)) return null
    req.model = r.model as AskUniModel
  }
  if (r.effort !== undefined) {
    if (typeof r.effort !== 'string' || !EFFORTS.has(r.effort)) return null
    req.effort = r.effort as AskUniEffort
  }
  if (r.mode !== undefined) {
    const mode = asAskUniWriteMode(r.mode)
    if (!mode) return null
    req.mode = mode
  }
  return req
}

interface Running {
  requestId: string
  sender: AskUniStreamSender
  scope: string | null
  controller: AbortController
  /** set once the terminal is decided; nothing is sent after it */
  ended: boolean
  workspaceId: string
  /** the client is reading: from here the server may hold a run */
  reading: boolean
  /** named by the `run` event; '' until then */
  runId: string
  stopAsked: boolean
  /** the terminal is the server's own */
  serverEnded: boolean
  unwatch(): void
}

export function createAskUniStreamService(deps: AskUniStreamServiceDeps): AskUniStreamService {
  const newId = deps.newRequestId ?? randomUUID
  const scopeCheckMs = deps.scopeCheckMs ?? 1_000
  const running = new Map<string, Running>()
  let scopeTimer: ReturnType<typeof setInterval> | undefined

  const deliver = (run: Running, ev: AskUniStreamPayload) => {
    if (run.ended || run.sender.isDestroyed()) return
    run.sender.send(ASKUNI_V2_CHANNELS.streamEvent, {
      ...ev,
      requestId: run.requestId,
    } as AskUniStreamEvent)
  }

  /** the request's one terminal: sent (when the sender is still there), then forgotten */
  const finish = (run: Running, terminal: AskUniStreamTerminal, quiet = false) => {
    if (run.ended) return
    if (!quiet) deliver(run, terminal)
    run.ended = true
    run.unwatch()
    if (running.get(run.requestId) === run) running.delete(run.requestId)
    if (running.size === 0 && scopeTimer) {
      clearInterval(scopeTimer)
      scopeTimer = undefined
    }
  }

  /** `unconfirmed`: a Stop was asked and the server's run may go on */
  const cancelRun = (run: Running, unconfirmed = false) => {
    run.controller.abort()
    finish(run, { type: 'error', code: 'cancelled', ...(unconfirmed ? { unconfirmed } : {}) })
  }

  /** the server refused or cannot be named the run: dropping the connection is what is left */
  const stopRun = (run: Running) => {
    void deps.client.stop(run.workspaceId, run.runId).then(
      (taken) => {
        if (!taken) cancelRun(run, true)
      },
      () => cancelRun(run, true),
    )
  }

  const scopeChanged = (run: Running) => !deps.isSignedIn() || deps.scopeKey() !== run.scope

  /**
   * the client's terminal, unless the run was cancelled or the account / org
   * changed before the next scope tick: then it is `cancelled`, so the old
   * account's answer is never pushed after a sign-out or switch
   */
  const settle = (run: Running, terminal: AskUniStreamTerminal) => {
    if (scopeChanged(run)) run.controller.abort()
    if (run.controller.signal.aborted) return finish(run, { type: 'error', code: 'cancelled' })
    const unheard = run.stopAsked && !run.serverEnded && terminal.type === 'error'
    finish(run, unheard ? { ...terminal, unconfirmed: true } : terminal)
  }

  const checkScopes = () => {
    for (const run of [...running.values()]) if (scopeChanged(run)) cancelRun(run)
  }

  return {
    async start(sender, input) {
      const req = parseStreamRequest(input)
      if (!req) return { ok: false, error: 'error' }
      if (!deps.isSignedIn()) return { ok: false, error: 'signed_out' }
      const scope = deps.scopeKey()
      const refused = await deps.checkWorkspace(req.workspaceId)
      if (refused) return { ok: false, error: refused }
      if (sender.isDestroyed()) return { ok: false, error: 'error' }
      if (deps.scopeKey() !== scope) return { ok: false, error: 'cancelled' }

      // one stream per sender: the older one ends as cancelled
      for (const run of [...running.values()]) {
        if (run.sender.id === sender.id) cancelRun(run)
      }

      const controller = new AbortController()
      const onDestroyed = () => {
        controller.abort()
        finish(run, { type: 'error', code: 'cancelled' })
      }
      // a reloaded page has no listener for this request any more: the run just ends
      const onNavigate = () => {
        controller.abort()
        finish(run, { type: 'error', code: 'cancelled' }, true)
      }
      const run: Running = {
        requestId: newId(),
        sender,
        scope,
        controller,
        ended: false,
        workspaceId: req.workspaceId,
        reading: false,
        runId: '',
        stopAsked: false,
        serverEnded: false,
        unwatch: () => {
          sender.removeListener('destroyed', onDestroyed)
          sender.removeListener('did-navigate', onNavigate)
        },
      }
      sender.once('destroyed', onDestroyed)
      sender.on('did-navigate', onNavigate)
      running.set(run.requestId, run)
      if (!scopeTimer) {
        scopeTimer = setInterval(checkScopes, scopeCheckMs)
        scopeTimer.unref?.()
      }

      // starts after this reply is on its way, so the requestId reaches the renderer first
      setTimeout(() => {
        if (run.ended) return
        run.reading = true
        deps.client
          .stream(req, {
            signal: controller.signal,
            onEvent: (ev) => {
              if (ev.type === 'done' || ev.type === 'error') return
              if (scopeChanged(run)) return cancelRun(run)
              if (ev.type === 'run') {
                run.runId = ev.runId
                if (run.stopAsked) {
                  if (run.runId) stopRun(run)
                  else return cancelRun(run, true)
                }
              }
              deliver(run, ev)
            },
            onServerEnd: () => {
              run.serverEnded = true
            },
          })
          .then(
            (terminal) => settle(run, terminal),
            () => settle(run, { type: 'error', code: 'error' }),
          )
      }, 0)
      return { ok: true, requestId: run.requestId }
    },

    cancel(sender, input) {
      const requestId =
        input && typeof input === 'object'
          ? (input as { requestId?: unknown }).requestId
          : undefined
      if (typeof requestId !== 'string' || !requestId) return { ok: false, error: 'error' }
      const run = running.get(requestId)
      if (!run) return { ok: true }
      if (run.sender.id !== sender.id) return { ok: false, error: 'forbidden' }
      // before the client reads, the server holds nothing to stop
      if ((input as { stop?: unknown }).stop !== true || !run.reading) cancelRun(run)
      else if (!run.stopAsked) {
        run.stopAsked = true
        if (run.runId) stopRun(run)
      }
      return { ok: true }
    },

    abortAll() {
      for (const run of [...running.values()]) cancelRun(run)
    },

    active: () => running.size,
  }
}

/** the Mind flag for the signed-in scope */
export interface AskUniFlagsReader {
  flags(): Promise<AskUniFlags>
}

const FLAGS_TTL_MS = 60_000

/** reads the flag once per scope and minute (like the P1 workspace list); off when signed out or on failure */
export function createAskUniFlags(deps: {
  isSignedIn(): boolean
  scopeKey(): string | null
  /** `off` = the server says Mind is off, which hides the old pane too */
  read(): Promise<boolean | 'off'>
  now?(): number
}): AskUniFlagsReader {
  const now = deps.now ?? Date.now
  let cached: { scope: string | null; at: number; flags: AskUniFlags } | null = null
  /** scopes the server said off for, until it says otherwise: a failed read keeps them off */
  const off = new Set<string | null>()
  /** the latest read sent for each scope since sign-in: only its answer changes `off` */
  const sent = new Map<string | null, symbol>()
  return {
    async flags() {
      if (!deps.isSignedIn()) {
        cached = null
        off.clear()
        sent.clear()
        return { streamEnabled: false }
      }
      const scope = deps.scopeKey()
      if (cached && cached.scope === scope && now() - cached.at < FLAGS_TTL_MS) {
        return cached.flags
      }
      const mine = Symbol()
      sent.set(scope, mine)
      try {
        const read = await deps.read()
        const flags: AskUniFlags =
          read === 'off'
            ? { streamEnabled: false, mindOff: true }
            : { streamEnabled: read === true }
        // the answer is about the scope it was asked for, wherever the person is by now
        if (sent.get(scope) === mine) {
          if (flags.mindOff) off.add(scope)
          else off.delete(scope)
        }
        if (deps.scopeKey() === scope) cached = { scope, at: now(), flags }
        return flags
      } catch {
        return off.has(scope) ? { streamEnabled: false, mindOff: true } : { streamEnabled: false }
      }
    },
  }
}

/**
 * Registered on the guarded ipc object (UNI-2073, policy `shell`): only the shell page's main
 * frame gets here. What the guard does not do stays in the service: the run belongs to
 * `event.sender` (its events go there only, one cancel per own request).
 */
export function registerAskUniStreamIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  deps: { stream: AskUniStreamService; flags: AskUniFlagsReader },
): void {
  ipcMain.handle(ASKUNI_V2_CHANNELS.stream, (event, req: unknown) =>
    deps.stream.start(event.sender, req),
  )
  ipcMain.handle(ASKUNI_V2_CHANNELS.streamCancel, (event, req: unknown) =>
    deps.stream.cancel(event.sender, req),
  )
  ipcMain.handle(ASKUNI_V2_CHANNELS.flags, () => deps.flags.flags())
}
