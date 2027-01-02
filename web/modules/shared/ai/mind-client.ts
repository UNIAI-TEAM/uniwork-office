/**
 * The frame's client of the document Mind (UniWork ADR 0114): the routes under
 * `/office-frame/documents/{id}/mind`, on the frame token. A refusal the server answers with its
 * code is a `MindRouteError`; anything else is a lost connection, which the controller retries.
 */
import { MindRouteError } from '../../../../packages/agent-core/src/mind-port'
import type {
  MindDocumentHost,
  MindHostLink,
} from '../../../../packages/ui/src/mind-document/types'
import { createMindWireHost } from '../../../../packages/ui/src/mind-document/wire-host'
import type { FramePort } from '../../../docs/bridge/frame-port'
import { documentRouteBase, frameFetch, type AiTokenSource } from './client'

export interface MindWebOptions {
  apiBase: string
  documentId: string
  tokens: AiTokenSource
  origin?: string
  fetch?: (input: string, init: RequestInit) => Promise<Response>
  link?: MindHostLink
}

export { mindMessage, mindView } from '../../../../packages/ui/src/mind-document/wire-host'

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
  // the mount itself has nothing after it, not even a slash
  const request = (path: string, init?: RequestInit): Promise<Response> =>
    fetchMind(path || base, init).catch((err: unknown) => {
      // a refresh that only failed to arrive carries the same code, marked retryable
      const refused = err as { code?: unknown; retryable?: unknown } | null
      if (refused?.code === 'unauthorized' && refused.retryable !== true) {
        throw new MindRouteError('forbidden')
      }
      throw err
    })
  return createMindWireHost({ request, ...(options.link ? { link: options.link } : {}) })
}
