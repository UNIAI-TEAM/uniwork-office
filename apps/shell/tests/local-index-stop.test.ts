import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { expect, it, vi } from 'vitest'
import { FileIndexer } from '../src/main/file-index/indexer'
import { FileIndexStore } from '../src/main/file-index/store'

const worker = join(__dirname, 'file-index-test-worker.mjs')

it('stops a pending scan before it starts a worker on the next root', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'index-stop-'))
  const file = join(dir, 'notes.md')
  writeFileSync(file, 'Local work')
  const dbPath = join(dir, 'index.db')
  const db = new FileIndexStore(dbPath)
  db.upsert({ path: file, mtimeMs: 1, sizeBytes: 10 }, 'Local work', 'ok')
  const index = new FileIndexer(db, worker, {
    roots: () => [dir, join(dir, 'remaining')],
    extraPaths: () => [],
  })
  const post = vi.spyOn(Worker.prototype, 'postMessage')
  try {
    const pending = index.scan()
    index.stop()
    db.close() // Shell closes SQLite immediately after stop.
    await pending
    expect(post.mock.calls.filter(([msg]) => msg.type === 'scan').map(([msg]) => msg.root)).toEqual(
      [dir],
    )
    const reopened = new FileIndexStore(dbPath)
    try {
      expect(reopened.search('Local').hits.map((h) => h.path)).toEqual([file])
    } finally {
      reopened.close()
    }
  } finally {
    index.stop()
    post.mockRestore()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('does not replace a healthy index row with a worker-exit error at shutdown', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'index-stop-extract-'))
  // Existing controlled worker deliberately leaves this extraction pending.
  const file = join(dir, 'poison-notes.md')
  writeFileSync(file, 'updated notes')
  const dbPath = join(dir, 'saved.db')
  const db = new FileIndexStore(dbPath)
  db.upsert({ path: file, mtimeMs: 1, sizeBytes: 3 }, 'previous notes', 'ok')
  const index = new FileIndexer(db, worker, { roots: () => [], extraPaths: () => [file] })
  const post = vi.spyOn(Worker.prototype, 'postMessage')
  try {
    await index.scan()
    expect(post.mock.calls.some(([msg]) => msg.type === 'extract')).toBe(true)
    const exit = once(post.mock.contexts[0] as Worker, 'exit')
    index.stop()
    await exit
    await new Promise<void>((resolve) => setImmediate(resolve))
    db.close()
    const reopened = new FileIndexStore(dbPath)
    try {
      expect(reopened.listAll().get(file)?.status).toBe('ok')
      expect(reopened.search('previous').hits.map((h) => h.path)).toEqual([file])
    } finally {
      reopened.close()
    }
  } finally {
    index.stop()
    post.mockRestore()
    rmSync(dir, { recursive: true, force: true })
  }
})
