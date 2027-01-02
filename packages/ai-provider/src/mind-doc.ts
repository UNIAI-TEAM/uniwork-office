/**
 * The document Mind of an editor in the desktop app (`uniwork:askuni-doc:mind-*`). Main holds the
 * device token and derives the document from the asking view's own file: an editor names neither.
 * What crosses is a path under that document's mind mount, and the server's answers as it wrote
 * them; main forwards the routes it knows and no other.
 */

export const MIND_DOC_CHANNELS = {
  /** handle: () -> MindDocAttach */
  attach: 'uniwork:askuni-doc:mind-attach',
  /** handle: () -> string | null; which document the view shows, opaque */
  document: 'uniwork:askuni-doc:mind-document',
  /** handle: MindDocRequest -> MindDocResponse */
  request: 'uniwork:askuni-doc:mind-request',
  /** handle: MindDocStreamRequest & { streamId } -> void; what follows comes as `event` */
  stream: 'uniwork:askuni-doc:mind-stream',
  /** handle: { streamId } -> void (own streams only) */
  cancel: 'uniwork:askuni-doc:mind-cancel',
  /** main -> the asking editor only: MindDocStreamEvent */
  event: 'uniwork:askuni-doc:mind-event',
} as const

/** the window key the editor preloads expose the bridge under */
export const MIND_DOC_BRIDGE_KEY = 'uniworkMindDoc'

/**
 * `grant` names this view's document and the signed-in account as main found them; every later
 * call carries it and is refused once either changed. `account` only tells one account from another.
 * `workspace` comes for a file on this computer: the one chosen in the app, where Mind reads.
 * A refusal's `code` is the server's, or one of: `signed_out`, `local_file`, `forbidden`,
 * `update_required`, `network`, `mind_turn_over` (the grant no longer holds).
 */
export type MindDocAttach =
  | { ok: true; grant: string; account: string; workspace?: { id: string; name: string } }
  | { ok: false; code: string }

export interface MindDocRequest {
  grant: string
  method: 'GET' | 'POST' | 'PUT'
  /** under the mount: '' is the panel itself */
  path: string
  /** a JSON object */
  body?: string
}

export type MindDocResponse =
  { ok: true; status: number; body: string } | { ok: false; code: string }

export interface MindDocStreamRequest {
  grant: string
  path: string
  lastEventId?: string
}

export type MindDocStreamEvent = { streamId: string } & (
  | { type: 'head'; response: MindDocResponse }
  | { type: 'data'; text: string }
  /** `failed`: the stream broke off, so it is followed again */
  | { type: 'end'; failed: boolean }
)

/** window.uniworkMindDoc in an editor renderer */
export interface MindDocBridge {
  attach(): Promise<MindDocAttach>
  /** the same value after a first save and a rename, another for another document; null if unknown */
  document(): Promise<string | null>
  request(req: MindDocRequest): Promise<MindDocResponse>
  /** events arrive until `end` or a refusing `head`; the returned function gives the stream up */
  stream(req: MindDocStreamRequest, listener: (ev: MindDocStreamEvent) => void): () => void
}

/** the ipcRenderer surface the editor bridge uses (a test hands a fake) */
export interface MindDocIpc {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  on(channel: string, listener: (event: unknown, payload: unknown) => void): unknown
  removeListener(channel: string, listener: (event: unknown, payload: unknown) => void): unknown
}

export function createMindDocBridge(ipc: MindDocIpc): MindDocBridge {
  const C = MIND_DOC_CHANNELS
  let streams = 0
  return {
    attach: () => ipc.invoke(C.attach) as Promise<MindDocAttach>,
    document: () => ipc.invoke(C.document) as Promise<string | null>,
    request: (req) =>
      ipc.invoke(C.request, {
        grant: req.grant,
        method: req.method,
        path: req.path,
        ...(req.body !== undefined ? { body: req.body } : {}),
      }) as Promise<MindDocResponse>,
    stream(req, listener) {
      const streamId = `s${++streams}`
      let over = false
      const stop = (): void => {
        over = true
        ipc.removeListener(C.event, heard)
      }
      const heard = (_event: unknown, payload: unknown): void => {
        const ev = payload as MindDocStreamEvent | null
        if (over || ev?.streamId !== streamId) return
        if (ev.type === 'end' || (ev.type === 'head' && !streaming(ev.response))) stop()
        listener(ev)
      }
      ipc.on(C.event, heard)
      void ipc
        .invoke(C.stream, {
          streamId,
          grant: req.grant,
          path: req.path,
          ...(req.lastEventId !== undefined ? { lastEventId: req.lastEventId } : {}),
        })
        .catch(() => {
          if (over) return
          stop()
          listener({ streamId, type: 'head', response: { ok: false, code: 'network' } })
        })
      return () => {
        if (over) return
        stop()
        void ipc.invoke(C.cancel, { streamId }).catch(() => undefined)
      }
    },
  }
}

/** whether a `head` is followed by events */
export function streaming(response: MindDocResponse): boolean {
  return response.ok && response.status >= 200 && response.status < 300
}

/**
 * Called once from each editor preload with its electron objects (this package imports no
 * electron): exposes window.uniworkMindDoc.
 */
export function installMindDocBridge(deps: {
  contextBridge: { exposeInMainWorld(key: string, api: unknown): void }
  ipcRenderer: MindDocIpc
}): void {
  const { ipcRenderer } = deps
  deps.contextBridge.exposeInMainWorld(
    MIND_DOC_BRIDGE_KEY,
    createMindDocBridge({
      invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
      on: (channel, listener) => ipcRenderer.on(channel, listener),
      removeListener: (channel, listener) => ipcRenderer.removeListener(channel, listener),
    }),
  )
}
