/**
 * The Word editor as the document Mind sees it: the same tools the earlier panel runs, and the run
 * snapshot as the point a turn can be taken back to. A snapshot replaces the whole document, so
 * its undo is offered only while everything it would replace is exactly what the turn left.
 */
import type { Editor } from '@tiptap/core'
import type { AgentSkill, MindEditorPort } from '@genoffice/agent-core'

import {
  captureRunSnapshot,
  restoreRunSnapshot,
  type AiRunSnapshot,
  type AiSideState,
} from './run-snapshot'

export interface DocsMindHost {
  editor(): Editor
  /** the App state beside the document that a snapshot carries */
  side(): AiSideState | undefined
  /** App state the tools write that no snapshot holds (footnotes, endnotes), compared by identity */
  outside(): readonly unknown[]
  /** resolves once the document can be read whole */
  ready(): Promise<void>
  /** the server's id of the turn whose tools run from now on */
  turnNamed(turnId: string): void
  /** a turn begins: the page is the turn's until `runEnded` */
  runStarted(question: string): void
  /** the page stays the turn's until `sealed`: a tool a stop cut off may still be at it */
  runEnded(mutated: boolean, sealed: Promise<void>): void
}

/** the file at one moment, by identity: any change makes another object */
interface Stand {
  readonly doc: unknown
  readonly side: unknown
  readonly outside: readonly unknown[]
}

interface Turn {
  readonly before: Stand
  /** the file as the turn's last tool left it */
  last: Stand
  /** what the turn left: sealed once, when it is over and its last tool has settled */
  after: Stand | null
  /** something else wrote while the turn was at work */
  foreign: boolean
}

export type DocsMindPort = MindEditorPort<AiRunSnapshot> & {
  /** the person wrote outside the panel while the turn was at work */
  touched(): void
}

/** App draws what a tool set in its own state on the next tick */
const drawn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))

/** `host` is read at each call, so the port stays one object while App re-renders around it. */
export function createDocsMindPort(skill: AgentSkill, host: () => DocsMindHost): DocsMindPort {
  const turns = new WeakMap<AiRunSnapshot, Turn>()
  /** the turn at work, once it has a snapshot */
  let open: Turn | null = null
  /** the turn not yet sealed: what the person writes until then is not its own */
  let unsealed: Turn | null = null
  /** the tool at the document: a stop ends the turn without waiting for it */
  let tool: Promise<void> | null = null
  /** the last turn is still being sealed: the next one waits for it */
  let settling: Promise<void> | null = null
  /** a question asked meanwhile, whose page starts once the last turn has let go */
  let waiting: string | null = null

  const stand = (): Stand => ({
    doc: host().editor().state.doc,
    side: host().side()?.capture(),
    outside: host().outside(),
  })
  const sameOutside = (a: Stand, b: Stand): boolean =>
    a.outside.every((value, i) => Object.is(value, b.outside[i]))
  const same = (a: Stand, b: Stand): boolean =>
    a.doc === b.doc && sameOutside(a, b) && (host().side()?.unchanged(a.side, b.side) ?? true)

  const undoable = (point: AiRunSnapshot): boolean | undefined => {
    const turn = turns.get(point)
    if (!turn?.after) return false
    if (same(turn.after, turn.before)) return undefined
    if (turn.foreign || !sameOutside(turn.after, turn.before)) return false
    // a save or reload since the point was taken: the body alone would be taken back
    if (host().side()?.applies(turn.before.side) === false) return false
    return same(stand(), turn.after)
  }

  return {
    skill: {
      id: skill.id,
      // read through: protection and view-only change the tools and what is said of them
      get systemPrompt() {
        return skill.systemPrompt
      },
      get tools() {
        return skill.tools
      },
      buildContext: () => skill.buildContext?.() ?? '',
      executeTool(call, signal) {
        const turn = open
        if (turn && !same(stand(), turn.last)) turn.foreign = true
        const work = (async () => {
          try {
            return await skill.executeTool(call, signal)
          } finally {
            await drawn()
            if (turn) turn.last = stand()
          }
        })()
        const settled = work.then(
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
    turnNamed: (turnId) => host().turnNamed(turnId),
    async ready() {
      await settling
      if (waiting !== null) {
        host().runStarted(waiting)
        waiting = null
      }
      await host().ready()
    },
    runStarted: ({ question }) => {
      open = null
      if (settling) waiting = question
      else host().runStarted(question)
    },
    runEnded: ({ mutated }) => {
      const turn = open
      open = null
      // dropped while it still waited for the last turn: its page never started
      if (waiting !== null) {
        waiting = null
        return
      }
      const sealed: Promise<void> = (tool ?? Promise.resolve()).then(() => {
        if (turn) {
          turn.after = stand()
          if (!same(turn.after, turn.last)) turn.foreign = true
          if (unsealed === turn) unsealed = null
        }
        if (settling === sealed) settling = null
      })
      settling = sealed
      host().runEnded(mutated, sealed)
    },
    captureSnapshot() {
      const point = captureRunSnapshot(host().editor(), host().side())
      const before = stand()
      const turn: Turn = { before, last: before, after: null, foreign: false }
      turns.set(point, turn)
      open = turn
      unsealed = turn
      return point
    },
    touched: () => {
      if (unsealed) unsealed.foreign = true
    },
    undoable,
    undo(point) {
      if (!undoable(point)) throw new Error('the document is not as this turn left it')
      restoreRunSnapshot(host().editor(), point, host().side())
    },
  }
}
