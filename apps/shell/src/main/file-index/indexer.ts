import { Worker } from 'node:worker_threads'
import type { Extracted } from './extract'
import type { WorkerRequest, WorkerResponse } from './extract-worker'
import { isSupportedTreeFile } from '../folder-tree'
import { isUnderExcludedFolder } from '@genoffice/electron-utils/excluded-folders'
import { statOrNull, type ScannedFile } from './scan'
import type { FileIndexStore } from './store'

export interface IndexProgress {
  /** files currently in the index */
  indexed: number
  /** files waiting for extraction */
  pending: number
  scanning: boolean
}

export interface IndexerSources {
  /** the folders walked recursively: the save folder and every added root */
  roots: () => readonly string[]
  /** files outside the roots that should still be searchable (recents, starred) */
  extraPaths: () => readonly string[]
  /** folders the user excluded from search: roots inside them are skipped and
   *  the walk prunes them from the trees it does enter (#2844) */
  excludedFolders?: readonly string[]
}

const RESCAN_DEBOUNCE_MS = 1500
/**
 * a worker request left unanswered this long means a wedged parse or a stalled
 * walk: the request fails as an extraction error and the worker is recycled,
 * so one bad file cannot stall indexing (and search with it) for good
 */
const WORKER_REQUEST_TIMEOUT_MS = 120_000
/**
 * heap cap for the extraction worker: without resourceLimits a parse that
 * exhausts V8's heap is a process-wide fatal OOM and takes the whole app down
 * with it; with one, only the worker dies and the file is recorded as an error
 */
const WORKER_HEAP_LIMIT_MB = 1024
/** Release the scan's retained heap when idle; a later refresh creates a fresh worker. */
const WORKER_IDLE_MS = 5_000

/**
 * Keeps the store in step with the disk: a scan diffs mtime/size against the
 * index, changed files queue for extraction on the worker one at a time, and
 * vanished files are dropped. Scans coalesce; extraction is sequential so the
 * user's foreground work keeps the CPU.
 */
export class FileIndexer {
  private worker: Worker | null = null
  private nextId = 1
  private readonly waiting = new Map<number, (r: WorkerResponse) => void>()
  /** A retired worker's delayed exit must only settle its own pending requests. */
  private readonly postedTo = new WeakMap<Worker, Set<number>>()
  private readonly queue: ScannedFile[] = []
  private readonly queued = new Set<string>()
  private draining = false
  private scanning = false
  private scanRequested = false
  private rescanTimer: NodeJS.Timeout | null = null
  private idleTimer: NodeJS.Timeout | null = null
  private lastScanAt = 0
  private stopped = false

  private excluded: readonly string[]

  constructor(
    private readonly store: FileIndexStore,
    private readonly workerPath: string,
    private readonly sources: IndexerSources,
    private readonly requestTimeoutMs = WORKER_REQUEST_TIMEOUT_MS,
    private readonly workerHeapLimitMb = WORKER_HEAP_LIMIT_MB,
  ) {
    this.excluded = sources.excludedFolders ?? []
    this.purgeExcluded()
  }

  setExcludedFolders(folders: readonly string[]): void {
    this.excluded = folders
    this.purgeExcluded()
    this.refresh()
  }

  private purgeExcluded(): void {
    if (!this.excluded.length) return
    this.store.remove(
      [...this.store.listAll().keys()].filter((p) => isUnderExcludedFolder(p, this.excluded)),
    )
  }

  progress(): IndexProgress {
    return { indexed: this.store.count(), pending: this.queue.length, scanning: this.scanning }
  }

  /** schedule a scan soon; repeated calls within the debounce window fold into one */
  refresh(): void {
    if (this.stopped) return
    if (this.rescanTimer) clearTimeout(this.rescanTimer)
    this.rescanTimer = setTimeout(() => {
      this.rescanTimer = null
      void this.scan()
    }, RESCAN_DEBOUNCE_MS)
  }

  /** scan now unless one ran within `maxAgeMs` */
  refreshIfStale(maxAgeMs: number): void {
    if (Date.now() - this.lastScanAt >= maxAgeMs) void this.scan()
  }

  async scan(): Promise<void> {
    if (this.stopped) return
    if (this.scanning) {
      this.scanRequested = true
      return
    }
    this.scanning = true
    try {
      const seen = new Map<string, ScannedFile>()
      let walked = true
      let complete = true
      const excluded = this.excluded
      for (const root of this.sources.roots()) {
        // a root that sits inside an excluded folder is not a tree to walk
        if (excluded.length > 0 && isUnderExcludedFolder(root, excluded)) continue
        const res = await this.ask({ id: 0, type: 'scan', root, excludedFolders: excluded })
        // The shell closes the index immediately after stop; never schedule another root.
        if (this.stopped) return
        // a crashed worker answers with an extract error; dropping the index on that would empty search
        if (res.type === 'scan') {
          for (const f of res.files) seen.set(f.path, f)
          if (res.truncated) complete = false
        } else walked = false
      }
      if (walked) this.diff(seen, complete)
      // a walk that failed is tried again a minute later, not on every search
      else this.lastScanAt = Date.now()
    } finally {
      this.scanning = false
      this.scheduleIdleRecycle()
    }
    // a refresh that arrived mid-scan runs now, whether or not the walk succeeded
    if (this.scanRequested) {
      this.scanRequested = false
      void this.scan()
    }
  }

  /** bring the store in step with what the walk saw; extra paths are stat-ed here */
  // a budget-capped walk cannot tell a vanished file from one it never reached,
  // so entries are only removed when every root was walked to the end
  private diff(seen: Map<string, ScannedFile>, complete: boolean): void {
    const excluded = this.excluded
    for (const p of this.sources
      .extraPaths()
      .filter((p) => excluded.length === 0 || !isUnderExcludedFolder(p, excluded))) {
      if (seen.has(p) || !isSupportedTreeFile(p)) continue
      const st = statOrNull(p)
      if (st) seen.set(p, st)
    }
    const known = this.store.listAll()
    if (complete) {
      const gone: string[] = []
      for (const path of known.keys()) if (!seen.has(path)) gone.push(path)
      this.store.remove(gone)
    }
    for (const f of seen.values()) {
      if (isUnderExcludedFolder(f.path, this.excluded)) continue
      // an unchanged file that already failed is not retried: a parse that
      // kills the worker would otherwise be re-run on every scan
      const k = known.get(f.path)
      if (k && k.mtimeMs === f.mtimeMs && k.sizeBytes === f.sizeBytes) continue
      this.enqueue(f)
    }
    this.lastScanAt = Date.now()
  }

  private enqueue(f: ScannedFile): void {
    if (this.queued.has(f.path)) return
    this.queued.add(f.path)
    this.queue.push(f)
    void this.drain()
  }

  private async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true
    try {
      while (this.queue.length && !this.stopped) {
        const f = this.queue.shift()!
        this.queued.delete(f.path)
        if (isUnderExcludedFolder(f.path, this.excluded)) continue
        // the file may have changed again while queued; index what is on disk now
        const st = statOrNull(f.path)
        if (!st) {
          this.store.remove([f.path])
          continue
        }
        const res = await this.ask({ id: 0, type: 'extract', path: st.path })
        if (this.stopped) return
        if (res.type !== 'extract' || isUnderExcludedFolder(f.path, this.excluded)) continue
        this.apply(st, res.result)
      }
    } finally {
      this.draining = false
      this.scheduleIdleRecycle()
    }
  }

  private scheduleIdleRecycle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    if (this.stopped || !this.worker) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (this.scanning || this.draining || this.queue.length > 0 || this.waiting.size > 0) return
      this.recycleWorker()
    }, WORKER_IDLE_MS)
    this.idleTimer.unref?.()
  }

  private apply(f: ScannedFile, r: Extracted): void {
    try {
      if (r.kind === 'text') this.store.upsert(f, r.text, 'ok')
      else if (r.kind === 'name-only') this.store.upsert(f, null, 'name-only')
      else this.store.upsert(f, null, 'error')
    } catch {
      // a corrupt row must not stall the queue; the next scan retries it
    }
  }

  private ask(req: WorkerRequest): Promise<WorkerResponse> {
    const id = this.nextId++
    return new Promise((resolve) => {
      let worker: Worker | undefined
      const timer = setTimeout(() => {
        // a wedged worker never answers: fail this request the way a crashed
        // worker's requests fail, and retire the worker so later requests get a
        // fresh one instead of hanging too
        this.waiting.delete(id)
        if (worker) this.postedTo.get(worker)?.delete(id)
        if (worker === this.worker) this.recycleWorker()
        resolve({
          id,
          type: 'extract',
          result: { kind: 'error', error: 'worker request timed out' },
        })
      }, this.requestTimeoutMs)
      this.waiting.set(id, (r: WorkerResponse) => {
        clearTimeout(timer)
        if (worker) this.postedTo.get(worker)?.delete(id)
        resolve(r)
      })
      try {
        worker = this.ensureWorker()
        this.postedTo.get(worker)?.add(id)
        worker.postMessage({ ...req, id })
      } catch (e) {
        // a failed post must not reject into the void-ed callers: answer as an
        // extraction error, exactly like the drop handler does for a crash
        clearTimeout(timer)
        this.waiting.delete(id)
        if (worker) this.postedTo.get(worker)?.delete(id)
        resolve({
          id,
          type: 'extract',
          result: { kind: 'error', error: e instanceof Error ? e.message : String(e) },
        })
      }
    })
  }

  /** retire the current worker; 'exit' fails any other in-flight request via drop */
  private recycleWorker(): void {
    const w = this.worker
    if (!w) return
    this.worker = null
    void w.terminate()
  }

  private ensureWorker(): Worker {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    if (this.worker) return this.worker
    const w = new Worker(this.workerPath, {
      resourceLimits: { maxOldGenerationSizeMb: this.workerHeapLimitMb },
      // Text indexing has no native-addon dependency. On Windows PDF.js can
      // otherwise load optional Skia into this disposable thread; unloading
      // that DLL can take down the entire Electron process when the thread exits.
      ...(process.platform === 'win32' ? { execArgv: ['--no-addons'] } : {}),
    })
    w.on('message', (msg: WorkerResponse) => {
      const cb = this.waiting.get(msg.id)
      if (!cb) return
      this.waiting.delete(msg.id)
      cb(msg)
    })
    const drop = () => {
      // A successor may already be scanning while the retired worker's exit is pending.
      if (this.worker === w) this.worker = null
      const posted = this.postedTo.get(w)
      for (const id of posted ?? []) {
        const cb = this.waiting.get(id)
        if (!cb) continue
        this.waiting.delete(id)
        cb({ id, type: 'extract', result: { kind: 'error', error: 'worker exited' } })
      }
      posted?.clear()
    }
    this.postedTo.set(w, new Set())
    w.on('error', (e: unknown) => {
      // the worker's own failures are otherwise invisible: search just stays empty
      console.warn('[file-index] worker failed:', e instanceof Error ? e.message : e)
      drop()
    })
    w.on('exit', drop)
    this.worker = w
    return w
  }

  stop(): void {
    this.stopped = true
    if (this.rescanTimer) clearTimeout(this.rescanTimer)
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    this.queue.length = 0
    this.queued.clear()
    void this.worker?.terminate()
    this.worker = null
  }
}
