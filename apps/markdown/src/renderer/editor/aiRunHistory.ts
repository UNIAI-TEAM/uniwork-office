import { Extension } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import type { RunHistoryGroup } from '@genoffice/agent-core'
import { closeHistory, isHistoryTransaction } from '@tiptap/pm/history'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Step, StepMap, StepResult } from '@tiptap/pm/transform'
import type { Node as PmNode, Schema } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { OP_META, type OpMeta } from './ops'

/**
 * One Ctrl/Cmd+Z per AI run.
 *
 * Every op of a run is its own transaction (ops.ts), and the editor's history would give each its
 * own undo step (it only joins edits that are close in time AND next to each other). While a run
 * is open (`begin` .. `end`, driven by the agent loop's run hooks) this plugin tells the history
 * to treat each of the run's edits as part of the run's open group: the first edit closes the
 * previous group (so the run never joins the user's own typing), the rest are marked as appended
 * transactions, which prosemirror-history always joins to the open group whatever the gap.
 *
 * A user edit in the middle of a run closes the group and the run's next edit opens a new one:
 * the history stays chronological, the user's words are never part of an AI step, and undoing the
 * run's pieces one by one never loses them. (Blocking the keyboard during a run would change how
 * the editor feels for something the edit fence and Stop already cover.)
 *
 * What lives outside the ProseMirror document rides the same step through `AiRunStep`, a step
 * that changes nothing in the document: it carries the properties block (frontmatter) before and
 * after, so undo/redo of the group re-applies it through `setRunFrontmatterSink`.
 *
 * The run's FIRST history group also carries a marker `AiRunStep` (`first`), appended to the run's
 * first edit. It is what tells the panel which run was undone or redone (`onRunHistoryChange`), so
 * the pictures that run saved can be dropped the way Roll back drops them. History is a stack: when
 * the first group is undone every later piece of the run is already undone, so by then no picture
 * of the run is left in the document; undoing a later piece alone leaves the files for its redo.
 * The marker never lives in a group of its own (the end of a run adds no history item), so a user
 * edit that is the last thing before the end cannot make the first Ctrl+Z hit an empty step.
 *
 * A Mind turn asks for a lock as well: the page takes no typing, no edit of the person's and no
 * undo until the turn ends, so nothing can split its step.
 */

interface RunState {
  runId: string
  /** the run's next edit must open a new history group (first edit, after a user edit or an undo) */
  fresh: boolean
  /** history groups the run has opened so far (the first one carries the run's marker) */
  groups: number
  /** nothing but the run writes until it ends */
  locked: boolean
}

type RunMeta =
  | { type: 'begin'; runId: string; locked: boolean }
  | { type: 'end'; runId: string }
  /** a transaction that belongs to the run's group but is not an op (marker, properties) */
  | { type: 'member' }

const runKey = new PluginKey<RunState | null>('aiRunHistory')

/** a step that leaves the document alone and carries what the document does not hold */
class AiRunStep extends Step {
  constructor(
    readonly runId: string,
    /** properties block (raw, fences included) before / after; applying the step sets `to` */
    readonly fm: { from: string; to: string } | null,
    /** the marker of the run's first group: its undo / redo is the run's undo / redo */
    readonly first: boolean,
    /** true for the inverse a history undo applies, false for the original and for a redo */
    readonly reverted: boolean,
  ) {
    super()
  }
  apply(doc: PmNode): StepResult {
    return StepResult.ok(doc)
  }
  getMap(): StepMap {
    return StepMap.empty
  }
  invert(): Step {
    return new AiRunStep(
      this.runId,
      this.fm ? { from: this.fm.to, to: this.fm.from } : null,
      this.first,
      !this.reverted,
    )
  }
  map(): Step {
    return this
  }
  toJSON(): unknown {
    return {
      stepType: 'aiRun',
      runId: this.runId,
      fm: this.fm,
      first: this.first,
      reverted: this.reverted,
    }
  }
  static fromJSON(
    _schema: Schema,
    json: { runId: string; fm: AiRunStep['fm']; first: boolean; reverted: boolean },
  ) {
    return new AiRunStep(json.runId, json.fm, json.first, json.reverted)
  }
}
Step.jsonID('aiRun', AiRunStep)

type Classified = 'ai' | 'user' | 'other'

function classify(tr: Transaction): Classified {
  if (tr.steps.length === 0 || tr.getMeta('addToHistory') === false) return 'other'
  if (isHistoryTransaction(tr)) return 'other'
  const run = tr.getMeta(runKey) as RunMeta | undefined
  if (run?.type === 'member') return 'ai'
  const op = tr.getMeta(OP_META) as OpMeta | undefined
  if (op) return op.source === 'ai' && !op.rollback ? 'ai' : 'other'
  return 'user'
}

function runSteps(tr: Transaction): AiRunStep[] {
  return tr.steps.filter((s): s is AiRunStep => s instanceof AiRunStep)
}

/** what a held page refuses: history steps, and every recorded edit that is not the run's */
function refusedWhileLocked(tr: Transaction): boolean {
  if (isHistoryTransaction(tr)) return true
  if (!tr.docChanged || tr.getMeta('addToHistory') === false) return false
  if ((tr.getMeta(runKey) as RunMeta | undefined)?.type === 'member') return false
  return (tr.getMeta(OP_META) as OpMeta | undefined)?.source !== 'ai'
}

/** this undo / redo transaction carries the first group of `runId` */
export function isRunOpening(tr: Transaction, runId: string): boolean {
  return runSteps(tr).some((step) => step.first && step.runId === runId)
}

/** what a person does to write; a held page says why nothing happens */
const ATTEMPT_EVENTS = ['mousedown', 'keydown', 'beforeinput', 'paste', 'drop'] as const
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta'])

export interface RunLock {
  /** the person tried to write while the run held the page */
  onBlocked?(): void
}

export interface RunHistoryChange {
  runId: string
  direction: 'undo' | 'redo'
}

interface RunHistoryStorage {
  listeners: Set<(change: RunHistoryChange) => void>
  frontmatterSink: ((raw: string) => void) | null
  redoGuard: ((runId: string) => boolean) | null
  lock: RunLock | null
  /** the page had focus when a run locked it: it gets it back when the run ends */
  focused: boolean
}

export const AiRunHistory = Extension.create<unknown, RunHistoryStorage>({
  name: 'aiRunHistory',

  addStorage() {
    return {
      listeners: new Set(),
      frontmatterSink: null,
      redoGuard: null,
      lock: null,
      focused: false,
    }
  },

  addProseMirrorPlugins() {
    const storage = this.storage
    // the view on screen: a transaction filtered against any other state is one a plugin appends
    let shown: EditorView | null = null
    return [
      new Plugin<RunState | null>({
        key: runKey,
        state: {
          init: () => null,
          apply(tr, value) {
            const meta = tr.getMeta(runKey) as RunMeta | undefined
            if (meta?.type === 'begin') {
              return { runId: meta.runId, fresh: true, groups: 0, locked: meta.locked }
            }
            if (meta?.type === 'end') return null
            if (!value || tr.getMeta('appendedTransaction')) return value
            const kind = classify(tr)
            if (kind === 'ai') {
              return { ...value, fresh: false, groups: value.groups + (value.fresh ? 1 : 0) }
            }
            // a user edit or a history step in the middle of the run: its next edit starts a new group
            if (kind === 'user' || isHistoryTransaction(tr)) return { ...value, fresh: true }
            return value
          },
        },
        props: {
          editable: (state) => !runKey.getState(state)?.locked,
        },
        // native capture listeners: another plugin claiming an event would hide it from this one
        view(view) {
          shown = view
          const onAttempt = (event: Event) => {
            if (event instanceof KeyboardEvent && MODIFIER_KEYS.has(event.key)) return
            if (runKey.getState(view.state)?.locked) storage.lock?.onBlocked?.()
          }
          for (const type of ATTEMPT_EVENTS) view.dom.addEventListener(type, onAttempt, true)
          return {
            destroy: () => {
              for (const type of ATTEMPT_EVENTS) view.dom.removeEventListener(type, onAttempt, true)
            },
          }
        },
        // the run's first edit carries the run's marker, in the same history group
        appendTransaction(trs, oldState, newState) {
          const before = runKey.getState(oldState)
          if (!before || before.groups > 0) return null
          const opener = trs.find(
            (tr) => !tr.getMeta('appendedTransaction') && classify(tr) === 'ai',
          )
          if (!opener || runSteps(opener).some((s) => s.first)) return null
          return newState.tr
            .step(new AiRunStep(before.runId, null, true, false))
            .setMeta(runKey, { type: 'member' } satisfies RunMeta)
        },
        filterTransaction(tr, state: EditorState) {
          // a redo of a run whose pictures were discarded would bring back dead image links
          if (isHistoryTransaction(tr) && storage.redoGuard) {
            const redo = runSteps(tr).filter((s) => s.first && !s.reverted)
            if (redo.some((s) => storage.redoGuard?.(s.runId))) return false
          }
          const run = runKey.getState(state)
          // ProseMirror marks a plugin's appended transaction only after this filter: it follows
          // the edit that was let through (the empty line after a list), in the same history group
          const appended = !!tr.getMeta('appendedTransaction') || (!!shown && state !== shown.state)
          if (!run || appended) return true
          if (run.locked && refusedWhileLocked(tr)) {
            storage.lock?.onBlocked?.()
            return false
          }
          const kind = classify(tr)
          if (kind === 'ai') {
            if (run.fresh) closeHistory(tr)
            // an appended transaction is always joined to the open history group
            else tr.setMeta('appendedTransaction', state.tr)
          } else if (kind === 'user') {
            closeHistory(tr)
          } else if (run.locked && !run.fresh && (tr.getMeta(OP_META) as OpMeta)?.rollback) {
            // a failed edit taken back belongs to the step it was made in. Kept in it even when it
            // asks to stay out of history: outside, it would map the step's earlier undo away
            tr.setMeta('addToHistory', true).setMeta('appendedTransaction', state.tr)
          }
          return true
        },
      }),
    ]
  },

  onTransaction({ transaction, appendedTransactions }) {
    const storage = this.storage
    const history = isHistoryTransaction(transaction)
    const seen = new Set<string>()
    for (const tr of [transaction, ...(appendedTransactions ?? [])]) {
      const rollback = (tr.getMeta(OP_META) as OpMeta | undefined)?.rollback === true
      if (!history && !rollback) continue
      for (const step of runSteps(tr)) {
        if (step.fm) storage.frontmatterSink?.(step.fm.to)
        if (history && step.first && !seen.has(step.runId)) {
          seen.add(step.runId)
          const change: RunHistoryChange = {
            runId: step.runId,
            direction: step.reverted ? 'undo' : 'redo',
          }
          for (const listener of [...storage.listeners]) listener(change)
        }
      }
    }
  },
})

function storageOf(editor: Editor): RunHistoryStorage {
  return (editor.storage as unknown as { aiRunHistory: RunHistoryStorage }).aiRunHistory
}

export interface MarkdownRunHistory extends RunHistoryGroup {
  /** `lock` holds the page for the run: only the run's edits land until `end` */
  begin(runId: string, lock?: RunLock): void
  /**
   * the run changed the properties block: it rides the run's undo step. Only while a run is open
   * (a hand edit of the block is not part of any run), and only when the block really changed.
   */
  recordFrontmatter(before: string, after: string): void
  /** the panel refuses a redo of this run (its pictures are gone); null lifts the guard */
  refuseRedo(guard: ((runId: string) => boolean) | null): void
}

/** the run history group of this editor, to bind to the agent loop's onRunStart / onRunEnd */
export function runHistoryOf(editor: Editor): MarkdownRunHistory {
  const live = (): boolean => !editor.isDestroyed && !!editor.view
  const current = (): RunState | null => (live() ? (runKey.getState(editor.state) ?? null) : null)
  const send = (meta: RunMeta, steps: Step[] = []): void => {
    const tr = editor.state.tr.setMeta(runKey, meta)
    for (const step of steps) tr.step(step)
    editor.view.dispatch(tr)
  }
  return {
    get activeRunId() {
      return current()?.runId ?? null
    },
    begin(runId, lock) {
      if (!live()) return
      storageOf(editor).lock = lock ?? null
      storageOf(editor).focused = !!lock && editor.view.hasFocus()
      send({ type: 'begin', runId, locked: !!lock })
    },
    end(runId) {
      const run = current()
      if (!run || run.runId !== runId) return
      // the run's groups are whatever its edits opened: a read-only run, or a stop before any edit,
      // opened none and leaves no step (the loop reports a tool cut off by Stop as
      // may-have-mutated, so `mutated` is not the test). The marker is already in the first group.
      // close the group so the user's next keystroke is a step of its own, then leave the run
      const tr = editor.state.tr.setMeta(runKey, { type: 'end', runId } satisfies RunMeta)
      editor.view.dispatch(closeHistory(tr))
      storageOf(editor).lock = null
      // focus went nowhere while the page was locked: hand it back, never take it from elsewhere
      const focused = document.activeElement
      if (storageOf(editor).focused && (!focused || focused === document.body)) editor.view.focus()
      storageOf(editor).focused = false
    },
    recordFrontmatter(before, after) {
      if (before === after || !current()) return
      const run = current()!
      send({ type: 'member' }, [
        new AiRunStep(run.runId, { from: before, to: after }, run.groups === 0, false),
      ])
    },
    refuseRedo(guard) {
      storageOf(editor).redoGuard = guard
    },
  }
}

/** undo / redo of a run's group, by run id (the panel drops or keeps what the run saved) */
export function onRunHistoryChange(
  editor: Editor,
  listener: (change: RunHistoryChange) => void,
): () => void {
  const { listeners } = storageOf(editor)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** where the properties block goes when an undo / redo of a run (or a failed batch) changes it */
export function setRunFrontmatterSink(editor: Editor, sink: ((raw: string) => void) | null): void {
  storageOf(editor).frontmatterSink = sink
}
