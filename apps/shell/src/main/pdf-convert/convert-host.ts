/**
 * Host-side runner for local PDF -> Office conversions (UNI-2167).
 *
 * Spawns one Electron `utilityProcess` (or an injected `fork` in unit tests)
 * per conversion attempt, forwards per-page progress, reconstructs
 * `PdfLoadError` with its `code` and `pdfiumError`, and guarantees no orphan
 * processes (utility process or OCR helpers spawned via `spawnSync` inside it)
 * remain after completion, cancel, crash, or `before-quit`.
 */
import { fork as nodeFork, type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MessageChannel } from 'node:worker_threads'
import { killProcessTree } from '@genoffice/electron-utils/process-tree'
import type { PageResult } from '../../../../../packages/pdf2docx/src'
import {
  PdfLoadError,
  type PdfLoadErrorCode,
} from '../../../../../packages/pdf2docx/src/extract/pdfium'
import type { ConvertChildPort, PdfConvertJob, PdfConvertKind } from './convert-child'
import type { PdfConvertFormat } from '../../../../pdf/src/shared/ipc'

export type { PdfConvertChildMessage, PdfConvertJob, PdfConvertKind } from './convert-child'
export * from '@genoffice/electron-utils/process-tree'

/**
 * Default per-message inactivity timeout (3 minutes: covers 90 s Tesseract + 30 s system OCR).
 * Armed only after the first `progress` message arrives: before that, the initial
 * whole-document extraction pass in @genoffice/pdf2docx runs without progress messages
 * and may legitimately take longer on large PDFs (the user's Cancel button is the
 * remedy for a stuck initial extraction; R1-11).
 */
const DEFAULT_WATCHDOG_MS = 180_000

export class PdfConvertCancelled extends Error {
  readonly code = 'cancelled' as const

  constructor(message = 'PDF conversion was cancelled') {
    super(message)
    this.name = 'PdfConvertCancelled'
  }
}

export class PdfConvertCrashed extends Error {
  readonly code = 'crashed' as const
  readonly exitCode: number | null

  constructor(exitCode: number | null, detail?: string) {
    super(
      detail ??
        `PDF conversion process exited unexpectedly without a result (exit code ${exitCode ?? 'unknown'})`,
    )
    this.name = 'PdfConvertCrashed'
    this.exitCode = exitCode
  }
}

export type ConvertChildMessageListener = (message: unknown) => void
export type ConvertChildExitListener = (code: number | null) => void
export type ConvertChildSpawnListener = () => void

export interface ConvertChildProcess {
  readonly pid: number | undefined
  /**
   * When true, the process spawns asynchronously and emits `'spawn'` once its
   * OS PID is assigned (or `'exit'` if spawn fails). Electron `utilityProcess`
   * instances (which expose `stdout`/`stderr`) are detected automatically;
   * custom test fork adapters with asynchronous PID assignment can set this
   * flag or expose `stdout`/`stderr` to defer `postMessage(job)` until `'spawn'`.
   */
  readonly awaitsSpawn?: boolean
  postMessage(message: PdfConvertJob): void
  on(event: 'message', listener: ConvertChildMessageListener): unknown
  on(event: 'exit', listener: ConvertChildExitListener): unknown
  on(event: 'spawn', listener: ConvertChildSpawnListener): unknown
  off?(event: 'message', listener: ConvertChildMessageListener): unknown
  off?(event: 'exit', listener: ConvertChildExitListener): unknown
  off?(event: 'spawn', listener: ConvertChildSpawnListener): unknown
  removeListener?(event: 'message', listener: ConvertChildMessageListener): unknown
  removeListener?(event: 'exit', listener: ConvertChildExitListener): unknown
  removeListener?(event: 'spawn', listener: ConvertChildSpawnListener): unknown
  kill(): boolean
}

export type PdfConvertForkFn = (modulePath: string) => ConvertChildProcess

export interface PdfConvertHostResult {
  kind: PdfConvertKind
  bytes: Uint8Array
  pages: number
  warnings: string[]
  pageResults: PageResult[]
  scannedDocument: boolean
}

export interface RunPdfConvertOptions {
  onProgress?: (page: number, total: number) => void
  signal?: AbortSignal
  fork?: PdfConvertForkFn
  modulePath?: string
  /** Per-message inactivity timeout in ms (default 180_000; <= 0 disables). */
  watchdogMs?: number
  /** Optional process-tree killer override for lifecycle fault-injection tests (R2-2 / R1-12). */
  killTree?: (pid: number | undefined, rootAlreadyExited: boolean) => void
}

export interface CommitPdfConvertPhaseContext {
  isAborted(): boolean
  disableCancel(): void
  closePasswordDialog(): void
  sendDoneProgress(): void
  resetProgressBar(): void
}

/**
 * Execute the non-cancellable commit boundary (R1-7 + FE-R1-2):
 * Called immediately after the conversion child returns its result bytes and
 * before `atomicWriteFile`. If already aborted, returns `false` so nothing is
 * written. Otherwise disables `convertCancel`, closes the password dialog,
 * emits the single `{ done: true }` progress event, and resets the window
 * progress bar before disk write and completion notice dialogs run.
 */
export function beginPdfConvertCommitPhase(ctx: CommitPdfConvertPhaseContext): boolean {
  if (ctx.isAborted()) return false
  ctx.disableCancel()
  ctx.closePasswordDialog()
  ctx.sendDoneProgress()
  ctx.resetProgressBar()
  return true
}

export interface PdfConvertExportResultBase {
  pageResults: PageResult[]
  scannedDocument: boolean
}

export interface PdfConvertExportProgressEvent {
  format: PdfConvertFormat
  page: number
  total: number
  done?: boolean
}

export interface PdfConvertExportFlowDeps<
  TDocx extends PdfConvertExportResultBase = PdfConvertExportResultBase & { docx: Uint8Array },
  TPptx extends PdfConvertExportResultBase = PdfConvertExportResultBase & { pptx: Uint8Array },
  TXlsx extends PdfConvertExportResultBase = PdfConvertExportResultBase & { xlsx: Uint8Array },
> {
  kind: PdfConvertKind
  /** User-facing target when the docx engine feeds a Markdown or HTML export. */
  format?: PdfConvertFormat
  pdfPath: string
  senderId?: number | null
  prepareTarget: () => Promise<string | null>
  isHostDestroyed?: () => boolean
  setProgressBar: (value: number) => void
  sendProgress: (payload: PdfConvertExportProgressEvent) => void
  closePasswordDialog: () => void
  promptPassword: (retry: boolean, onUserCancel: () => void) => Promise<string | null>
  convertDocx: (
    pdfPath: string,
    promptPassword: (retry: boolean) => Promise<string | null>,
    onProgress: (page: number, total: number) => void,
    signal: AbortSignal,
  ) => Promise<TDocx | null>
  convertPptx: (
    pdfPath: string,
    promptPassword: (retry: boolean) => Promise<string | null>,
    onProgress: (page: number, total: number) => void,
    signal: AbortSignal,
  ) => Promise<TPptx | null>
  convertXlsx: (
    pdfPath: string,
    promptPassword: (retry: boolean) => Promise<string | null>,
    onProgress: (page: number, total: number) => void,
    signal: AbortSignal,
  ) => Promise<TXlsx | null>
  writeDocx: (target: string, result: TDocx) => Promise<void>
  writePptx: (target: string, result: TPptx) => Promise<void>
  writeXlsx: (target: string, result: TXlsx) => Promise<void>
  showDocxNotice: (result: TDocx) => Promise<void>
  showPptxNotice: (result: TPptx) => Promise<void>
  showXlsxNotice: (result: TXlsx) => Promise<void>
  showError: (err: unknown) => void
}

/** AbortController for the in-flight PDF -> Office conversion (cancelled via pdf:convert-cancel) */
let activePdfConvertController: AbortController | null = null
/** WebContents ID of the PDF tab that initiated the active conversion (null when started from Desk) */
let activePdfConvertSenderId: number | null = null

/**
 * Cancel the active PDF -> Office export if the IPC sender matches the tab that
 * started it (or the active PDF tab when started without an explicit sender ID)
 * and the export has not yet entered its non-cancellable commit phase (R1-7 / R2-4).
 */
export function cancelActivePdfConvert(
  senderId: number,
  activeTabSenderId?: number,
  closePasswordDialog?: () => void,
): boolean {
  if (
    activePdfConvertSenderId !== null
      ? senderId !== activePdfConvertSenderId
      : activeTabSenderId !== senderId
  ) {
    return false
  }
  if (!activePdfConvertController) return false
  activePdfConvertController.abort()
  closePasswordDialog?.()
  return true
}

/**
 * Shared PDF -> Office export orchestration across all three formats (`docx`,
 * `pptx`, `xlsx`), used by `convertPdfToOffice` in `apps/shell/src/main/index.ts`
 * (R1-7, FE-R1-2, R2-4):
 * - Tracks the active `AbortController` and sender ID for `cancelActivePdfConvert`.
 * - Enters the non-cancellable commit phase immediately after conversion
 *   completes and BEFORE `atomicWriteFile` or any completion notice dialog runs:
 *   disables `convertCancel`, closes the password dialog, emits `done: true`
 *   once, and resets the window progress bar to `-1`.
 * - Guarantees `done: true` is never sent a second time in `finally`.
 */
export async function runPdfConvertExportFlow<
  TDocx extends PdfConvertExportResultBase,
  TPptx extends PdfConvertExportResultBase,
  TXlsx extends PdfConvertExportResultBase,
>(deps: PdfConvertExportFlowDeps<TDocx, TPptx, TXlsx>): Promise<string | null> {
  const { kind, pdfPath, format = kind } = deps
  const abortController = new AbortController()
  activePdfConvertController = abortController
  activePdfConvertSenderId = deps.senderId ?? null
  let lastPage = 0
  let lastTotal = 0
  let progressStarted = false
  let progressSettled = false
  let committed = false

  const enterCommitPhase = (): boolean =>
    beginPdfConvertCommitPhase({
      isAborted: () => abortController.signal.aborted,
      disableCancel: () => {
        committed = true
        if (activePdfConvertController === abortController) {
          activePdfConvertController = null
        }
      },
      closePasswordDialog: () => deps.closePasswordDialog(),
      sendDoneProgress: () => {
        if (progressStarted && !progressSettled) {
          progressSettled = true
          deps.sendProgress({ format, page: lastPage, total: lastTotal, done: true })
        }
      },
      resetProgressBar: () => {
        if (!deps.isHostDestroyed?.()) {
          deps.setProgressBar(-1)
        }
      },
    })

  try {
    const target = await deps.prepareTarget()
    if (!target || deps.isHostDestroyed?.()) return null
    deps.setProgressBar(2)
    progressStarted = true
    deps.sendProgress({ format, page: 0, total: 0 })

    const promptPassword = (retry: boolean) =>
      deps.promptPassword(retry, () => {
        if (!committed) {
          abortController.abort()
        }
      })

    const onProgress = (page: number, total: number) => {
      lastPage = page
      lastTotal = total
      if (!deps.isHostDestroyed?.() && total > 0) {
        deps.setProgressBar(page / total)
      }
      deps.sendProgress({ format, page, total })
    }

    if (kind === 'docx') {
      const result = await deps.convertDocx(
        pdfPath,
        promptPassword,
        onProgress,
        abortController.signal,
      )
      if (result === null || !enterCommitPhase()) return null
      await deps.writeDocx(target, result)
      await deps.showDocxNotice(result)
    } else if (kind === 'pptx') {
      const result = await deps.convertPptx(
        pdfPath,
        promptPassword,
        onProgress,
        abortController.signal,
      )
      if (result === null || !enterCommitPhase()) return null
      await deps.writePptx(target, result)
      await deps.showPptxNotice(result)
    } else {
      const result = await deps.convertXlsx(
        pdfPath,
        promptPassword,
        onProgress,
        abortController.signal,
      )
      if (result === null || !enterCommitPhase()) return null
      await deps.writeXlsx(target, result)
      await deps.showXlsxNotice(result)
    }
    return target
  } catch (err) {
    if (!committed && (err instanceof PdfConvertCancelled || abortController.signal.aborted)) {
      return null
    }
    if (!deps.isHostDestroyed?.()) {
      deps.showError(err)
    }
    return null
  } finally {
    if (progressStarted && !progressSettled) {
      progressSettled = true
      deps.sendProgress({ format, page: lastPage, total: lastTotal, done: true })
    }
    if (activePdfConvertController === abortController) {
      activePdfConvertController = null
    }
    activePdfConvertSenderId = null
    deps.closePasswordDialog()
    if (!committed && !deps.isHostDestroyed?.()) {
      deps.setProgressBar(-1)
    }
  }
}

export interface PdfConvertErrorDetailCopy {
  encrypted: string
  unsupported: string
  corrupt: string
  crashed: string
}

/**
 * Map a PDF -> Office conversion failure to the user-facing error dialog
 * `detail` string. Structured `PdfLoadError` codes and `PdfConvertCrashed`
 * map to localized strings; `PdfConvertCrashed` retains the technical failure
 * message in the console log.
 */
export function formatPdfConvertErrorDetail(
  err: unknown,
  copy: PdfConvertErrorDetailCopy,
  logCrash: (technicalMessage: string) => void = (msg) => {
    console.error('[shell] pdf convert crashed:', msg)
  },
): string {
  if (err instanceof PdfLoadError) {
    if (err.code === 'password-required') return copy.encrypted
    if (err.code === 'unsupported') return copy.unsupported
    return copy.corrupt
  }
  if (err instanceof PdfConvertCrashed) {
    logCrash(err.message)
    return copy.crashed
  }
  return err instanceof Error ? err.message : String(err)
}

/**
 * Build a `PdfConvertForkFn` backed by Node's `child_process.fork` (with V8
 * structured-clone serialization so `Uint8Array` transfers in binary). Used by
 * unit tests to drive `runPdfConvertJob` with real OS child processes.
 */
export function createNodeChildProcessFork(
  overrideModulePath?: string,
  execArgv?: string[],
): PdfConvertForkFn {
  return (defaultModulePath: string): ConvertChildProcess => {
    const target = overrideModulePath ?? defaultModulePath
    const child: ChildProcess = nodeFork(target, [], {
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { ...process.env, PDF_CONVERT_CHILD_ENTRY: '1' },
      ...(execArgv ? { execArgv } : {}),
    })
    return {
      get pid() {
        return child.pid
      },
      postMessage(msg: PdfConvertJob) {
        if (child.connected) {
          child.send(msg)
        }
      },
      on(
        event: 'message' | 'exit' | 'spawn',
        listener:
          ConvertChildMessageListener | ConvertChildExitListener | ConvertChildSpawnListener,
      ) {
        if (event === 'message') {
          child.on('message', listener as ConvertChildMessageListener)
        } else if (event === 'exit') {
          child.on('exit', listener as ConvertChildExitListener)
        } else {
          child.on('spawn', listener as ConvertChildSpawnListener)
        }
        return this
      },
      off(
        event: 'message' | 'exit' | 'spawn',
        listener:
          ConvertChildMessageListener | ConvertChildExitListener | ConvertChildSpawnListener,
      ) {
        if (event === 'message') {
          child.off('message', listener as ConvertChildMessageListener)
        } else if (event === 'exit') {
          child.off('exit', listener as ConvertChildExitListener)
        } else {
          child.off('spawn', listener as ConvertChildSpawnListener)
        }
        return this
      },
      removeListener(
        event: 'message' | 'exit' | 'spawn',
        listener:
          ConvertChildMessageListener | ConvertChildExitListener | ConvertChildSpawnListener,
      ) {
        if (event === 'message') {
          child.removeListener('message', listener as ConvertChildMessageListener)
        } else if (event === 'exit') {
          child.removeListener('exit', listener as ConvertChildExitListener)
        } else {
          child.removeListener('spawn', listener as ConvertChildSpawnListener)
        }
        return this
      },
      kill() {
        return child.kill('SIGKILL')
      },
    }
  }
}

/**
 * In-process MessageChannel adapter used only when running inside Vitest (no
 * Electron `utilityProcess` and no custom `fork` passed). Exercises the full
 * message serialization / error round-trip protocol.
 */
function createInProcessFork(): ConvertChildProcess {
  const { port1, port2 } = new MessageChannel()
  const emitter = new EventEmitter()
  let closed = false

  port1.on('message', (msg) => {
    if (!closed) emitter.emit('message', msg)
  })
  const childSpec = './convert-child'
  // Dynamic import only in Vitest (where Electron utilityProcess is absent) so the
  // shell main bundle never statically links the child entry into index.js.
  void (
    import(/* @vite-ignore */ childSpec) as Promise<{
      attachConvertChild(port: ConvertChildPort, keepAliveForHostKill?: boolean): void
    }>
  ).then(({ attachConvertChild }) => {
    if (closed) return
    attachConvertChild(
      {
        on: (_event, listener) => port2.on('message', listener),
        postMessage: (msg) => {
          if (!closed) port2.postMessage(msg)
        },
      },
      false,
    )
  })
  return {
    get pid() {
      return undefined
    },
    postMessage(msg: PdfConvertJob) {
      if (!closed) port1.postMessage(msg)
    },
    on(
      event: 'message' | 'exit' | 'spawn',
      listener: ConvertChildMessageListener | ConvertChildExitListener | ConvertChildSpawnListener,
    ) {
      emitter.on(event, listener)
      return this
    },
    off(
      event: 'message' | 'exit' | 'spawn',
      listener: ConvertChildMessageListener | ConvertChildExitListener | ConvertChildSpawnListener,
    ) {
      emitter.off(event, listener)
      return this
    },
    removeListener(
      event: 'message' | 'exit' | 'spawn',
      listener: ConvertChildMessageListener | ConvertChildExitListener | ConvertChildSpawnListener,
    ) {
      emitter.removeListener(event, listener)
      return this
    },
    kill() {
      if (closed) return false
      closed = true
      port1.close()
      port2.close()
      emitter.emit('exit', 0)
      return true
    },
  }
}

interface ElectronUtilityProcessModule {
  fork(modulePath: string, args?: string[], options?: { serviceName?: string }): ConvertChildProcess
}

function resolveElectronUtilityProcess(): ElectronUtilityProcessModule | null {
  if (!process.versions.electron) return null
  try {
    const req = createRequire(import.meta.url)
    const electron = req('electron') as { utilityProcess?: ElectronUtilityProcessModule }
    if (electron && typeof electron.utilityProcess?.fork === 'function') {
      return electron.utilityProcess
    }
  } catch {
    // not running under Electron main
  }
  return null
}

export function defaultConvertChildModulePath(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  return join(here, 'convert-child.js')
}

const defaultFork: PdfConvertForkFn = (modulePath: string): ConvertChildProcess => {
  const utilityProcess = resolveElectronUtilityProcess()
  if (utilityProcess) {
    return utilityProcess.fork(modulePath, [], { serviceName: 'UniWork PDF Converter' })
  }
  return createInProcessFork()
}

function toUint8Array(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
  }
  if (raw instanceof ArrayBuffer) {
    return new Uint8Array(raw)
  }
  if (
    raw &&
    typeof raw === 'object' &&
    'type' in raw &&
    raw.type === 'Buffer' &&
    'data' in raw &&
    Array.isArray(raw.data)
  ) {
    return Uint8Array.from(raw.data as number[])
  }
  throw new Error('Invalid output bytes received from PDF conversion process')
}

function isPdfLoadErrorCode(code: unknown): code is PdfLoadErrorCode {
  return code === 'password-required' || code === 'corrupt' || code === 'unsupported'
}

function reconstructChildError(msg: Record<string, unknown>): Error {
  const name = typeof msg.name === 'string' && msg.name ? msg.name : 'Error'
  const message = typeof msg.message === 'string' ? msg.message : 'PDF conversion failed'
  const code = msg.code
  const pdfiumError = typeof msg.pdfiumError === 'number' ? msg.pdfiumError : 0

  if (name === 'PdfLoadError' && isPdfLoadErrorCode(code)) {
    return new PdfLoadError(code, pdfiumError)
  }
  const err = new Error(message)
  err.name = name
  if (typeof code === 'string') {
    Object.assign(err, { code })
  }
  if (typeof msg.pdfiumError === 'number') {
    Object.assign(err, { pdfiumError: msg.pdfiumError })
  }
  return err
}

interface LiveJobHandle {
  abortOnQuit(): void
}

interface TerminatingJobHandle {
  forceKill(): void
}

const liveJobs = new Set<LiveJobHandle>()
const terminatingJobs = new Set<TerminatingJobHandle>()

/**
 * Kill all active and still-terminating PDF conversion jobs and their process
 * trees (called on `before-quit`). Covers processes cancelled before their
 * asynchronous `spawn` event has delivered a PID (R1-1).
 */
export function killAllPdfConvertJobs(): void {
  for (const job of [...liveJobs]) {
    job.abortOnQuit()
  }
  for (const job of [...terminatingJobs]) {
    job.forceKill()
  }
}

/** Number of in-flight conversion jobs (exposed for diagnostics and leak tests). */
export function activePdfConvertJobCount(): number {
  return liveJobs.size
}

/** Number of jobs awaiting process exit after cancel/settlement (exposed for tests). */
export function terminatingPdfConvertJobCount(): number {
  return terminatingJobs.size
}

function detachListener(
  child: ConvertChildProcess,
  event: 'message' | 'exit' | 'spawn',
  listener: ConvertChildMessageListener | ConvertChildExitListener | ConvertChildSpawnListener,
): void {
  if (typeof child.off === 'function') {
    if (event === 'message') child.off('message', listener as ConvertChildMessageListener)
    else if (event === 'exit') child.off('exit', listener as ConvertChildExitListener)
    else child.off('spawn', listener as ConvertChildSpawnListener)
  } else if (typeof child.removeListener === 'function') {
    if (event === 'message')
      child.removeListener('message', listener as ConvertChildMessageListener)
    else if (event === 'exit') child.removeListener('exit', listener as ConvertChildExitListener)
    else child.removeListener('spawn', listener as ConvertChildSpawnListener)
  }
}

/**
 * Run one PDF -> Office conversion attempt in a child process.
 */
export function runPdfConvertJob(
  job: PdfConvertJob,
  options: RunPdfConvertOptions = {},
): Promise<PdfConvertHostResult> {
  const {
    onProgress,
    signal,
    fork = defaultFork,
    modulePath = defaultConvertChildModulePath(),
    watchdogMs = DEFAULT_WATCHDOG_MS,
    killTree = (pid, rootAlreadyExited) => killProcessTree(pid, rootAlreadyExited),
  } = options

  if (signal?.aborted) {
    return Promise.reject(new PdfConvertCancelled())
  }

  let resolve!: (value: PdfConvertHostResult) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<PdfConvertHostResult>((res, rej) => {
    resolve = res
    reject = rej
  })
  let child: ConvertChildProcess
  try {
    child = fork(modulePath)
  } catch (err) {
    reject(err instanceof Error ? err : new Error(String(err)))
    return promise
  }
  let settled = false
  let terminationRequested = false
  let exited = false
  let jobDispatched = false
  let capturedPid: number | undefined = child.pid
  let watchdogTimer: NodeJS.Timeout | null = null

  const clearWatchdog = () => {
    if (watchdogTimer !== null) {
      clearTimeout(watchdogTimer)
      watchdogTimer = null
    }
  }

  const finalizeExitOwnership = () => {
    if (exited) return
    exited = true
    terminatingJobs.delete(terminatingHandle)
    detachListener(child, 'spawn', onSpawn)
    detachListener(child, 'exit', onExit)
  }

  const performKillNow = (rootAlreadyExited: boolean) => {
    if (typeof child.pid === 'number' && child.pid > 0) {
      capturedPid = child.pid
    }
    const pid = child.pid ?? capturedPid
    if (typeof pid === 'number' && pid > 0) {
      killTree(pid, rootAlreadyExited)
    }
    if (rootAlreadyExited) {
      finalizeExitOwnership()
      return
    }
    try {
      child.kill()
    } catch {
      // already exited or failed synchronously
    }
    // Keep `terminatingHandle` in `terminatingJobs` and keep the `'spawn'` and
    // `'exit'` listeners attached until the process has actually emitted `'exit'`
    // (`onExit` -> `finalizeExitOwnership()`), never releasing ownership merely
    // because a PID exists or a kill was requested (R2-2). Failed termination
    // attempts stay registered so `killAllPdfConvertJobs()` retries them.
  }

  const requestTermination = (rootAlreadyExited = false) => {
    terminationRequested = true
    if (!rootAlreadyExited && !exited) {
      terminatingJobs.add(terminatingHandle)
    }
    performKillNow(rootAlreadyExited)
  }

  const cleanupActiveJob = () => {
    clearWatchdog()
    liveJobs.delete(liveHandle)
    detachListener(child, 'message', onMessage)
    signal?.removeEventListener('abort', onAbort)
  }

  const armWatchdog = () => {
    clearWatchdog()
    if (watchdogMs <= 0) return
    watchdogTimer = setTimeout(() => {
      if (settled) return
      settled = true
      cleanupActiveJob()
      requestTermination(false)
      reject(
        new PdfConvertCrashed(
          null,
          `PDF conversion process timed out after ${watchdogMs}ms without progress`,
        ),
      )
    }, watchdogMs)
    watchdogTimer.unref?.()
  }

  const dispatchJobIfReady = () => {
    if (jobDispatched || settled || terminationRequested || exited) return
    jobDispatched = true
    try {
      child.postMessage(job)
      if (typeof child.pid === 'number' && child.pid > 0) {
        capturedPid = child.pid
      }
    } catch (err) {
      if (!settled) {
        settled = true
        cleanupActiveJob()
        requestTermination(false)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    }
  }

  const onSpawn = () => {
    if (typeof child.pid === 'number' && child.pid > 0) {
      capturedPid = child.pid
    }
    if (settled || terminationRequested) {
      performKillNow(false)
      return
    }
    dispatchJobIfReady()
  }

  const onAbort = () => {
    if (settled) return
    settled = true
    cleanupActiveJob()
    requestTermination(false)
    reject(new PdfConvertCancelled())
  }

  const onExit = (code: number | null) => {
    if (typeof child.pid === 'number' && child.pid > 0) {
      capturedPid = child.pid
    }
    if (settled) {
      finalizeExitOwnership()
      return
    }
    settled = true
    cleanupActiveJob()
    requestTermination(true)
    reject(new PdfConvertCrashed(typeof code === 'number' ? code : null))
  }

  const onMessage = (raw: unknown) => {
    if (settled) return
    if (typeof child.pid === 'number' && child.pid > 0) {
      capturedPid = child.pid
    }

    const unwrapped =
      raw && typeof raw === 'object' && 'data' in raw && !('type' in raw) ? raw.data : raw
    if (!unwrapped || typeof unwrapped !== 'object' || !('type' in unwrapped)) return
    const msg = unwrapped as Record<string, unknown>

    if (msg.type === 'progress') {
      // Arm the inactivity watchdog on the first progress message and reset it on
      // each subsequent progress message (R1-11).
      armWatchdog()
      if (
        typeof msg.page === 'number' &&
        Number.isFinite(msg.page) &&
        typeof msg.total === 'number' &&
        Number.isFinite(msg.total)
      ) {
        onProgress?.(msg.page, msg.total)
      }
      return
    }

    if (msg.type === 'result') {
      let bytes: Uint8Array
      try {
        bytes = toUint8Array(msg.bytes)
      } catch (err) {
        settled = true
        cleanupActiveJob()
        requestTermination(false)
        reject(err instanceof Error ? err : new Error(String(err)))
        return
      }
      settled = true
      cleanupActiveJob()
      requestTermination(false)
      const kind =
        msg.kind === 'docx' || msg.kind === 'pptx' || msg.kind === 'xlsx' ? msg.kind : job.kind
      const pages = typeof msg.pages === 'number' && Number.isFinite(msg.pages) ? msg.pages : 0
      const warnings = Array.isArray(msg.warnings)
        ? msg.warnings.filter((w): w is string => typeof w === 'string')
        : []
      const pageResults = Array.isArray(msg.pageResults) ? (msg.pageResults as PageResult[]) : []
      const scannedDocument = msg.scannedDocument === true
      resolve({
        kind,
        bytes,
        pages,
        warnings,
        pageResults,
        scannedDocument,
      })
      return
    }

    if (msg.type === 'error') {
      settled = true
      cleanupActiveJob()
      requestTermination(false)
      reject(reconstructChildError(msg))
    }
  }

  const liveHandle: LiveJobHandle = {
    abortOnQuit: onAbort,
  }
  const terminatingHandle: TerminatingJobHandle = {
    forceKill: () => performKillNow(false),
  }
  liveJobs.add(liveHandle)

  child.on('message', onMessage)
  child.on('exit', onExit)
  if (typeof child.on === 'function') {
    child.on('spawn', onSpawn)
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  // If the fork adapter already has a PID synchronously (e.g. Node child_process.fork),
  // dispatch the job immediately. If `pid` is initially undefined on an async-spawning
  // process (Electron utilityProcess or a test adapter with `awaitsSpawn: true`),
  // wait for `'spawn'` before calling `postMessage(job)` so a pre-spawn cancel or
  // quit never delivers the job to an untracked process (R1-1).
  const isAsyncSpawnProcess =
    child.awaitsSpawn === true ||
    'stdout' in child ||
    'stderr' in child ||
    child.constructor?.name === 'UtilityProcess'

  if (typeof child.pid === 'number' && child.pid > 0) {
    dispatchJobIfReady()
  } else if (!isAsyncSpawnProcess) {
    // In-process MessageChannel / synchronous EventEmitter test mocks have
    // `pid === undefined` permanently and do not emit `'spawn'`.
    dispatchJobIfReady()
  }

  return promise
}
