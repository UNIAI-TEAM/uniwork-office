/**
 * The document Mind of an editor in the desktop app: the same wire as the web frame's, carried by
 * the main process, which holds the token and knows which document the view shows.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { desktopAiRun, MindRouteError } from '@genoffice/agent-core'
import {
  MIND_DOC_BRIDGE_KEY,
  streaming,
  type MindDocBridge,
  type MindDocResponse,
} from '@genoffice/ai-provider/askuni'

import { carryWords } from './carried-words'
import type { MindDocumentHost } from './types'
import { createMindWireHost } from './wire-host'

/** a lost connection is tried again; every other refusal is an answer */
const refusal = (code: string): Error =>
  code === 'network' ? new Error('mind: network') : new MindRouteError(code)

const answer = (response: Extract<MindDocResponse, { ok: true }>): Response =>
  new Response(response.status === 204 ? null : response.body, { status: response.status })

export interface AppMindHost extends MindDocumentHost {
  /** whether the app has turned to another workspace than the one this local file's panel is of */
  movedWorkspace(): Promise<boolean>
  /** whether the view still shows the document this host opened: a first save and a rename do */
  sameDocument(): Promise<boolean>
}

export function createAppMindHost(bridge: MindDocBridge): AppMindHost {
  let grant = ''
  /** for a local file, the workspace chosen in the app when it was attached */
  let workspace: { id: string; name: string } | undefined
  /** one account for the host's whole life: nothing of it is ever sent under another */
  let account: string | null = null
  /** which document the view showed at the last attach */
  let document: string | null = null

  async function attach(): Promise<void> {
    const made = await bridge.attach()
    if (!made.ok) throw refusal(made.code)
    if (account !== null && made.account !== account) throw new MindRouteError('mind_turn_over')
    account = made.account
    grant = made.grant
    workspace = made.workspace
    document = await bridge.document()
  }

  function follow(path: string, init: RequestInit): Promise<Response> {
    const lastEventId = new Headers(init.headers).get('Last-Event-ID')
    return new Promise((resolve, reject) => {
      const { signal } = init
      if (signal?.aborted) return reject(aborted())
      const encoder = new TextEncoder()
      let feed: ReadableStreamDefaultController<Uint8Array> | undefined
      let cancel = (): void => {}
      const drop = (): void => signal?.removeEventListener('abort', onAbort)
      const onAbort = (): void => {
        cancel()
        feed?.error(aborted())
        reject(aborted())
      }
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => void (feed = controller),
        cancel: () => {
          drop()
          cancel()
        },
      })
      signal?.addEventListener('abort', onAbort, { once: true })
      cancel = bridge.stream({ grant, path, ...(lastEventId ? { lastEventId } : {}) }, (ev) => {
        if (ev.type === 'head') {
          const { response } = ev
          if (streaming(response)) {
            return resolve(new Response(body, { status: (response as { status: number }).status }))
          }
          drop()
          if (response.ok) resolve(answer(response))
          else reject(refusal(response.code))
        } else if (ev.type === 'data') {
          feed?.enqueue(encoder.encode(ev.text))
        } else {
          drop()
          if (ev.failed) feed?.error(new Error('mind: stream lost'))
          else feed?.close()
        }
      })
    })
  }

  async function request(path: string, init: RequestInit = {}): Promise<Response> {
    // a host handed to a panel that is already open has not been opened itself
    if (!grant) await attach()
    const method = (init.method ?? 'GET') as 'GET' | 'POST' | 'PUT'
    if (method === 'GET' && /\/events\?/.test(path)) return follow(path, init)
    const response = await bridge.request({
      grant,
      method,
      path,
      ...(typeof init.body === 'string' ? { body: init.body } : {}),
    })
    if (!response.ok) throw refusal(response.code)
    return answer(response)
  }

  const wire = createMindWireHost({ request })
  return {
    ...wire,
    async open() {
      await attach()
      return wire.open()
    },
    get workspace() {
      return workspace?.name
    },
    async sameDocument() {
      return document !== null && (await bridge.document()) === document
    },
    async movedWorkspace() {
      const was = workspace?.id
      if (was === undefined) return false
      // asking attaches nothing here: the panel keeps its grant until it is replaced
      const made = await bridge.attach()
      return made.ok && made.workspace !== undefined && made.workspace.id !== was
    },
  }
}

const aborted = (): Error => new DOMException('The operation was aborted.', 'AbortError')

/** the app's bridge; undefined in a web frame and wherever no preload installed it */
export function appMindBridge(): MindDocBridge | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as unknown as Record<string, MindDocBridge | undefined>)[MIND_DOC_BRIDGE_KEY]
}

/**
 * Mind started or stopped changing the file: a web frame's host is told by its own bridge, the
 * app's shell by the tracker its close and reload guards read.
 */
export function reportMindRun(
  frame: { mindRun?(running: boolean, stop?: () => void): void } | undefined,
  running: boolean,
  stop?: () => void,
): void {
  if (frame?.mindRun) frame.mindRun(running, stop)
  else if (running) desktopAiRun.begin('mind', stop)
  else desktopAiRun.end('mind')
}

/**
 * The stop a run hands to `reportMindRun`, for an editor whose stopped write waits for "keep or
 * discard". The app asks for it a second time when a document is closed again over that card: the
 * first stop leaves it to the person, the second takes the write as discarded.
 */
export function mindRunStop(stop: () => void, discard: () => void): () => void {
  let asked = false
  return () => {
    if (asked) discard()
    asked = true
    stop()
  }
}

const hostKeys = new WeakMap<object, number>()
let hostCount = 0

/** a React key for the panel of `host`: another host is another panel */
export function mindHostKey(host: object): number {
  let key = hostKeys.get(host)
  if (key === undefined) hostKeys.set(host, (key = ++hostCount))
  return key
}

interface AccountBridge {
  get?(): Promise<{ accountId?: string | null; signedIn?: boolean } | null>
  onChange?(handler: (status: { accountId?: string | null } | null) => void): () => void
}

/** counts who is signed in changing at all: signing out, in, or as another */
function useAccountTurns(enabled: boolean): number {
  const [turns, setTurns] = useState(0)
  useEffect(() => {
    const bridge = (window as unknown as { uniworkCloudStatus?: AccountBridge }).uniworkCloudStatus
    if (!enabled || !bridge) return
    let alive = true
    let owner: string | undefined
    const see = (status: { accountId?: string | null } | null): void => {
      const account = status?.accountId ?? ''
      if (!alive) return
      if (owner !== undefined && owner !== account) setTurns((n) => n + 1)
      owner = account
    }
    const off = bridge.onChange?.(see)
    void bridge
      .get?.()
      .then((status) => {
        if (owner === undefined) see(status)
      })
      .catch(() => {})
    return () => {
      alive = false
      off?.()
    }
  }, [enabled])
  return turns
}

/**
 * The app's host for the file `path` names (`null`: an unsaved one), one per document and account so
 * that their panel is keyed by it (`mindHostKey`): a first save and a rename keep it, and with it
 * what the panel holds. A local file's is also one per workspace, which is looked at again when the
 * person comes back to the editor. undefined in a web frame; null while there is no document.
 */
export function useAppMindHost(
  path: string | null | undefined,
): MindDocumentHost | null | undefined {
  const [bridge] = useState(appMindBridge)
  const turns = useAccountTurns(bridge !== undefined)
  const [moves, setMoves] = useState(0)
  /** how often the path came to name another document */
  const [others, setOthers] = useState(0)
  const there = path !== undefined
  /** the latest host the view had, and when: over a time with no document as well */
  const last = useRef<{ host: object; turns: number; moves: number }>(undefined)
  const host = useMemo(() => {
    if (!bridge || !there) return null
    const made = createAppMindHost(bridge)
    // what was typed and not sent stays with the view, never with another account or workspace
    const held = last.current
    if (held && held.turns === turns && held.moves === moves) carryWords(held.host, made)
    return made
    // another document, account or workspace is another host
  }, [bridge, there, turns, moves, others])
  useEffect(() => {
    if (host) last.current = { host, turns, moves }
  }, [host, turns, moves])
  const seen = useRef(path)
  useEffect(() => {
    const was = seen.current
    seen.current = path
    if (!host || was === undefined || path === undefined || was === path) return
    let current = true
    const replace = (): void => {
      if (current) setOthers((n) => n + 1)
    }
    void host.sameDocument().then((same) => {
      if (!same) replace()
    }, replace)
    return () => {
      current = false
    }
  }, [host, path])
  // the workspace is chosen in the Home, so a change shows as the editor comes back into view
  useEffect(() => {
    if (!host) return
    let alive = true
    const look = (): void => {
      if (document.visibilityState === 'hidden') return
      void host.movedWorkspace().then(
        (moved) => {
          if (alive && moved) setMoves((n) => n + 1)
        },
        () => {},
      )
    }
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      alive = false
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [host])
  return bridge ? host : undefined
}
