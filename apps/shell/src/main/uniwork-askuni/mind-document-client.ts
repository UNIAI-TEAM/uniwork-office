import type { MindDocResponse } from '@genoffice/ai-provider/askuni'
import { createUniworkSend, type UniworkDocsClientOptions } from '../uniwork-docs/client'
import { UniworkDocError } from '../uniwork-docs/errors'

/**
 * The document Mind's calls (UniWork ADR 0114) on the device session: the same hardened request as
 * every other UniWork call (bearer added here only, one refresh on a 401, no redirects). Answers go
 * on as the server wrote them; the editor's panel reads them. Nothing here logs a question, an
 * answer or the token, and nothing throws.
 */

export interface MindCallOptions {
  method: 'GET' | 'POST' | 'PUT'
  /** under `/api/v1` */
  route: string
  body?: string
  /** asked right before each try, after any renewal of the sign-in: false sends nothing */
  holds(): boolean
}

export interface MindFollowOptions {
  route: string
  lastEventId?: string | undefined
  signal: AbortSignal
  holds(): boolean
  /** called once, before any `text` */
  head(response: MindDocResponse): void
  text(chunk: string): void
}

export interface MindDocumentWire {
  send(call: MindCallOptions): Promise<MindDocResponse>
  /** resolves when the stream is over; `failed` when it broke off after its `head` */
  follow(call: MindFollowOptions): Promise<{ failed: boolean }>
}

const CALL_TIMEOUT_MS = 60_000
/** the server pings every 15 s; the panel follows again after 60 s without an event */
const STREAM_IDLE_MS = 75_000
const STREAM_CEILING_MS = 31 * 60_000
/** a made picture comes as base64 in one answer */
const MAX_ANSWER_CHARS = 48_000_000

/** a failed call as the server's own answer, or the one word for why there is none */
function refused(error: unknown): MindDocResponse {
  if (!(error instanceof UniworkDocError)) return { ok: false, code: 'network' }
  if (error.code === 'not_signed_in' || error.code === 'session_expired') {
    return { ok: false, code: 'signed_out' }
  }
  // `beforeSend` refused it: the grant no longer holds
  if (error.code === 'conflict' && error.status === undefined) {
    return { ok: false, code: 'mind_turn_over' }
  }
  if (error.status === undefined) return { ok: false, code: 'network' }
  return {
    ok: true,
    status: error.status,
    body: JSON.stringify(error.serverCode ? { code: error.serverCode } : {}),
  }
}

export function createMindDocumentWire(
  options: () => UniworkDocsClientOptions | null,
): MindDocumentWire {
  const signedOut: MindDocResponse = { ok: false, code: 'signed_out' }
  return {
    async send({ method, route, body, holds }) {
      const opts = options()
      if (!opts) return signedOut
      try {
        return await createUniworkSend(opts)<MindDocResponse>({
          method,
          route,
          // a Blob can be sent again after a refresh
          ...(body !== undefined
            ? { raw: { body: new Blob([body]), headers: { 'Content-Type': 'application/json' } } }
            : {}),
          timeoutMs: CALL_TIMEOUT_MS,
          beforeSend: holds,
          read: async (response) => {
            const text = await response.text()
            if (text.length > MAX_ANSWER_CHARS) throw new UniworkDocError('malformed_response')
            return { ok: true, status: response.status, body: text }
          },
        })
      } catch (error) {
        return refused(error)
      }
    },

    async follow({ route, lastEventId, signal, holds, head, text }) {
      const opts = options()
      if (!opts) {
        head(signedOut)
        return { failed: false }
      }
      let opened = false
      try {
        await createUniworkSend(opts)<void>({
          method: 'GET',
          route,
          headers: {
            Accept: 'text/event-stream',
            ...(lastEventId !== undefined ? { 'Last-Event-ID': lastEventId } : {}),
          },
          signal,
          timeoutMs: STREAM_IDLE_MS,
          idle: { ceilingMs: STREAM_CEILING_MS },
          beforeSend: holds,
          read: async (response, progress) => {
            opened = true
            head({ ok: true, status: response.status, body: '' })
            if (!response.body) return
            const reader = response.body.getReader()
            // once answered, the send no longer aborts the fetch on the caller's signal
            const cancel = (): void => void reader.cancel().catch(() => undefined)
            signal.addEventListener('abort', cancel, { once: true })
            const decoder = new TextDecoder()
            try {
              while (!signal.aborted) {
                const { done, value } = await reader.read()
                if (done || signal.aborted) break
                progress?.()
                text(decoder.decode(value, { stream: true }))
              }
            } finally {
              signal.removeEventListener('abort', cancel)
              cancel()
            }
          },
        })
        return { failed: false }
      } catch (error) {
        if (!opened) head(refused(error))
        return { failed: opened }
      }
    },
  }
}
