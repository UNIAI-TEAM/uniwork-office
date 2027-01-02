/**
 * The PDF editor as the document Mind sees it: the same tools the earlier panel runs, and the
 * App's undo history as the way back. A turn is one run of that history, so everything it changed
 * is one step of the undo key, and hand edits are paused from its first moment to its last.
 */
import type {
  AgentSkill,
  AgentToolCall,
  MindChange,
  MindEditorPort,
  MindUndoKeys,
} from '@genoffice/agent-core'
import type { EditHistory, RunUndoState } from './edit-history'
import { FILE_LEVEL_TOOLS } from './pdf-skill'

export const MIND_RUN_PREFIX = 'mind-'
/** the file operations that change the open file itself */
const IN_PLACE_TOOLS = new Set(['set_page_size', 'crop_pages', 'replace_pages'])
/** how long autosave leaves a finished turn's undo step alone, unless an edit follows sooner */
export const MIND_UNDO_HOLD_MS = 5 * 60_000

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
  /** what `call` is about to do, in the person's words; touches nothing */
  describe(call: AgentToolCall): MindChange[]
  /** another value after every change of the file, whoever made it */
  revision(): string
  /** a turn begins, with the person's words: the document is the turn's until `runEnded` */
  runStarted(question: string): void
  runEnded(mutated: boolean): void
}

export interface PdfMindTurn {
  readonly id: string
  over: boolean
  reloads: number
  /** the undo step the turn left, as it stands in the history now */
  step: unknown
  undone: boolean
  /** a file operation wrote a new file: no key takes that step back */
  wrote: boolean
  /** one rewrote the open file: the key has steps of its own there, which the line does not count */
  rewrote: boolean
}

export type PdfMindPort = MindEditorPort<PdfMindTurn> & {
  /** the panel is going: what is open closes now */
  dispose(): void
}

/**
 * The AI tools' view of the app, each function run as the AI only for as long as it runs without
 * waiting: hand edits stay paused while a tool reads the file. A function that writes after a
 * wait asks the history again at its write.
 */
export function scopeRunWrites<S extends object, A extends object>(
  history: EditHistory<S>,
  api: A,
): A {
  const scoped: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(api)) {
    scoped[key] =
      typeof value === 'function'
        ? (...args: unknown[]) => {
            let result: unknown
            history.asAi(() => {
              result = (value as (...a: unknown[]) => unknown)(...args)
            })
            return result
          }
        : value
  }
  return scoped as A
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

  /**
   * Closes the run, without waiting for a tool a stop cut off: it may be a long read, and it
   * writes nothing any more (`pdf-skill.ts`, and the App's writes that wait)
   */
  const seal = (ended: PdfMindTurn, mutated: boolean): void => {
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
    // the card said what the key can do after it: the line claims nothing either way
    if (point.rewrote) return undefined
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
        return (async () => {
          try {
            const execution = await skill.executeTool(call, signal)
            if (mine && execution.mutated && FILE_LEVEL_TOOLS.includes(call.name)) {
              if (IN_PLACE_TOOLS.has(call.name)) mine.rewrote = true
              else mine.wrote = true
            }
            return execution
          } finally {
            // the App draws what a tool set in its state on the next tick, and the history
            // reads it there
            await new Promise((resolve) => setTimeout(resolve))
          }
        })()
      },
    },
    runStarted({ question }) {
      const { history } = host()
      turn = {
        id: `${MIND_RUN_PREFIX}${crypto.randomUUID()}`,
        over: false,
        reloads: history.reloads(),
        step: undefined,
        undone: false,
        wrote: false,
        rewrote: false,
      }
      history.begin(turn.id)
      host().runStarted(question)
    },
    ready: () => host().ready(),
    describe: (call) => host().describe(call),
    revision: () => host().revision(),
    runEnded({ mutated }) {
      const ended = turn
      turn = null
      if (ended) seal(ended, mutated)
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
      const ended = turn
      turn = null
      if (ended) seal(ended, true)
    },
  }
}
