/**
 * The PDF editor as the document Mind sees it: the same tools the earlier panel runs, and the
 * App's undo history as the way back. A turn is one run of that history, so everything it changed
 * is one step of the undo key, and hand edits are paused from its first moment to its last.
 */
import type { AgentSkill, MindEditorPort, MindUndoKeys } from '@genoffice/agent-core'
import type { EditHistory, RunUndoState } from './edit-history'
import { FILE_LEVEL_TOOLS } from './pdf-skill'

export const MIND_RUN_PREFIX = 'mind-'

export interface PdfMindHistory {
  begin(runId: string): void
  end(runId: string, mutated: boolean): void
  state(runId: string): RunUndoState
  /** the undo steps, oldest first, by identity */
  steps(): readonly unknown[]
  /** counts the reads of the file from disk, each of which ends the history */
  reloads(): number
}

export interface PdfMindHost {
  history: PdfMindHistory
  /** resolves once a region the person marked has been read */
  ready(): Promise<void>
  /** a turn begins: the document is the turn's until `runEnded` */
  runStarted(): void
  runEnded(mutated: boolean): void
}

export interface PdfMindTurn {
  readonly id: string
  /** the history runs: from `begin` until `end` */
  open: boolean
  over: boolean
  reloads: number
  /** the undo step the turn left, as it stands in the history now */
  step: unknown
  undone: boolean
  /** a file operation wrote a file: no key takes that step back */
  wrote: boolean
}

export type PdfMindPort = MindEditorPort<PdfMindTurn> & {
  /** the panel is going: what is open closes now, without waiting for a tool */
  dispose(): void
}

/**
 * The file was read from disk again (a save, a page operation, a new version), which ends the
 * history and with it an open run's base. A Mind run starts again from the file as read, so the
 * undo key still takes back what the turn does from here on.
 */
export function restartMindRun<S extends object>(history: EditHistory<S>, current: () => S): void {
  const runId = history.activeRunId
  if (runId?.startsWith(MIND_RUN_PREFIX)) history.beginRun(runId, current())
}

/** `host` is read at each call, so the port stays one object while App re-renders around it. */
export function createPdfMindPort(skill: AgentSkill, host: () => PdfMindHost): PdfMindPort {
  /** the turn at work */
  let turn: PdfMindTurn | null = null
  /** the tool at the document: a stop ends the turn without waiting for it */
  let tool: Promise<void> | null = null
  /** the last turn, ended while its tool was still at work: the next one waits for it */
  let settling: { done: Promise<void>; seal(): void } | null = null

  const begin = (next: PdfMindTurn): void => {
    const { history } = host()
    next.open = true
    next.reloads = history.reloads()
    history.begin(next.id)
    host().runStarted()
  }

  const seal = (ended: PdfMindTurn, mutated: boolean): void => {
    if (ended.over) return
    ended.over = true
    const { history } = host()
    // a tool a stop cut off reports nothing of what it wrote: the history leaves a step only
    // where the document differs
    history.end(ended.id, true)
    if (history.state(ended.id) === 'ready') ended.step = history.steps().at(-1)
    host().runEnded(mutated)
  }

  /** where the turn's step is now, or undefined once nothing of the turn is left to take back */
  const standing = (point: PdfMindTurn): RunUndoState | 'lost' | undefined => {
    // also for a turn that only wrote a file: the line must not stand as if the key covered it
    if (!point.over || point.wrote) return 'lost'
    const { history } = host()
    const state = history.state(point.id)
    if (state === 'ready') {
      point.step = history.steps().at(-1)
      point.undone = false
    }
    if (state === 'undone') point.undone = true
    if (point.undone) return undefined
    // a file saved or read again holds part of the turn: no key takes that back
    if (history.reloads() !== point.reloads) return 'lost'
    // no step at all: the turn changed nothing, unless the history has since let go of it
    if (state === 'none') return point.step === undefined ? undefined : 'lost'
    return state
  }

  return {
    skill: {
      id: skill.id,
      // read through: a view-only document and a narrowed run offer other tools
      get systemPrompt() {
        return skill.systemPrompt
      },
      get tools() {
        return skill.tools
      },
      buildContext: () => skill.buildContext?.() ?? '',
      executeTool(call, signal) {
        const mine = turn
        const work = (async () => {
          try {
            const execution = await skill.executeTool(call, signal)
            if (mine && execution.mutated && FILE_LEVEL_TOOLS.includes(call.name)) mine.wrote = true
            return execution
          } finally {
            // the App draws what a tool set in its state on the next tick, and the history
            // reads it there
            await new Promise((resolve) => setTimeout(resolve))
          }
        })()
        const settled: Promise<void> = work.then(
          () => {},
          () => {},
        )
        tool = settled
        void settled.then(() => {
          if (tool === settled) tool = null
        })
        return work
      },
    },
    runStarted() {
      turn = {
        id: `${MIND_RUN_PREFIX}${crypto.randomUUID()}`,
        open: false,
        over: false,
        reloads: 0,
        step: undefined,
        undone: false,
        wrote: false,
      }
      // while the last turn's tool still writes, its run stays the open one
      if (!settling) begin(turn)
    },
    async ready() {
      await settling?.done
      if (turn && !turn.open) begin(turn)
      await host().ready()
    },
    runEnded({ mutated }) {
      const ended = turn
      turn = null
      // one dropped while it waited for the last turn never started
      if (!ended?.open) return
      const pending = tool
      if (!pending) return seal(ended, mutated)
      const finish = (): void => {
        seal(ended, mutated)
        if (settling?.done === done) settling = null
      }
      const done: Promise<void> = pending.then(finish)
      settling = { done, seal: finish }
    },
    captureSnapshot: () => turn!,
    undoable(point) {
      const state = standing(point)
      // never true: the turn is taken back with the undo key, not with a button
      return state === undefined ? undefined : false
    },
    undoKeys(point): MindUndoKeys | undefined {
      const state = standing(point)
      if (state === 'ready') return { place: 'document', laterFirst: false, presses: 1 }
      if (state !== 'later') return undefined
      const steps = host().history.steps()
      const at = steps.indexOf(point.step)
      if (at < 0) return undefined
      return { place: 'document', laterFirst: true, presses: steps.length - at }
    },
    undo() {
      throw new Error('a PDF turn is taken back with the undo key')
    },
    dispose() {
      settling?.seal()
      const ended = turn
      turn = null
      if (ended?.open) seal(ended, true)
    },
  }
}
