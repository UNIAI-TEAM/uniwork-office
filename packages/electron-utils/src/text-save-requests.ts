/** A save request belongs to one native view until its renderer reports the result.
 * Plain renderer saves (including autosave) have no request ID or explicit target. */
export interface NativeSaveRequest {
  id: number
  /** A tool's save to a named file: a refused write only reports, no Save As. */
  unattended?: boolean
  reply(ok: boolean): void
}

type Mode = 'save' | 'saveAs' | 'close'
type Result = boolean | 'timeout'
interface View {
  id: number
  isDestroyed(): boolean
  send(channel: string, ...args: unknown[]): void
}
interface Request {
  id: number
  mode: Mode
  path?: string
  claimed: boolean
  finish(result: Result): void
}

export function createTextSaveRequests(channels: {
  saveRequest: string
  closeSaveRequest: string
}) {
  const queues = new Map<number, Request[]>()
  let sequence = 0

  function dispatch(view: View, request: Request) {
    try {
      if (view.isDestroyed()) request.finish(false)
      else if (request.mode === 'close') view.send(channels.closeSaveRequest, request.id)
      else if (request.path === undefined) view.send(channels.saveRequest, request.mode, request.id)
      else view.send(channels.saveRequest, request.mode, request.id, true)
    } catch {
      request.finish(false)
    }
  }

  function submit(view: View, mode: Mode, path?: string): Promise<Result> {
    if (view.isDestroyed()) return Promise.resolve(false)
    return new Promise((resolve) => {
      const queue = queues.get(view.id) ?? []
      queues.set(view.id, queue)
      const request: Request = {
        id: ++sequence,
        mode,
        path,
        claimed: false,
        finish(result) {
          const at = queue.indexOf(request)
          if (at < 0) return
          clearTimeout(timer)
          queue.splice(at, 1)
          resolve(result)
          if (!queue.length) queues.delete(view.id)
          else if (at === 0) dispatch(view, queue[0]!)
        },
      }
      // The deadline includes time spent behind an earlier request.
      const timer = setTimeout(() => request.finish('timeout'), 120_000)
      queue.push(request)
      if (queue.length === 1) dispatch(view, request)
    })
  }

  return {
    async save(view: View, mode: 'save' | 'saveAs' | 'close') {
      return (await submit(view, mode)) === true
    },
    async saveToPath(view: View, path: string) {
      if (view.isDestroyed()) throw new Error('the document is no longer open')
      const result = await submit(view, 'save', path)
      if (result !== true)
        throw new Error(
          result === 'timeout' ? 'timed out saving the document' : 'could not save the document',
        )
    },
    claim(viewId: number, id: unknown, mode: 'save' | 'saveAs') {
      const req = queues.get(viewId)?.[0]
      if (
        !req ||
        req.id !== id ||
        req.claimed ||
        (req.mode === 'close' ? 'save' : req.mode) !== mode
      )
        return undefined
      req.claimed = true
      return req
    },
    reply(viewId: number, id: unknown, ok: unknown) {
      const req = queues.get(viewId)?.[0]
      if (req && req.id === id) req.finish(ok === true)
    },
    destroy(viewId: number) {
      // Finish the tail first so removing the head never dispatches to the dying view.
      const queue = queues.get(viewId)
      while (queue?.length) queue[queue.length - 1]!.finish(false)
    },
  }
}
