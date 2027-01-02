/**
 * The Slides editor as the document Mind sees it: the same tools the earlier panel runs, and one
 * history batch per turn, so that one Undo takes the whole turn back. The history lives with the
 * session (main process, or the web frame's engine), which says how many presses that is.
 */
import type { AgentSkill, MindEditorPort } from '@genoffice/agent-core'

export interface SlidesMindHost {
  /** resolves once what was typed into the editor's panes is written into the deck */
  ready(): Promise<void>
  /** open the turn's history batch, which an Undo made meanwhile does not end */
  beginStep(): Promise<boolean>
  /** close it: the id of the one step it left, or null when it left none */
  endStep(): Promise<number | null>
  /** per turn's step still held: the presses of Undo that take it back, 0 once it is taken back */
  steps(): ReadonlyMap<number, number>
  /** the deck's context for a question, read with the selection the question was asked with */
  context(build: () => string): string
  runStarted(question: string): void
  turnNamed(turnId: string): void
  /** the turn is over; `closed` settles once its edits are one undo step */
  runEnded(closed: Promise<void>): void
  /** what can be said of the last turn's undo has changed */
  changed(): void
}

export interface SlidesPoint {
  /** undefined while the turn's batch is not closed; null when it left no step */
  step: number | null | undefined
  /** the person took the turn's edits back while it worked */
  takenBack: boolean
  /** the step was in the history once: gone from it since, it cannot be reached */
  seen: boolean
}

export type SlidesMindPort = MindEditorPort<SlidesPoint> & {
  /** a write the turn's step waits for, beside the tool calls themselves */
  writing<T>(write: Promise<T>): Promise<T>
}

/** `host` is read at each call, so the port stays one object while App re-renders around it. */
export function createSlidesMindPort(
  skill: AgentSkill,
  host: () => SlidesMindHost,
): SlidesMindPort {
  const begun = () => ({
    point: { step: undefined, takenBack: false, seen: false } as SlidesPoint,
    opened: Promise.resolve(false),
  })
  let turn = begun()
  /** settles with every write started so far, and keeps nothing of what they returned */
  let working: Promise<unknown> = Promise.resolve()
  /** the batch of the turn before is closed */
  let closed: Promise<void> = Promise.resolve()

  const writing = <T>(write: Promise<T>): Promise<T> => {
    working = Promise.allSettled([working, write])
    return write
  }

  /** the presses that take the turn back; undefined when no press does */
  const presses = (point: SlidesPoint): number | undefined => {
    if (typeof point.step !== 'number') return undefined
    const found = host().steps().get(point.step)
    if (found !== undefined) point.seen = true
    return found || undefined
  }

  return {
    writing,
    skill: {
      id: skill.id,
      // read through: a deck that turns view-only offers other tools from then on
      get systemPrompt() {
        return skill.systemPrompt
      },
      get tools() {
        return skill.tools
      },
      buildContext: () => host().context(() => skill.buildContext?.() ?? ''),
      executeTool(call, signal) {
        return writing(
          Promise.resolve(skill.executeTool(call, signal)).then(async (execution) => {
            // App draws the change on the next tick: the next call of this step reads that deck
            if (execution.mutated) await new Promise<void>((resolve) => setTimeout(resolve))
            return execution
          }),
        )
      },
    },
    runStarted({ question }) {
      turn = begun()
      host().runStarted(question)
    },
    turnNamed: (turnId) => host().turnNamed(turnId),
    async ready() {
      const mine = turn
      mine.opened = closed.then(async () => {
        await host().ready()
        return host().beginStep()
      })
      await mine.opened
    },
    runEnded() {
      const { point, opened } = turn
      const before = new Set(host().steps().keys())
      closed = Promise.allSettled([opened, working])
        .then(async ([begun]) => {
          if (begun.status !== 'fulfilled' || !begun.value) {
            point.step = null
            return
          }
          point.step = await host().endStep()
          // nothing left to collapse, and a step of this turn already taken back by the person
          point.takenBack =
            point.step === null &&
            [...host().steps()].some(([step, left]) => left === 0 && !before.has(step))
        })
        .catch((err: unknown) => {
          point.step = null
          console.warn('[slides-mind] the turn’s undo step could not be closed', err)
        })
        .then(() => host().changed())
      host().runEnded(closed)
    },
    captureSnapshot: () => turn.point,
    // the card offers no undo of its own and says so: the deck's Undo takes a turn back
    undoable(point) {
      if (point.step === undefined) return undefined
      if (point.step === null) return point.takenBack ? undefined : false
      if (host().steps().get(point.step) === 0) return undefined
      // not said yet: the history's word comes after the batch's own answer
      if (presses(point) === undefined && !point.seen) return undefined
      return false
    },
    undoKeys(point) {
      const count = presses(point)
      return count ? { place: 'document', laterFirst: count > 1, presses: count } : undefined
    },
    undo: () => Promise.reject(new Error('a Mind turn is taken back with the deck’s own Undo')),
  }
}
