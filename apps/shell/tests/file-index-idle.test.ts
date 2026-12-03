import { EventEmitter } from 'node:events'
import { mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkerRequest, WorkerResponse } from '../src/main/file-index/extract-worker'
import type { FileIndexStore, IndexedFile } from '../src/main/file-index/store'

const state = vi.hoisted(() => ({ workers: [] as WorkerDouble[] }))
type Reply =
  | Omit<Extract<WorkerResponse, { type: 'scan' }>, 'id'>
  | Omit<Extract<WorkerResponse, { type: 'extract' }>, 'id'>
class WorkerDouble extends EventEmitter {
  requests: WorkerRequest[] = []
  terminate = vi.fn(async () => 0)
  postMessage(request: WorkerRequest) {
    this.requests.push(request)
  }
  respond(response: Reply, request = this.requests.at(-1)!) {
    this.emit('message', { id: request.id, ...response })
  }
}
vi.mock('node:worker_threads', () => ({
  Worker: class {
    constructor() {
      const worker = new WorkerDouble()
      state.workers.push(worker)
      return worker
    }
  },
}))
import { FileIndexer } from '../src/main/file-index/indexer'

let indexer: FileIndexer
let note: IndexedFile
let rows: Map<string, IndexedFile>
beforeEach(() => {
  vi.useFakeTimers()
  state.workers = []
  const dir = mkdtempSync(join(tmpdir(), 'ordinary-index-idle-'))
  const path = join(dir, 'meeting.md')
  writeFileSync(path, '# Meeting\nFriday at ten.')
  const stat = statSync(path)
  note = { path, mtimeMs: stat.mtimeMs, sizeBytes: stat.size, status: 'ok' }
  rows = new Map()
  const store = {
    listAll: () => new Map(rows),
    count: () => rows.size,
    remove: (paths: string[]) => paths.forEach((path) => rows.delete(path)),
    upsert: (file: IndexedFile, _body: unknown, status: IndexedFile['status']) =>
      rows.set(file.path, { ...file, status }),
  } as unknown as FileIndexStore
  indexer = new FileIndexer(store, 'ordinary-note-worker', {
    roots: () => [dir],
    extraPaths: () => [],
  })
})
afterEach(() => {
  indexer.stop()
  vi.useRealTimers()
})

async function scan() {
  const pending = indexer.scan()
  const worker = state.workers.at(-1)!
  worker.respond({ type: 'scan', files: [note] })
  await pending
  return worker
}
async function finishExtraction(worker: WorkerDouble) {
  worker.respond({ type: 'extract', result: { kind: 'text', text: 'Friday at ten.' } })
  await vi.advanceTimersByTimeAsync(0)
}

describe('ordinary file index worker lifecycle', () => {
  it('retires after an idle scan and starts a worker for the next refresh without losing rows', async () => {
    const first = await scan()
    await finishExtraction(first)
    expect(rows.get(note.path)?.status).toBe('ok')
    await vi.advanceTimersByTimeAsync(5000)
    expect(first.terminate).toHaveBeenCalledOnce()
    const next = await scan()
    expect(next).not.toBe(first)
    expect(next.requests).toHaveLength(1)
    expect(rows.get(note.path)?.status).toBe('ok')
  })

  it('does not retire during an active extraction', async () => {
    const worker = await scan()
    await vi.advanceTimersByTimeAsync(5000)
    expect(worker.terminate).not.toHaveBeenCalled()
    await finishExtraction(worker)
    await vi.advanceTimersByTimeAsync(4999)
    expect(worker.terminate).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it('keeps a successor scan alive when the retired worker exits later', async () => {
    const first = await scan()
    await finishExtraction(first)
    await vi.advanceTimersByTimeAsync(5000)
    const pending = indexer.scan()
    const next = state.workers.at(-1)!
    expect(next).not.toBe(first)
    first.emit('exit', 0)
    await vi.advanceTimersByTimeAsync(0)
    expect(indexer.progress().scanning).toBe(true)
    next.respond({ type: 'scan', files: [note] })
    await pending
    expect(indexer.progress()).toEqual({ indexed: 1, pending: 0, scanning: false })
  })

  it('stops the idle timer and prevents refresh after shutdown', async () => {
    const worker = await scan()
    await finishExtraction(worker)
    indexer.stop()
    await vi.advanceTimersByTimeAsync(5000)
    await indexer.scan()
    expect(worker.terminate).toHaveBeenCalledOnce()
    expect(state.workers).toHaveLength(1)
  })
})
