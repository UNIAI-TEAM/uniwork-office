import { randomUUID } from 'node:crypto'
import type { IpcMain } from 'electron'
import {
  MIND_DOC_CHANNELS,
  streaming,
  type MindDocAttach,
  type MindDocResponse,
  type MindDocStreamEvent,
} from '@genoffice/ai-provider/askuni'
import type { MindDocumentWire } from './mind-document-client'

/**
 * The document Mind of an editor (`uniwork:askuni-doc:mind-*`, ADR 0114). What a view may reach is
 * decided here and nowhere in the renderer:
 *
 * - the document is the one the view's own shown path is bound to for the signed-in account; no
 *   request names a document or a workspace, and an id in a body is not read;
 * - only the routes of `parseMindCall` exist, with ids that cannot leave their path segment, and
 *   of each body only the fields of that route go out;
 * - a view holds a grant of {account, file}. Every call carries it and is refused once the account
 *   or the file is another, also when that happens during a renewal of the sign-in or a stream;
 * - events go to the asking view only.
 */

/** the part of an editor webContents the service uses */
export interface MindDocSender {
  readonly id: number
  isDestroyed(): boolean
  send(channel: string, ev: MindDocStreamEvent): void
  once(event: 'destroyed', listener: () => void): unknown
  on(event: 'did-navigate', listener: () => void): unknown
  removeListener(event: 'destroyed' | 'did-navigate', listener: () => void): unknown
}

export type MindCallKind =
  | 'panel'
  | 'messages'
  | 'conversations'
  | 'start'
  | 'events'
  | 'results'
  | 'stop'
  | 'place'
  | 'mode'
  | 'image'

/** one route under a file's mind mount, as the editor asked for it */
export interface MindCall {
  kind: MindCallKind
  method: 'GET' | 'POST' | 'PUT'
  /** `turns`, `turns/<id>/results`, ''; without its query */
  path: string
  /** '' or `?key=value`, checked */
  query: string
  /** the allowed fields of the body, and no other */
  body?: Record<string, unknown>
}

/** the file a view's panel is of */
export interface MindTarget {
  /** another value is another file */
  readonly key: string
  /** the call as it goes to the server */
  outgoing(call: MindCall): { route: string; body?: string }
  /** sees a server answer before the editor does */
  incoming?(call: MindCall, answer: { status: number; body: string }): void
  /** why the panel may not open on this server; null when it may */
  refusal(): Promise<string | null>
}

export interface MindDocumentServiceDeps {
  isSignedIn(): boolean
  /** deployment + account; a change ends every grant and stream */
  account(): string | null
  /** the file of the view as it is shown now, or the code it is refused with */
  target(sender: { id: number }): MindTarget | { code: string }
  wire: MindDocumentWire
  newGrant?(): string
  scopeCheckMs?: number
}

export interface MindDocumentService {
  attach(sender: MindDocSender): Promise<MindDocAttach>
  request(sender: MindDocSender, input: unknown): Promise<MindDocResponse>
  stream(sender: MindDocSender, input: unknown): void
  cancel(sender: MindDocSender, input: unknown): void
  /** running streams (tests) */
  active(): number
}

const ID = '[A-Za-z0-9_-]{1,128}'
const GRANT = /^[A-Za-z0-9_-]{1,64}$/
/** grants and streams one view may hold at once: a panel holds one of each */
const MAX_GRANTS = 8
const MAX_STREAMS = 4
/** the server's own caps are far under this (context 256 KiB, a step 256 KiB) */
const MAX_BODY_CHARS = 2_000_000

const ROUTES: readonly {
  kind: MindCallKind
  method: MindCall['method']
  path: RegExp
  query?: RegExp
  fields?: readonly string[]
}[] = [
  { kind: 'panel', method: 'GET', path: /^$/ },
  { kind: 'messages', method: 'GET', path: /^messages$/, query: new RegExp(`^\\?before=${ID}$`) },
  { kind: 'conversations', method: 'GET', path: /^conversations$/ },
  {
    kind: 'start',
    method: 'POST',
    path: /^turns$/,
    fields: [
      'request_key',
      'question',
      'run_pending',
      'new_conversation',
      'context',
      'tools',
      'place_key',
      'place_epoch',
      'model',
      'effort',
      'locale',
      'file_names',
      'skills',
    ],
  },
  {
    kind: 'events',
    method: 'GET',
    path: new RegExp(`^turns/${ID}/events$`),
    query: /^\?segment=\d{1,9}$/,
  },
  {
    kind: 'results',
    method: 'POST',
    path: new RegExp(`^turns/${ID}/results$`),
    fields: ['step', 'results'],
  },
  { kind: 'stop', method: 'POST', path: new RegExp(`^turns/${ID}/stop$`) },
  {
    kind: 'place',
    method: 'POST',
    path: /^place$/,
    fields: ['action', 'conversation_id', 'place_key', 'epoch', 'to_dock'],
  },
  { kind: 'mode', method: 'PUT', path: /^mode$/, fields: ['mode'] },
  { kind: 'image', method: 'GET', path: new RegExp(`^images/${ID}$`) },
]

const record = (input: unknown): Record<string, unknown> | null =>
  input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : null

/** a route the editor may ask for, with its body cut down to that route's fields; else null */
export function parseMindCall(method: unknown, path: unknown, body: unknown): MindCall | null {
  if (typeof path !== 'string' || path.length > 512) return null
  const at = path.indexOf('?')
  const name = at < 0 ? path : path.slice(0, at)
  const query = at < 0 ? '' : path.slice(at)
  const route = ROUTES.find((r) => r.method === method && r.path.test(name))
  if (!route || !(route.query ? route.query.test(query) : query === '')) return null
  const call: MindCall = { kind: route.kind, method: route.method, path: name, query }
  if (!route.fields) return body === undefined ? call : null
  if (typeof body !== 'string' || body.length > MAX_BODY_CHARS) return null
  let parsed: Record<string, unknown> | null
  try {
    parsed = record(JSON.parse(body))
  } catch {
    return null
  }
  if (!parsed) return null
  call.body = Object.fromEntries(
    route.fields.filter((f) => Object.hasOwn(parsed, f)).map((f) => [f, parsed[f]]),
  )
  return call
}

const INVALID: MindDocResponse = { ok: false, code: 'forbidden' }
const STALE: MindDocResponse = { ok: false, code: 'mind_turn_over' }

interface Held {
  sender: MindDocSender
  /** grant -> what it was made for */
  grants: Map<string, { account: string; key: string }>
  streams: Map<string, { controller: AbortController; grant: string }>
  /** the chat place the view's panel holds, as the server last gave it */
  place?: { account: string; target: MindTarget; key: string; epoch: number }
  forget(): void
}

export function createMindDocumentService(deps: MindDocumentServiceDeps): MindDocumentService {
  const newGrant = deps.newGrant ?? randomUUID
  const scopeCheckMs = deps.scopeCheckMs ?? 1_000
  const views = new Map<number, Held>()
  let timer: ReturnType<typeof setInterval> | undefined

  /** remember the place from a take or a started turn, forget it once the panel gives it back */
  const notePlace = (held: Held, target: MindTarget, call: MindCall, body: string): void => {
    if (call.kind !== 'place' && call.kind !== 'start') return
    if (call.body?.action === 'release') {
      delete held.place
      return
    }
    const key = call.body?.place_key
    const account = deps.account()
    let answer: Record<string, unknown> | null = null
    try {
      answer = record(JSON.parse(body))
    } catch {
      return
    }
    const epoch = answer?.epoch
    if (typeof key !== 'string' || account === null || typeof epoch !== 'number' || epoch <= 0) {
      return
    }
    held.place = { account, target, key, epoch }
  }

  /**
   * A view that closed, slept or reloaded runs no code of its own any more: its place is given
   * back from here, so that the chat can go on in the main window or another tab at once.
   */
  const giveUp = (place: NonNullable<Held['place']>): void => {
    const holds = (): boolean => deps.isSignedIn() && deps.account() === place.account
    if (!holds()) return
    const out = place.target.outgoing({
      kind: 'place',
      method: 'POST',
      path: 'place',
      query: '',
      body: { action: 'release', place_key: place.key, epoch: place.epoch },
    })
    void deps.wire.send({
      method: 'POST',
      route: out.route,
      ...(out.body !== undefined ? { body: out.body } : {}),
      holds,
    })
  }

  const drop = (held: Held): void => {
    if (held.place) giveUp(held.place)
    delete held.place
    if (views.get(held.sender.id) === held) views.delete(held.sender.id)
    held.forget()
    held.grants.clear()
    for (const stream of held.streams.values()) stream.controller.abort()
    held.streams.clear()
    settle()
  }

  const heldOf = (sender: MindDocSender): Held => {
    const existing = views.get(sender.id)
    if (existing) return existing
    const onGone = (): void => drop(held)
    const held: Held = {
      sender,
      grants: new Map(),
      streams: new Map(),
      forget: () => {
        sender.removeListener('destroyed', onGone)
        sender.removeListener('did-navigate', onGone)
      },
    }
    sender.once('destroyed', onGone)
    sender.on('did-navigate', onGone)
    views.set(sender.id, held)
    return held
  }

  /** the view's file while `grant` is still of this account and of that file, else null */
  const targetOf = (sender: MindDocSender, grant: unknown): MindTarget | null => {
    if (typeof grant !== 'string') return null
    const made = views.get(sender.id)?.grants.get(grant)
    if (!made || !deps.isSignedIn() || deps.account() !== made.account) return null
    const target = deps.target(sender)
    return 'code' in target || target.key !== made.key ? null : target
  }

  /** streams whose grant no longer holds are ended; the timer runs only while one is open */
  const watch = (): void => {
    for (const held of views.values()) {
      for (const stream of held.streams.values()) {
        if (!targetOf(held.sender, stream.grant)) stream.controller.abort()
      }
    }
  }
  const settle = (): void => {
    const open = [...views.values()].some((held) => held.streams.size > 0)
    if (open) timer ??= setInterval(watch, scopeCheckMs)
    else if (timer) {
      clearInterval(timer)
      timer = undefined
    }
  }

  const tell = (sender: MindDocSender, ev: MindDocStreamEvent): void => {
    if (!sender.isDestroyed()) sender.send(MIND_DOC_CHANNELS.event, ev)
  }

  return {
    async attach(sender) {
      if (!deps.isSignedIn()) return { ok: false, code: 'signed_out' }
      const account = deps.account()
      if (account === null) return { ok: false, code: 'signed_out' }
      const target = deps.target(sender)
      if ('code' in target) return { ok: false, code: target.code }
      const code = await target.refusal()
      if (code !== null) return { ok: false, code }
      // the account or the file may have changed while the server was asked
      const now = deps.target(sender)
      if (deps.account() !== account || 'code' in now || now.key !== target.key) {
        return { ok: false, code: 'mind_turn_over' }
      }
      const held = heldOf(sender)
      const grant = newGrant()
      held.grants.set(grant, { account, key: target.key })
      if (held.grants.size > MAX_GRANTS) held.grants.delete(held.grants.keys().next().value!)
      return { ok: true, grant, account }
    },

    async request(sender, input) {
      const r = record(input)
      if (!r) return INVALID
      const call = parseMindCall(r.method, r.path, r.body)
      if (!call || call.kind === 'events') return INVALID
      const target = targetOf(sender, r.grant)
      if (!target) return STALE
      const out = target.outgoing(call)
      const answer = await deps.wire.send({
        method: call.method,
        route: out.route,
        ...(out.body !== undefined ? { body: out.body } : {}),
        holds: () => targetOf(sender, r.grant) !== null,
      })
      // an answer for an account or a file this view has left goes nowhere
      if (!targetOf(sender, r.grant)) return STALE
      if (answer.ok) {
        target.incoming?.(call, answer)
        const held = views.get(sender.id)
        if (held && answer.status < 300) notePlace(held, target, call, answer.body)
      }
      return answer
    },

    stream(sender, input) {
      const r = record(input)
      const streamId = r?.streamId
      if (!r || typeof streamId !== 'string' || !GRANT.test(streamId)) return
      const refuse = (response: MindDocResponse): void =>
        tell(sender, { streamId, type: 'head', response })
      const call = parseMindCall('GET', r.path, undefined)
      const lastEventId = r.lastEventId
      if (
        call?.kind !== 'events' ||
        (lastEventId !== undefined &&
          (typeof lastEventId !== 'string' || !/^\d{1,18}$/.test(lastEventId)))
      ) {
        return refuse(INVALID)
      }
      const target = targetOf(sender, r.grant)
      if (!target) return refuse(STALE)
      const held = heldOf(sender)
      if (held.streams.has(streamId) || held.streams.size >= MAX_STREAMS) return refuse(INVALID)
      const grant = r.grant as string
      const controller = new AbortController()
      held.streams.set(streamId, { controller, grant })
      settle()
      let opened = false
      void deps.wire
        .follow({
          route: target.outgoing(call).route,
          lastEventId: lastEventId as string | undefined,
          signal: controller.signal,
          holds: () => targetOf(sender, grant) !== null,
          head: (response) => {
            if (controller.signal.aborted) return
            opened = streaming(response)
            refuse(response)
          },
          text: (text) => {
            if (controller.signal.aborted) return
            if (!targetOf(sender, grant)) return controller.abort()
            tell(sender, { streamId, type: 'data', text })
          },
        })
        .then(({ failed }) => {
          held.streams.delete(streamId)
          settle()
          if (controller.signal.aborted) {
            // its asker gave it up; one ended from here is followed again, and then refused
            if (!targetOf(sender, grant)) {
              if (opened) tell(sender, { streamId, type: 'end', failed: true })
              else refuse(STALE)
            }
          } else if (opened) {
            tell(sender, { streamId, type: 'end', failed })
          }
        })
    },

    cancel(sender, input) {
      const streamId = record(input)?.streamId
      if (typeof streamId !== 'string') return
      views.get(sender.id)?.streams.get(streamId)?.controller.abort()
    },

    active: () => [...views.values()].reduce((n, held) => n + held.streams.size, 0),
  }
}

/** Registered on the guarded ipc object: only a trusted editor view's main frame gets here. */
export function registerMindDocumentIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  deps: { mind: MindDocumentService },
): void {
  const { mind } = deps
  const C = MIND_DOC_CHANNELS
  ipcMain.handle(C.attach, (event) => mind.attach(event.sender))
  ipcMain.handle(C.request, (event, input: unknown) => mind.request(event.sender, input))
  ipcMain.handle(C.stream, (event, input: unknown) => mind.stream(event.sender, input))
  ipcMain.handle(C.cancel, (event, input: unknown) => mind.cancel(event.sender, input))
}
