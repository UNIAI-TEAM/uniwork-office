import { randomUUID } from 'node:crypto'
import { isUniworkDocError, UniworkDocError } from '../uniwork-docs/errors'
import { blankDocuments } from '../uniwork-docs/blank-documents'
import type { EditLockHeartbeat, EditLockTenure, UniworkEditLockClient } from './client'

/**
 * One desktop edit-lock session per open bound path (UNI-1645 EL-1(b)).
 * Clock and timers are injectable so tests stay deterministic.
 */

export type EditLockSessionPhase =
  'acquiring' | 'held' | 'other' | 'self_elsewhere' | 'free' | 'lost' | 'unreachable' | 'none'

export type EditLockLostReason =
  | 'released'
  | 'expired'
  | 'taken_over'
  | 'handed_over'
  | 'access_lost'
  | 'document_archived'
  | 'moved_here'
  | 'session_revoked'
  | 'member_deactivated'
  | 'organization_suspended'
  | 'document_deleted'
  | 'unknown'

export interface EditLockSessionView {
  phase: EditLockSessionPhase
  holderName: string | null
  since: string | null
  lostReason?: EditLockLostReason
  byName?: string | null
  /** after a lost lock: a read found nobody holding the page */
  lockFree?: boolean
}

/** the session's HTTP surface (the edit-lock client, or a test fake) */
export interface EditLockTransport {
  getState(documentId: string): Promise<import('./client').EditLockState>
  acquire(
    input: { documentId: string; editorId: string },
    moveFromSelf?: boolean,
  ): Promise<EditLockTenure>
  heartbeat(input: { documentId: string; lockId: string }): Promise<EditLockHeartbeat>
  release(input: { documentId: string; lockId: string }): Promise<void>
}

export interface EditLockSessionOptions {
  documentId: string
  path: string
  editorId: string
  transport: EditLockTransport
  clock?: { now(): number }
  /** default: setTimeout; tests inject fake-timer sleep */
  sleep?(ms: number): Promise<void>
  isOnline?(): boolean
  isSignedIn?(): boolean
  onChange?(view: EditLockSessionView): void
}

/** the right to the page is gone with these, not only the lock: only a new acquire checks it again */
const RIGHT_GONE: ReadonlySet<EditLockLostReason> = new Set([
  'access_lost',
  'session_revoked',
  'member_deactivated',
  'organization_suspended',
  'document_deleted',
  'document_archived',
])

const DEFAULT_HEARTBEAT_MS = 30_000
const DEFAULT_TTL_MS = 120_000
const SETTLE_MS = 300
const POLL_MS = 30_000

export function newEditorId(): string {
  return randomUUID()
}

export function asEditLockTransport(client: UniworkEditLockClient): EditLockTransport {
  return {
    getState: (documentId) => client.getState(documentId),
    acquire: (input, moveFromSelf) =>
      client.acquire({ ...input, ...(moveFromSelf ? { moveFromSelf: true } : {}) }),
    heartbeat: (input) => client.heartbeat(input),
    release: (input) => client.release(input),
  }
}

function arm(fn: () => void, ms: number): { cancel(): void } {
  const timer = setTimeout(fn, ms)
  ;(timer as { unref?: () => void }).unref?.()
  return { cancel: () => clearTimeout(timer) }
}

export class EditLockSession {
  readonly editorId: string
  readonly documentId: string
  readonly path: string
  private readonly transport: EditLockTransport
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly online: () => boolean
  private readonly signedIn: () => boolean
  private readonly onChange?: (view: EditLockSessionView) => void
  private state: EditLockSessionView = {
    phase: 'none',
    holderName: null,
    since: null,
  }
  private tenure: EditLockTenure | null = null
  private lastOk = 0
  private heartbeatMs = DEFAULT_HEARTBEAT_MS
  private ttlMs = DEFAULT_TTL_MS
  private beatTimer: { cancel(): void } | null = null
  private deadlineTimer: { cancel(): void } | null = null
  private pollTimer: { cancel(): void } | null = null
  private beating = false
  private pendingBeat = false
  private disposed = false
  private op = 0
  /** reads of who has a lost page, to know the newest */
  private reads = 0
  private releaseWarned = false
  private acquiring = false
  /** in-flight acquire; ensureHeldBeforeCommit awaits this instead of returning mid-flight */
  private acquireInFlight: Promise<boolean> | null = null
  constructor(opts: EditLockSessionOptions) {
    this.documentId = opts.documentId
    this.path = opts.path
    this.editorId = opts.editorId
    this.transport = opts.transport
    this.now = () => opts.clock?.now() ?? Date.now()
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.online = opts.isOnline ?? (() => true)
    this.signedIn = opts.isSignedIn ?? (() => true)
    this.onChange = opts.onChange
  }

  view(): EditLockSessionView {
    return this.state
  }

  lockId(): string | null {
    return this.state.phase === 'held' ? (this.tenure?.lockId ?? null) : null
  }

  isEditable(): boolean {
    return (
      this.state.phase !== 'other' &&
      this.state.phase !== 'self_elsewhere' &&
      this.state.phase !== 'free' &&
      this.state.phase !== 'lost'
    )
  }

  isReadOnly(): boolean {
    return !this.isEditable()
  }

  async acquire(moveFromSelf = false): Promise<void> {
    await this.beginAcquire(moveFromSelf, null)
  }

  /**
   * "Sửa ở đây": R2, with move_from_self only from self_elsewhere. Never automatic.
   * EL-1(b) fix6 (VEL-3): returns `false` when R2 fails by network / timeout / 5xx
   * (keeping the previous read-only phase instead of switching to `'unreachable'`).
   */
  async editHere(): Promise<boolean> {
    if (this.state.phase === 'self_elsewhere') {
      return this.beginAcquire(true, this.state)
    }
    if (
      this.state.phase === 'other' ||
      this.state.phase === 'free' ||
      this.state.phase === 'lost'
    ) {
      return this.beginAcquire(false, this.state)
    }
    if (this.state.phase === 'unreachable' || this.state.phase === 'none') {
      return this.beginAcquire(false, null)
    }
    if (this.state.phase === 'acquiring') {
      return this.acquireInFlight ? await this.acquireInFlight : false
    }
    return true
  }

  private async beginAcquire(
    moveFromSelf: boolean,
    keepOnTransientFailure: EditLockSessionView | null,
  ): Promise<boolean> {
    if (this.disposed) return false
    if (this.state.phase === 'held' && !moveFromSelf) return true
    if (this.acquiring && !moveFromSelf && keepOnTransientFailure === null) {
      return this.acquireInFlight ? await this.acquireInFlight : false
    }
    const op = ++this.op
    this.acquiring = true
    this.clearTimers()
    this.setState({
      phase: 'acquiring',
      holderName: null,
      since: null,
      lostReason: undefined,
      byName: undefined,
    })
    const work = this.runAcquire(op, moveFromSelf, false, keepOnTransientFailure).finally(() => {
      if (op === this.op) {
        this.acquiring = false
        this.acquireInFlight = null
      }
    })
    this.acquireInFlight = work
    return work
  }

  /**
   * Q2: the dispatcher / save-coordinator awaits this before the first queued
   * commit of an unreachable path. Granted -> 'held'; 423 -> 'park'.
   */
  async ensureHeldBeforeCommit(): Promise<'held' | 'park' | 'proceed'> {
    if (this.state.phase === 'unreachable' || this.state.phase === 'acquiring') {
      await this.acquire(false)
    }
    if (this.state.phase === 'held') return 'held'
    if (
      this.state.phase === 'other' ||
      this.state.phase === 'self_elsewhere' ||
      this.state.phase === 'free' ||
      this.state.phase === 'lost'
    ) {
      return 'park'
    }
    return 'proceed'
  }

  async wake(): Promise<void> {
    if (this.disposed) return
    switch (this.state.phase) {
      case 'held':
        if (this.expireIfDue()) return
        await this.beat()
        return
      case 'other':
        if (this.online() && this.signedIn()) {
          await this.poll()
          this.armPoll()
        }
        return
      case 'unreachable':
        if (this.online() && this.signedIn()) await this.acquire(false)
        return
      case 'lost':
        if (this.online() && this.signedIn()) await this.look()
        return
      default:
        return
    }
  }

  /** a lost lock does not say who has the page now: this reads it, and asks for nothing */
  async look(): Promise<void> {
    if (this.disposed || this.state.phase !== 'lost') return
    // who has it says nothing about a right that is gone, and would end in offering the page
    if (RIGHT_GONE.has(this.state.lostReason!)) return
    const op = this.op
    // wake and focus read side by side: only the newest read counts, also when it fails
    const read = ++this.reads
    try {
      const { lock } = await this.transport.getState(this.documentId)
      if (op !== this.op || read !== this.reads || this.disposed || this.state.phase !== 'lost')
        return
      if (lock) this.follow(lock)
      else this.setState({ lockFree: true })
    } catch {
      // who has it is unread: what an earlier read found no longer stands. The next wake asks again
      if (
        op === this.op &&
        read === this.reads &&
        this.state.phase === 'lost' &&
        this.state.lockFree
      )
        this.setState({ lockFree: false })
    }
  }

  private follow(lock: { heldByMe: boolean; holderName: string | null; since: string | null }) {
    this.setState({
      phase: lock.heldByMe ? 'self_elsewhere' : 'other',
      holderName: lock.holderName,
      since: lock.since,
    })
    this.armPoll()
  }

  async release(): Promise<void> {
    if (this.disposed) return
    this.op += 1
    // a request still out is void: the next one asks again
    this.acquiring = false
    this.acquireInFlight = null
    this.clearTimers()
    const lock = this.state.phase === 'held' ? this.tenure : null
    // never on 'lost'
    if (this.state.phase === 'lost' || !lock) {
      this.setState({ phase: 'none', holderName: null, since: null })
      return
    }
    this.setState({ phase: 'none', holderName: null, since: null })
    this.tenure = null
    try {
      await this.transport.release({ documentId: this.documentId, lockId: lock.lockId })
    } catch (error) {
      if (!this.releaseWarned) {
        this.releaseWarned = true
        console.warn(
          `uniwork edit-lock: release failed for ${this.documentId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        )
      }
    }
  }

  /** `sentLockId`: the lock the refused write was sent under */
  markLostFromCommit(error: UniworkDocError, sentLockId?: string): void {
    if (this.disposed || this.state.phase !== 'held') return
    // an answer about an older lock says nothing of the one held now
    if (sentLockId && this.tenure?.lockId !== sentLockId) return
    this.op += 1
    this.lose(error.lostReason ?? 'unknown', error.byName ?? error.editLock?.holderName ?? null)
  }

  dispose(): void {
    this.disposed = true
    this.op += 1
    this.clearTimers()
  }

  private async runAcquire(
    op: number,
    moveFromSelf: boolean,
    retried: boolean,
    keepOnTransientFailure: EditLockSessionView | null,
  ): Promise<boolean> {
    const sentAt = this.now()
    try {
      const lock = await this.transport.acquire(
        { documentId: this.documentId, editorId: this.editorId },
        moveFromSelf,
      )
      // a blank document is discarded only when every lock given for it is named
      blankDocuments.lockGranted(this.documentId, lock.lockId)
      if (op !== this.op || this.disposed) {
        // the server answers one editor with one tenure: a newer request may be on this very lock
        if (this.disposed || (!this.acquiring && this.lockId() !== lock.lockId)) {
          await this.transport
            .release({ documentId: this.documentId, lockId: lock.lockId })
            .catch(() => undefined)
        }
        return false
      }
      this.grant(lock, sentAt)
      return true
    } catch (error) {
      if (op !== this.op || this.disposed) return false
      if (isUniworkDocError(error) && error.code === 'edit_locked') {
        const heldByMe = error.editLock?.heldByMe === true
        if (heldByMe && !moveFromSelf && !retried) {
          await this.sleep(SETTLE_MS)
          if (op !== this.op || this.disposed) return false
          return this.runAcquire(op, moveFromSelf, true, keepOnTransientFailure)
        }
        this.clearTimers()
        this.setState({
          phase: heldByMe ? 'self_elsewhere' : 'other',
          holderName: error.editLock?.holderName ?? null,
          since: error.editLock?.since ?? null,
        })
        if (!heldByMe) this.armPoll()
        return true
      }
      if (
        isUniworkDocError(error) &&
        (error.code === 'forbidden' ||
          error.code === 'permission_revoked' ||
          error.status === 403 ||
          error.code === 'not_found' ||
          error.status === 404)
      ) {
        this.clearTimers()
        this.setState({ phase: 'none', holderName: null, since: null })
        return true
      }
      if (keepOnTransientFailure !== null) {
        this.restorePreviousAfterFailedEditHere(keepOnTransientFailure)
        return false
      }
      this.applyAcquireUnreachable(error)
      return false
    }
  }

  /**
   * Interim (user 2026-10-18, EL-1b Q2): EL-2 switches offline opens to
   * read-only + offline hold per UNI-1645 D1.
   */
  private applyAcquireUnreachable(_error: unknown): void {
    this.clearTimers()
    this.setState({ phase: 'unreachable', holderName: null, since: null })
  }

  private restorePreviousAfterFailedEditHere(previous: EditLockSessionView): void {
    this.clearTimers()
    this.state = previous
    this.onChange?.(this.state)
    if (previous.phase === 'other') this.armPoll()
  }
  private grant(lock: EditLockTenure, sentAt: number): void {
    this.tenure = lock
    this.heartbeatMs = lock.heartbeatIntervalMs || DEFAULT_HEARTBEAT_MS
    this.ttlMs = lock.ttlMs || DEFAULT_TTL_MS
    this.lastOk = sentAt
    this.clearTimers()
    this.setState({
      phase: 'held',
      holderName: null,
      since: null,
      lostReason: undefined,
      byName: undefined,
    })
    this.scheduleBeat()
  }

  private scheduleBeat(): void {
    this.beatTimer?.cancel()
    this.deadlineTimer?.cancel()
    this.beatTimer = arm(() => void this.beat(), this.heartbeatMs)
    const left = Math.max(0, this.ttlMs - (this.now() - this.lastOk))
    this.deadlineTimer = arm(() => {
      this.expireIfDue()
    }, left)
  }

  private expireIfDue(): boolean {
    if (this.state.phase !== 'held' || this.now() - this.lastOk < this.ttlMs) return false
    this.lose('expired', null)
    return true
  }

  private async beat(): Promise<void> {
    const lock = this.tenure
    if (this.disposed || this.state.phase !== 'held' || !lock) return
    if (this.beating) {
      this.pendingBeat = true
      return
    }
    if (this.expireIfDue()) return
    this.beating = true
    const sentAt = this.now()
    try {
      const hb = await this.transport.heartbeat({
        documentId: this.documentId,
        lockId: lock.lockId,
      })
      if (
        this.state.phase === 'held' &&
        this.tenure?.lockId === lock.lockId &&
        hb.lockId === lock.lockId
      ) {
        this.lastOk = sentAt
        this.tenure = { ...lock, expiresAt: hb.expiresAt }
      }
    } catch (error) {
      if (this.state.phase === 'held' && this.tenure?.lockId === lock.lockId) {
        this.loseFrom(error)
      }
    } finally {
      this.beating = false
    }
    const again = this.pendingBeat
    this.pendingBeat = false
    if (again && this.state.phase === 'held' && !this.disposed) {
      await this.beat()
      return
    }
    if (this.state.phase === 'held' && !this.disposed && !this.expireIfDue()) {
      this.scheduleBeat()
    }
  }

  private loseFrom(error: unknown): boolean {
    if (isUniworkDocError(error) && error.serverCode === 'edit_lock_lost') {
      this.lose(error.lostReason ?? 'unknown', error.byName ?? null)
      return true
    }
    if (isUniworkDocError(error) && (error.code === 'forbidden' || error.code === 'not_found')) {
      this.lose('access_lost', null)
      return true
    }
    return false
  }

  private lose(reason: EditLockLostReason, byName: string | null): void {
    this.clearTimers()
    this.tenure = null
    this.setState({
      phase: 'lost',
      holderName: null,
      since: null,
      lostReason: reason,
      ...(byName ? { byName } : { byName: null }),
    })
  }

  private async poll(): Promise<void> {
    if (this.disposed || this.state.phase !== 'other') return
    if (!this.online() || !this.signedIn()) return
    try {
      const state = await this.transport.getState(this.documentId)
      if (this.disposed || this.state.phase !== 'other') return
      if (!state.lock) {
        this.clearTimers()
        this.setState({ phase: 'free', holderName: null, since: null })
      } else if (
        state.lock.heldByMe ||
        state.lock.holderName !== this.state.holderName ||
        state.lock.since !== this.state.since
      ) {
        this.follow(state.lock)
      }
    } catch {
      // stay in 'other'; the next tick or wake retries
    }
  }

  private armPoll(): void {
    this.pollTimer?.cancel()
    this.pollTimer = null
    if (this.disposed || this.state.phase !== 'other') return
    if (!this.online() || !this.signedIn()) return
    this.pollTimer = arm(() => {
      void this.poll().finally(() => this.armPoll())
    }, POLL_MS)
  }

  private clearTimers(): void {
    this.beatTimer?.cancel()
    this.deadlineTimer?.cancel()
    this.pollTimer?.cancel()
    this.beatTimer = this.deadlineTimer = this.pollTimer = null
  }

  private setState(patch: Partial<EditLockSessionView>): void {
    if (this.disposed) return
    const next: EditLockSessionView = { ...this.state, ...patch }
    if (next.phase !== 'lost') {
      delete next.lostReason
      delete next.byName
      delete next.lockFree
    }
    this.state = next
    this.onChange?.(next)
  }
}
