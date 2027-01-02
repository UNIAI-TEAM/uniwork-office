/**
 * The frame's client of the document Mind (UniWork ADR 0114): the routes under
 * `/office-frame/documents/{id}/mind`, on the frame token. A refusal the server answers with its
 * code is a `MindRouteError`; anything else is a lost connection, which the controller retries.
 */
import { MindRouteError, type MindRoutes } from '../../../../packages/agent-core/src/mind-port'
import type { MindFrame, MindTurnStarted } from '../../../../packages/agent-core/src/mind-types'
import {
  asAskUniCitation,
  asAskUniMessage,
  type AskUniMessage,
} from '../../../../packages/ai-provider/src/askuni'
import type {
  MindDocumentHost,
  MindDocumentView,
  MindHostLink,
} from '../../../../packages/ui/src/mind-document/types'
import type { FramePort } from '../../../docs/bridge/frame-port'
import { documentRouteBase, frameFetch, type AiTokenSource } from './client'
import { errorBodyFields } from './errors'

export interface MindWebOptions {
  apiBase: string
  documentId: string
  tokens: AiTokenSource
  origin?: string
  fetch?: (input: string, init: RequestInit) => Promise<Response>
  link?: MindHostLink
}

type Wire = Record<string, unknown>

const isWire = (value: unknown): value is Wire =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** a stored message as the server writes it; null for one that cannot be shown */
export function mindMessage(raw: unknown): AskUniMessage | null {
  if (!isWire(raw)) return null
  // proposals are the main panel's to apply: a document's panel has no route for them
  const message = asAskUniMessage({
    ...raw,
    proposals: undefined,
    citations: [],
    createdAt: raw.created_at,
    skillNames: raw.skill_names,
    fileNames: raw.file_names,
  })
  if (!message) return null
  message.citations = list(raw.citations)
    .filter(isWire)
    .map((c) => {
      const cited = { ...c, sourceId: c.source_id, quote: str(c.quote), href: str(c.href) }
      // a kind this panel has no picture for is still a source
      return asAskUniCitation(cited) ?? asAskUniCitation({ ...cited, kind: 'other' })
    })
    .filter((c) => c !== null)
  return message
}

const messagesOf = (raw: unknown): AskUniMessage[] =>
  list(raw)
    .map(mindMessage)
    .filter((m): m is AskUniMessage => m !== null)

const olderThan = (messages: AskUniMessage[], more: unknown): { older?: string } =>
  more === true && messages[0] ? { older: messages[0].id } : {}

const CEILINGS = ['off', 'ask', 'plan', 'auto'] as const

/** what `GET …/mind` answers, as the panel reads it */
export function mindView(raw: unknown): MindDocumentView {
  if (!isWire(raw)) throw new Error('mind: unreadable panel')
  const messages = messagesOf(raw.messages)
  const conversation = isWire(raw.conversation) ? raw.conversation : null
  const pending = isWire(raw.pending) ? raw.pending : null
  const turn = isWire(raw.turn) ? raw.turn : null
  const ceiling = CEILINGS.find((c) => c === raw.ceiling)
  const mode = CEILINGS.find((c) => c === raw.mode)
  return {
    conversation: conversation
      ? { id: str(conversation.id), title: str(conversation.title) }
      : null,
    messages,
    ...olderThan(messages, raw.has_more),
    ...(pending ? { pending: { title: str(pending.title) } } : {}),
    // a turn running in the main panel is not this document's to follow or to stop
    ...(turn && turn.on_document !== true ? { busyElsewhere: true } : {}),
    ...(turn && turn.on_document === true
      ? {
          liveTurn: {
            id: str(turn.id),
            segment: typeof turn.segment === 'number' ? turn.segment : 0,
            state:
              turn.state === 'waiting_client' || turn.state === 'waiting_person'
                ? turn.state
                : 'running',
          },
        }
      : {}),
    ...(raw.marked === true ? { noWebSearch: true } : {}),
    ...(raw.can_edit === false ? { canEdit: false } : {}),
    ...(ceiling ? { mode: { mode: mode && mode !== 'off' ? mode : 'ask', ceiling } } : {}),
  }
}

/** one `id:` / `event:` / `data:` block of the stream; null for a keepalive */
function frameOf(block: string): MindFrame | null {
  let id = 0
  let event = ''
  const data: string[] = []
  for (const line of block.split('\n')) {
    const at = line.indexOf(':')
    if (at <= 0) continue
    const field = line.slice(0, at)
    const value = line.slice(line[at + 1] === ' ' ? at + 2 : at + 1)
    if (field === 'id') id = Number(value) || 0
    else if (field === 'event') event = value
    else if (field === 'data') data.push(value)
  }
  if (!event) return null
  try {
    return { id, event, data: JSON.parse(data.join('\n')) as unknown }
  } catch {
    // the controller decides what an event it cannot read means
    return { id, event, data: undefined }
  }
}

const REFUSED_BY_STATUS: Record<number, string> = {
  401: 'forbidden',
  403: 'forbidden',
  404: 'not_found',
}

async function failure(res: Response): Promise<Error> {
  let code: string | undefined
  try {
    code = errorBodyFields(await res.json()).code
  } catch {
    // not JSON: a gateway page, say
  }
  // a server that is down or broke is asked again; AI switched off is an answer
  if (res.status >= 500 && code !== 'ai_disabled') return new Error(`mind: HTTP ${res.status}`)
  return new MindRouteError(code || REFUSED_BY_STATUS[res.status] || `http_${res.status}`)
}

/**
 * `desktopApi.mindHost` of a web frame: the document's Mind, or null where the host does not grant
 * it (the frame then keeps its earlier AI panel). Resolves once the frame has its session.
 */
export function frameMindHost(
  port: Pick<
    FramePort,
    | 'whenInitialized'
    | 'getToken'
    | 'refreshToken'
    | 'reportMindOpened'
    | 'reportMindBusy'
    | 'reportMindMoved'
    | 'onMindPlace'
  >,
  options: Pick<MindWebOptions, 'origin' | 'fetch'> = {},
): () => Promise<MindDocumentHost | null> {
  let made: Promise<MindDocumentHost | null> | undefined
  return () =>
    (made ??= port.whenInitialized().then((session) => {
      const { getToken, refreshToken } = port
      if (session.capabilities?.mindDocument !== true) return null
      if (!session.apiBase || !getToken || !refreshToken) return null
      return createMindWebHost({
        ...options,
        apiBase: session.apiBase,
        documentId: session.documentId,
        tokens: { getToken, refreshToken },
        link: {
          opened: (chat) => port.reportMindOpened?.(chat),
          busy: (busy) => port.reportMindBusy?.(busy),
          moved: (conversationId) => port.reportMindMoved?.(conversationId),
          onPlace: (listener) => port.onMindPlace?.(listener) ?? (() => {}),
        },
      })
    }))
}

export function createMindWebHost(options: MindWebOptions): MindDocumentHost {
  const origin = options.origin ?? location.origin
  const base = `${documentRouteBase(options.apiBase, options.documentId, origin)}/mind`
  const fetchMind = frameFetch(base, options.tokens, options.fetch)
  // a token the host refuses is an answer, not a lost connection to try again
  const request = (path: string, init?: RequestInit): Promise<Response> =>
    fetchMind(path, init).catch((err: unknown) => {
      // a refresh that only failed to arrive carries the same code, marked retryable
      if (isWire(err) && err.code === 'unauthorized' && err.retryable !== true) {
        throw new MindRouteError('forbidden')
      }
      throw err
    })
  const turn = (id: string): string => `turns/${encodeURIComponent(id)}`

  async function call(path: string, init?: RequestInit): Promise<unknown> {
    const res = await request(path, init)
    if (!res.ok) throw await failure(res)
    return res.status === 204 ? undefined : res.json()
  }
  const send = (method: 'POST' | 'PUT', path: string, body?: unknown): Promise<unknown> =>
    call(path, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    })

  // the panel itself is at the mount, with nothing after it
  const panel = (): Promise<unknown> => call(base)

  const started = async (path: string, body: unknown): Promise<MindTurnStarted> =>
    (await send('POST', path, body)) as MindTurnStarted

  const place = (body: Wire): Promise<unknown> => send('POST', 'place', body)

  const routes: MindRoutes = {
    start: (body) => started('turns', body),
    async *events(turnId, segment, after, signal) {
      const res = await request(`${turn(turnId)}/events?segment=${segment}`, {
        headers: after > 0 ? { 'Last-Event-ID': String(after) } : {},
        signal,
      })
      if (!res.ok) throw await failure(res)
      if (!res.body) return
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) return
          buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n')
          let end: number
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const frame = frameOf(buffer.slice(0, end))
            buffer = buffer.slice(end + 2)
            if (frame) yield frame
          }
        }
      } finally {
        void reader.cancel().catch(() => undefined)
      }
    },
    results: (turnId, step, results) => started(`${turn(turnId)}/results`, { step, results }),
    stop: async (turnId) => void (await send('POST', `${turn(turnId)}/stop`)),
    async image(imageId) {
      const raw = await call(`images/${encodeURIComponent(imageId)}`)
      const picture = isWire(raw) ? raw : {}
      return { mime: str(picture.mime), data: str(picture.data_base64) }
    },
    beat: async (placeKey, epoch) =>
      void (await place({ action: 'beat', place_key: placeKey, epoch })),
    async stillWaiting(turnId, step) {
      const now = await panel()
      if (!isWire(now) || !isWire(now.turn) || now.can_edit === false) return false
      const { id, state, step: at } = now.turn
      return (
        id === turnId && at === step && (state === 'waiting_client' || state === 'waiting_person')
      )
    },
  }

  return {
    routes,
    ...(options.link ? { link: options.link } : {}),
    open: async () => mindView(await panel()),
    async older(cursor) {
      const raw = await call(`messages?before=${encodeURIComponent(cursor)}`)
      const page = isWire(raw) ? raw : {}
      const messages = messagesOf(page.messages)
      return { messages, ...olderThan(messages, page.has_more) }
    },
    async take(placeKey, conversationId) {
      const held = await place({
        action: 'take',
        place_key: placeKey,
        conversation_id: conversationId,
      })
      return { epoch: isWire(held) && typeof held.epoch === 'number' ? held.epoch : 0 }
    },
    release: async (placeKey, epoch) =>
      void (await place({ action: 'release', place_key: placeKey, epoch })),
    async recent() {
      const raw = await call('conversations')
      return list(isWire(raw) ? raw.conversations : [])
        .filter(isWire)
        .map((c) => ({ id: str(c.id), title: str(c.title) }))
        .filter((c) => c.id !== '')
    },
    saveMode: async (mode) => void (await send('PUT', 'mode', { mode })),
  }
}
