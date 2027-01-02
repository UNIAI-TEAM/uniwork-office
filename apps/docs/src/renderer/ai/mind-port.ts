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
  /** a turn begins: the page is the turn's until `runEnded` */
  runStarted(question: string): void
  /** `writing`: a tool a stop cut off is still at the document; the page is its until it settles */
  runEnded(mutated: boolean, writing: Promise<void> | null): void
}

/** the file at one moment, by identity: any change makes another object */
interface Stand {
  readonly doc: unknown
  readonly side: unknown
  readonly outside: readonly unknown[]
}

interface Turn {
  readonly before: Stand
  /** what the turn left, taken once it is over */
  after: Stand | null
  /** the document moved between two of the turn's tools: something else wrote */
  foreign: boolean
}

export type DocsMindPort = MindEditorPort<AiRunSnapshot>

/** `host` is read at each call, so the port stays one object while App re-renders around it. */
export function createDocsMindPort(skill: AgentSkill, host: () => DocsMindHost): DocsMindPort {
  const turns = new WeakMap<AiRunSnapshot, Turn>()
  /** the turn at work, once it has a snapshot, and its document after the last tool */
  let open: { turn: Turn; doc: unknown } | null = null
  /** the tool at the document: a stop ends the turn without waiting for it */
  let tool: Promise<void> | null = null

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
    if (!turn) return false
    const now = stand()
    if (same(now, turn.before)) return undefined
    if (tool || open?.turn === turn || turn.foreign || !sameOutside(now, turn.before)) return false
    // first asked as the turn ends, when App has drawn what its tools set
    turn.after ??= now
    return same(now, turn.after)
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
      async executeTool(call, signal) {
        if (open && host().editor().state.doc !== open.doc) open.turn.foreign = true
        const work = Promise.resolve(skill.executeTool(call, signal))
        const settled = work.then(
          () => {},
          () => {},
        )
        tool = settled
        try {
          return await work
        } finally {
          if (tool === settled) tool = null
          if (open) open.doc = host().editor().state.doc
        }
      },
    },
    ready: () => host().ready(),
    runStarted: ({ question }) => {
      open = null
      host().runStarted(question)
    },
    runEnded: ({ mutated }) => {
      open = null
      host().runEnded(mutated, tool)
    },
    captureSnapshot() {
      const point = captureRunSnapshot(host().editor(), host().side())
      const turn: Turn = { before: stand(), after: null, foreign: false }
      turns.set(point, turn)
      open = { turn, doc: turn.before.doc }
      return point
    },
    undoable,
    undo(point) {
      if (!undoable(point)) throw new Error('the document is not as this turn left it')
      restoreRunSnapshot(host().editor(), point, host().side())
    },
  }
}
