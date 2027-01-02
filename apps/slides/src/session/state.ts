/**
 * Slides document sessions: the per-client session map, snapshot undo/redo history,
 * history batches (AI runs), AI rollback points and the applied-op journal.
 *
 * A "client" is one renderer attached to a session: an Electron webContents id on the
 * desktop, a frame instance on the web. Two clients on the same file share one Session.
 */
import {
  slideIsDirty,
  type DeckGuide,
  type OpenedPptx,
  type PageMasterKind,
  type Slide,
  type SlideSize,
} from '@genoffice/pptx-engine'
import type { RenderSlide } from '@genoffice/pptx-render'
import type { SlideUpdate } from '../shared/ipc'
import { sessionPlatform } from './platform'
import { buildAllRenderSlides } from './render'

export interface Session {
  path: string
  opened: OpenedPptx
  fitWidthPx: number
  undoStack: HistorySnapshot[]
  redoStack: HistorySnapshot[]
  /** Nested history transaction used to collapse an AI tool/run into one undo step. */
  historyBatch?: {
    depth: number
    /** its owner is still at work: an undo or redo made meanwhile leaves the batch open */
    held: boolean
    /** the newest step there was when it began; by identity, as a full stack keeps its length */
    top: HistorySnapshot | undefined
    before: HistorySnapshot
    /** the steps this held run was closed into by an Undo or Redo made while it worked */
    own: Set<number>
  }
  /** Rollback points for the AI panel's Snapshots list, keyed by id (one per AI run that edited the deck). */
  aiSnapshots?: Map<number, HistorySnapshot>
  /** Grid and Guides choices made in this session, re-applied after a history jump */
  view?: {
    snapToGrid?: boolean
    gridSpacing?: number
    guides?: DeckGuide[]
  }
  /** Opened read-only (the file asked for it and the reader agreed): no transaction is applied */
  readOnly?: boolean
  /** The reader has answered the read-only recommendation of this file */
  readOnlyAsked?: boolean
  /** Edits that only touch archive entries (notes/comments; element-level dirty cannot detect them), reset after save */
  metaDirty?: boolean
  /** Monotonic count of metaDirty transitions, so a save can tell a notes/comments
      edit committed while its write was streaming from one the write carried. */
  metaRev?: number
  /** Transform preview gesture in progress (the first preview already pushed an undo snapshot; later previews/final commit do not) */
  transformPreview?: {
    clientId: number
    target: string
    before: HistorySnapshot
    undo: HistorySnapshot[]
    redo: HistorySnapshot[]
    master?: { partPath: string; slide: Slide }
  }
  /** The part currently edited in master view (exception to the fidelity rule: only that part is written back) */
  masterEdit?: {
    partPath: string
    slide: Slide
    /** the notes or handout master, laid out on the notes page instead of the slide */
    page?: {
      kind: PageMasterKind
      size: SlideSize
      fitWidthPx: number
      /** shown from PowerPoint's default: the part is written by the first edit */
      pending?: boolean
    }
  } | null
  /** A history-state notification is already queued for this session (coalesces per task) */
  historyNotifyScheduled?: boolean
  /** A deck-changed broadcast is already queued for this session (coalesces per task) */
  deckBroadcastScheduled?: boolean
  /** One entry per queued edit; null requires a full resync, otherwise patches coalesce. */
  deckBroadcastUpdates?: Array<SlideUpdate | null>
  /** Monotonic sequence of the last journaled op entry (collab groundwork) */
  opSeq?: number
  /** Applied-op journal, capped ring — the attachment point for a future sync transport */
  opLog?: OpLogEntry[]
}

/** One session per client, keyed by client id (aliased entries share a session). */
export const sessions = new Map<number, Session>()

/** What a slide show reads: an open session, or a linked presentation read from its file */
export type ShowDeck = Pick<Session, 'opened' | 'fitWidthPx' | 'path'>

/** Presentations a running show has followed a link into, per client, the shown one last */
export const linkedDecks = new Map<number, ShowDeck[]>()
/** A linked presentation handed to a show that is not playing it yet: reads are still the caller's */
export const pendingLinkedDecks = new Map<number, ShowDeck>()

export const linkedDeckOf = (id: number): ShowDeck | undefined => {
  const presenter = sessionPlatform().presenterOf?.(id)
  return linkedDecks.get(id)?.at(-1) ?? linkedDecks.get(presenter ?? -1)?.at(-1)
}
export const showDeck = (id: number): ShowDeck | undefined => linkedDeckOf(id) ?? sessions.get(id)
export const deckRead = (id: number, show?: true): ShowDeck | undefined =>
  show ? showDeck(id) : sessions.get(id)

/** Flag an archive-only edit (notes/comments) and advance the save-snapshot counter. */
export function markMetaDirty(session: Session): void {
  session.metaDirty = true
  session.metaRev = (session.metaRev ?? 0) + 1
}

/** Register a fresh session for a client and announce its (empty) history. */
export function createSession(
  clientId: number,
  init: { path: string; opened: OpenedPptx; fitWidthPx: number; recovered?: boolean },
): Session {
  const session: Session = {
    path: init.path,
    opened: init.opened,
    fitWidthPx: init.fitWidthPx,
    undoStack: [],
    redoStack: [],
    ...(init.recovered ? { metaDirty: true } : {}),
  }
  sessions.set(clientId, session)
  scheduleHistoryNotify(session)
  return session
}

export function sessionDirty(session: Session): boolean {
  return !!session.metaDirty || session.opened.deck.slides.some(slideIsDirty)
}

// ── Op journal (collab groundwork) ──────────────────────────────────────
// Every applied transaction appends its records here in order. Snapshot restores
// (undo/redo/AI rollback) append a `reset` marker instead of inverse entries: a
// consumer that cannot invert must full-resync past one. Payloads (e.g. picture
// bytes) are kept verbatim; content-addressing them is the transport layer's job.
export interface OpLogEntry {
  seq: number
  source: 'edit' | 'batch' | 'script' | 'generate' | 'reset'
  ops: Array<{ op: { op: string; [k: string]: unknown }; slideId?: string; created?: string[] }>
}
const OP_LOG_MAX = 200

export function journalOps(
  session: Session,
  source: Exclude<OpLogEntry['source'], 'reset'>,
  records: Array<{
    op: { op: string; [k: string]: unknown }
    slideId?: string
    created?: string[]
  }>,
): void {
  if (records.length === 0) return
  const seq = (session.opSeq = (session.opSeq ?? 0) + 1)
  const log = (session.opLog ??= [])
  log.push({
    seq,
    source,
    ops: records.map((r) => ({
      op: r.op,
      ...(r.slideId ? { slideId: r.slideId } : {}),
      ...(r.created ? { created: r.created } : {}),
    })),
  })
  while (log.length > OP_LOG_MAX) log.shift()
}

// ── Undo/redo (snapshot-based) ─────────────────────────────────────────
// The document's source of truth lives in the session (deck.slides mutated in place +
// archive.entries surgery), so history lives here too: snapshot both before every edit.
// slides needs a deep copy (elements are mutated in place); entries only needs a shallow Map
// copy (byte Buffers are never mutated in place, only replaced wholesale).
export interface HistorySnapshot {
  slides: Slide[]
  entries: Map<string, Uint8Array>
  size: { cx: number; cy: number }
  /** archive-only edits (notes, theme) flag the session, so undo must restore that too */
  metaDirty: boolean
  /** the AI rollback point this undo or redo step belongs to: the step one run collapsed into */
  step?: number
}
const MAX_HISTORY = 50

function trimHistory(stack: HistorySnapshot[]): void {
  while (stack.length > MAX_HISTORY) stack.shift()
}

export function takeSnapshot(session: Session): HistorySnapshot {
  return {
    slides: structuredClone(session.opened.deck.slides),
    entries: new Map(session.opened.archive.entries),
    size: { ...session.opened.deck.size },
    metaDirty: !!session.metaDirty,
  }
}

// slides must be deep-copied: restoreSnapshot hands them to the live deck, which mutates in place
function cloneSnapshot(snap: HistorySnapshot): HistorySnapshot {
  return {
    slides: structuredClone(snap.slides),
    entries: new Map(snap.entries),
    size: { ...snap.size },
    metaDirty: snap.metaDirty,
  }
}

/**
 * Tell the renderer whether undo/redo have anything to apply (drives the QAT
 * button gray states). Deferred to the next task so no-op handlers that push
 * a snapshot and then pop it back in the same turn report the settled state,
 * and multiple stack changes per turn coalesce into one message.
 */
export function scheduleHistoryNotify(session: Session): void {
  if (session.historyNotifyScheduled) return
  session.historyNotifyScheduled = true
  const platform = sessionPlatform()
  platform.defer(() => {
    session.historyNotifyScheduled = false
    platform.pruneMedia?.(session)
    // A shared session (second window on the same file, presenter audience) has
    // several attached clients; the undo/redo button states change for all.
    const steps = historySteps(session)
    platform.events.historyChanged(attachedIds(session), {
      canUndo: session.undoStack.length > 0,
      canRedo: session.redoStack.length > 0,
      ...(steps.length > 0 ? { steps } : {}),
    })
  })
}

/** Where each run's step stands: the presses of Undo that take it back, 0 once it is taken back. */
function historySteps(session: Session): Array<[step: number, presses: number]> {
  const steps: Array<[number, number]> = []
  session.undoStack.forEach((snap, i) => {
    if (snap.step !== undefined) steps.push([snap.step, session.undoStack.length - i])
  })
  for (const snap of session.redoStack) if (snap.step !== undefined) steps.push([snap.step, 0])
  return steps
}

/**
 * Move the deck one step from `from` (Undo: the undo stack), keeping what it was on `to`. A run's
 * mark goes with its step, so that a redone run is still known.
 */
export function stepHistory(
  session: Session,
  from: HistorySnapshot[],
  to: HistorySnapshot[],
): boolean {
  const next = from.pop()
  if (!next) return false
  const current = takeSnapshot(session)
  if (next.step !== undefined) current.step = next.step
  to.push(current)
  restoreSnapshot(session, next)
  return true
}

/** Client ids currently mapped to this session (aliased entries included). */
export function attachedIds(session: Session): number[] {
  const ids: number[] = []
  for (const [id, s] of sessions) if (s === session) ids.push(id)
  return ids
}

/**
 * View-only attachments (presenter audience windows). They receive broadcasts
 * but cannot save, so they must not count as "someone still holds this
 * document" in close guards.
 */
export const viewerWcIds = new Set<number>()

/** Attached clients that can actually edit/save the session. */
export function editorAttachedIds(session: Session): number[] {
  return attachedIds(session).filter((id) => !viewerWcIds.has(id))
}

/**
 * Push the session's current render state to every attached client (coalesced
 * per task, like scheduleHistoryNotify, so it fires after the handler's own
 * post-processing). No-op for the ordinary single-client session; with a second
 * window on the same file this is what makes one side's edit appear on the
 * other. The originating client applies its handler's return value and simply
 * receives the same state again.
 */
export function scheduleDeckBroadcast(session: Session): void {
  ;(session.deckBroadcastUpdates ??= []).push(null)
  if (session.deckBroadcastScheduled) return
  session.deckBroadcastScheduled = true
  const platform = sessionPlatform()
  platform.defer(() => {
    session.deckBroadcastScheduled = false
    const updates = session.deckBroadcastUpdates ?? []
    session.deckBroadcastUpdates = undefined
    const ids = attachedIds(session)
    if (ids.length < 2) return
    const last = updates.at(-1)
    const partial = last && updates.every((update) => update !== null)
    const changed = new Map<string | undefined, RenderSlide>()
    if (partial) {
      for (const update of updates) {
        for (const slide of update!.slides) changed.set(slide.partPath, slide)
      }
    }
    const payload = {
      ...(partial ? { order: last.order } : {}),
      slides: partial
        ? [...changed.values()].filter((s) => last.order.includes(s.partPath!))
        : buildAllRenderSlides(session.opened, session.fitWidthPx),
      size: { cx: session.opened.deck.size.cx, cy: session.opened.deck.size.cy },
    }
    platform.events.deckChanged(ids, payload)
  })
}

/** Call before an edit operation: push onto the undo stack and clear the redo stack. */
export function pushHistory(session: Session): void {
  // An intervening edit settles a live gesture; Escape must never undo somebody else's edit.
  session.transformPreview = undefined
  session.undoStack.push(takeSnapshot(session))
  trimHistory(session.undoStack)
  session.redoStack = []
  scheduleHistoryNotify(session)
}

/** One undo step for an edit of the model; refused or failed, the person's Undo and Redo stay. */
export function withModelHistory<T extends { applied: boolean }>(
  session: Session,
  edit: () => T,
): T {
  const undo = [...session.undoStack]
  const redo = session.redoStack
  pushHistory(session)
  const result = edit()
  if (!result.applied) {
    session.undoStack = undo
    session.redoStack = redo
    scheduleHistoryNotify(session)
  }
  return result
}

/** One pointer gesture owns one history step, including rollback at the undo limit. */
export function withTransformHistory<T extends { applied: boolean }>(
  session: Session,
  clientId: number,
  target: string,
  preview: boolean | undefined,
  edit: () => T,
): T {
  let origin = session.transformPreview
  const continuing = origin?.clientId === clientId && origin.target === target
  if (!continuing) {
    const undo = [...session.undoStack],
      redo = session.redoStack
    pushHistory(session)
    origin = {
      clientId,
      target,
      undo,
      redo,
      before: session.undoStack.at(-1)!,
      ...(session.masterEdit ? { master: structuredClone(session.masterEdit) } : {}),
    }
  }
  session.transformPreview = origin
  const failed = () => {
    if (!continuing) {
      session.undoStack = origin!.undo
      session.redoStack = origin!.redo
      session.transformPreview = undefined
      scheduleHistoryNotify(session)
    }
  }
  try {
    const result = edit()
    if (!result.applied) failed()
    else if (!preview) session.transformPreview = undefined
    return result
  } catch (error) {
    failed()
    throw error
  }
}

/** Only the gesture's owner can restore it, and only until another edit or history jump. */
export function cancelTransformPreview(session: Session, clientId: number, scope: string): boolean {
  const origin = session.transformPreview
  if (!origin || origin.clientId !== clientId || !origin.target.startsWith(scope)) return false
  restoreSnapshot(session, origin.before)
  if (origin.master) session.masterEdit = structuredClone(origin.master)
  session.undoStack = origin.undo
  session.redoStack = origin.redo
  scheduleHistoryNotify(session)
  scheduleDeckBroadcast(session)
  return true
}

/** Begin a nestable transaction. Individual edit handlers keep their normal rollback behavior. */
export function beginHistoryBatch(session: Session, held = false): void {
  if (session.historyBatch) {
    session.historyBatch.depth += 1
    return
  }
  session.historyBatch = {
    depth: 1,
    held,
    top: session.undoStack.at(-1),
    before: takeSnapshot(session),
    own: new Set(),
  }
}

/**
 * End a transaction and collapse every successful edit since begin into the pre-transaction
 * snapshot. Failed/no-op handlers can continue popping their own snapshots safely.
 * Returns the pre-transaction snapshot when the outermost end collapsed real edits (null otherwise),
 * so the caller can register it as an AI-panel rollback point.
 */
export function endHistoryBatch(session: Session): HistorySnapshot | null {
  const batch = session.historyBatch
  if (!batch) return null
  batch.depth -= 1
  if (batch.depth > 0) return null
  session.historyBatch = undefined
  // a top the run's own steps pushed off a full stack leaves nothing from before the run
  const from = batch.top ? session.undoStack.lastIndexOf(batch.top) + 1 : 0
  if (session.undoStack.length <= from) return null
  session.undoStack.splice(from)
  session.undoStack.push(batch.before)
  trimHistory(session.undoStack)
  scheduleHistoryNotify(session)
  return batch.before
}

/** Preserve the old deck and its history when AI replaces the entire presentation. */
export function carryHistoryForReplacement(
  previous: Session | undefined,
  replacement: Session,
): void {
  if (!previous) return
  pushHistory(previous)
  replacement.undoStack = previous.undoStack
  replacement.redoStack = previous.redoStack
  replacement.historyBatch = previous.historyBatch
  replacement.aiSnapshots = previous.aiSnapshots
  scheduleHistoryNotify(replacement)
}

const MAX_AI_SNAPSHOTS = 20
let nextAiSnapshotId = 1

/** Register a rollback point (stored as its own copy; `snap` typically also sits on the undo stack). */
export function registerAiSnapshot(session: Session, snap: HistorySnapshot): number {
  const map = (session.aiSnapshots ??= new Map())
  const id = nextAiSnapshotId++
  map.set(id, cloneSnapshot(snap))
  snap.step = id
  while (map.size > MAX_AI_SNAPSHOTS) map.delete(map.keys().next().value as number)
  return id
}

/**
 * Roll the deck back to a registered AI snapshot; the pre-rollback state becomes one undo step.
 * The snapshot stays registered: undoing the roll-back puts the run's edits back, and the reply
 * offers the same roll-back again. The ring's cap is what releases it.
 */
export function restoreAiSnapshot(session: Session, id: number): boolean {
  const snap = session.aiSnapshots?.get(id)
  if (!snap) return false
  pushHistory(session)
  restoreSnapshot(session, snap)
  return true
}

export function restoreSnapshot(session: Session, snap: HistorySnapshot): void {
  session.transformPreview = undefined
  // Clone: the live deck mutates elements in place, so handing a snapshot's own
  // arrays over would let later edits rewrite history still referenced by the
  // other stack (undo → edit → redo would replay mutated state).
  const fresh = cloneSnapshot(snap)
  session.opened.deck.slides = fresh.slides
  session.opened.deck.size = fresh.size
  session.metaDirty = fresh.metaDirty
  const entries = session.opened.archive.entries
  entries.clear()
  for (const [k, v] of fresh.entries) entries.set(k, v)
  // The journal cannot express a snapshot jump as ops; mark the divergence so a
  // future consumer knows to full-resync rather than replay across it.
  if (session.opLog?.length) {
    const seq = (session.opSeq = (session.opSeq ?? 0) + 1)
    session.opLog.push({ seq, source: 'reset', ops: [] })
    while (session.opLog.length > OP_LOG_MAX) session.opLog.shift()
  }
}

/**
 * Close a history batch that outlived its run: an AI tool path that
 * throws between begin and end would otherwise leave historyBatch set forever,
 * and undo/redo — which refuse to run mid-batch — would silently do nothing for
 * the rest of the session. Collapsing here keeps the run's edits as one step.
 */
export function settleStaleHistoryBatch(session: Session): number | undefined {
  let id: number | undefined
  while (session.historyBatch) {
    const collapsed = endHistoryBatch(session)
    if (collapsed) id = registerAiSnapshot(session, collapsed)
  }
  return id
}
