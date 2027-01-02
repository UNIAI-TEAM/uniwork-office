/**
 * The HTML editor as the document Mind sees it: the same tools the earlier panel runs, and the
 * source history's one step of a turn as the point it can be taken back to. A turn's undo is the
 * editor's own Ctrl+Z, offered only while pressing it provably brings back all the turn changed.
 */
import { undo } from '@codemirror/commands'
import type { EditorState, Text } from '@codemirror/state'
import type { AgentSkill, AgentToolCall, MindChange, MindEditorPort } from '@genoffice/agent-core'

export interface HtmlMindHost {
  /** the source editor's state; null while there is none */
  source(): EditorState | null
  /** lands in the source what the page view and the open panels still hold */
  flush(): void
  /** the one undo step of a turn in the source editor */
  history: { begin(id: string): void; end(): void }
  /** one press of the editor's undo */
  undo(): void
  /** resolves once the document can be read whole */
  ready(): Promise<void>
  /** the server's id of the turn whose tools run from now on */
  turnNamed(turnId: string): void
  /** a turn begins: the page is the turn's until `runEnded` */
  runStarted(question: string): void
  /** the page stays the turn's until `sealed`: a tool a stop cut off may still be at it */
  runEnded(mutated: boolean, sealed: Promise<void>): void
  /** the panel is no longer there */
  gone(): boolean
  /** before a tool that writes: the page view holds what a marked conversation needs of it */
  markBeforeWrite(signal?: AbortSignal): Promise<void>
  /** what `call` is about to do, for the card of "ask"; touches nothing */
  describe(call: AgentToolCall): MindChange[]
  /** the last time a save rewrote the source by itself: no change of the file */
  savedRewrite?(): { from: string; to: string } | null
}

interface Turn {
  before: Text
  /** the source as the turn's last write left it */
  last: Text
  /** what the turn left: sealed once, when it is over and its last tool has settled */
  after: Text | null
  /** something else wrote while the turn was at work */
  foreign: boolean
  written: boolean
}

export type HtmlMindPort = MindEditorPort<Turn> & {
  /** every write a tool makes goes through here, so that it is told from the person's */
  wrote<T>(write: () => T): T
}

/** what a write answers that was still waiting for the page view when its turn stopped */
const NOT_RUN = {
  output: 'stopped before this ran; the document is unchanged',
  isError: true,
  mutated: false,
  summary: '',
}

/** what a write answers when the page was written to while it waited or was being made */
const CHANGED = {
  output:
    'the document changed before this could be written, so it was not written; read it again before editing',
  isError: true,
  mutated: false,
  summary: '',
}

/** thrown by a write that would land on a page someone else has changed since the tool began */
class PageChanged extends Error {}

/** the tools that change the page */
const WRITES = new Set(['apply_ops', 'generate_image', 'plan_page', 'write_document'])

/**
 * How many presses of undo take the turn back from `state`, 0 when none do: pressed down to the
 * source as the turn left it, and on to the one before it. A text that only matches the one
 * before, the turn already taken back, is never reached that way. Tried on copies of the state,
 * so nothing is drawn.
 */
function undoPresses(state: EditorState, after: Text, before: Text): number {
  let at = state
  let passed = false
  for (let presses = 1; ; presses++) {
    passed ||= at.doc.eq(after)
    let next: EditorState | undefined
    undo({ state: at, dispatch: (tr) => (next = tr.state) })
    if (!next) return 0
    at = next
    if (passed && at.doc.eq(before)) return presses
  }
}

/** `host` is read at each call, so the port stays one object while App re-renders around it. */
export function createHtmlMindPort(skill: AgentSkill, host: () => HtmlMindHost): HtmlMindPort {
  /** the turn at work, once it has a point */
  let open: Turn | null = null
  /** the turn not yet sealed, which a late write still belongs to */
  let unsealed: Turn | null = null
  /** the tool at the document: a stop ends the turn without waiting for it */
  let tool: Promise<void> | null = null
  /** the last turn is still being sealed: the next one waits for it */
  let settling: Promise<void> | null = null
  /** a question asked meanwhile, whose step starts once the last turn has let go */
  let waiting: string | null = null
  let runs = 0
  /** the source as `revision` last saw it, and how many others it has seen */
  let seen: Text | null = null
  let version = 0
  /** the page a write tool is working from, as its own writes leave it */
  let guard: string | null = null

  const doc = (): Text | null => host().source()?.doc ?? null

  /** another value after every change of the page, what the page view still holds included */
  const revision = (): string => {
    host().flush()
    const now = doc()
    if (now && !seen?.eq(now)) {
      const save = host().savedRewrite?.()
      if (!(save && seen?.toString() === save.from && now.toString() === save.to)) version++
      seen = now
    }
    return String(version)
  }

  const start = (question: string): void => {
    host().flush()
    host().history.begin(`mind-${++runs}`)
    host().runStarted(question)
  }

  /** the last walk through the history: the panel asks at each render */
  let walked: { state: EditorState; turn: Turn; presses: number } | undefined
  const pressesBack = (turn: Turn): number => {
    const state = host().source()
    if (!state || !turn.after) return 0
    if (walked?.state !== state || walked.turn !== turn) {
      walked = { state, turn, presses: undoPresses(state, turn.after, turn.before) }
    }
    return walked.presses
  }

  const undoable = (turn: Turn): boolean | undefined => {
    if (!turn.after) return false
    if (turn.after.eq(turn.before)) return undefined
    if (turn.foreign) return false
    return doc()?.eq(turn.after) === true && pressesBack(turn) > 0
  }

  return {
    skill: {
      id: skill.id,
      // read through: a view-only document changes the tools and what is said of them
      get systemPrompt() {
        return skill.systemPrompt
      },
      get tools() {
        return skill.tools
      },
      buildContext: () => skill.buildContext?.() ?? '',
      executeTool(call, signal) {
        const turn = open
        const before = turn?.last
        const work = (async () => {
          if (WRITES.has(call.name)) {
            // an agreed card stands for the page as it is now, and the wait below takes its time
            const asked = revision()
            await host().markBeforeWrite(signal)
            // a stop in that wait has let the turn go, and its limit to a selection with it
            if (signal?.aborted || host().gone() || open !== turn) return NOT_RUN
            if (revision() !== asked) return CHANGED
            guard = asked
          }
          const wroteSince = (): boolean => !!turn && !!before && !turn.last.eq(before)
          try {
            const execution = await skill.executeTool(call, signal)
            return wroteSince() ? { ...execution, mutated: true } : execution
          } catch (err) {
            if (!(err instanceof PageChanged)) throw err
            return { ...CHANGED, mutated: wroteSince() }
          } finally {
            guard = null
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
    wrote<T>(write: () => T): T {
      // a page that took long to write, or to be kept, must not land on what was typed meanwhile
      if (guard !== null && revision() !== guard) throw new PageChanged()
      const turn = unsealed
      host().flush()
      const held = doc()
      if (turn && held && !held.eq(turn.last)) turn.foreign = true
      const out = write()
      const left = doc()
      if (turn && left) {
        turn.last = left
        turn.written = true
      }
      if (guard !== null) guard = revision()
      return out
    },
    describe: (call) => host().describe(call),
    revision,
    turnNamed: (turnId) => host().turnNamed(turnId),
    async ready() {
      await settling
      if (waiting !== null) {
        start(waiting)
        waiting = null
      }
      await host().ready()
    },
    runStarted: ({ question }) => {
      open = null
      if (settling) waiting = question
      else start(question)
    },
    runEnded: ({ mutated }) => {
      const turn = open
      open = null
      // dropped while it still waited for the last turn: its step never started
      if (waiting !== null) {
        waiting = null
        return
      }
      const seal = (): void => {
        if (host().gone()) return
        host().flush()
        host().history.end()
        const held = doc()
        if (turn) {
          turn.after = held ?? turn.last
          if (!turn.after.eq(turn.last)) turn.foreign = true
          if (unsealed === turn) unsealed = null
        }
      }
      // with no tool at the page the turn is sealed now: what the person types next is theirs
      if (!tool) {
        seal()
        host().runEnded(mutated, Promise.resolve())
        return
      }
      const sealed: Promise<void> = tool.then(() => {
        seal()
        if (settling === sealed) settling = null
      })
      settling = sealed
      host().runEnded(mutated, sealed)
    },
    captureSnapshot() {
      host().flush()
      const held = doc()
      if (!held) throw new Error('the editor is not there yet')
      // the controller asks again until a tool changes something
      if (!open) {
        open = { before: held, last: held, after: null, foreign: false, written: false }
        unsealed = open
      } else if (!open.written) {
        open.before = held
        open.last = held
      }
      return open
    },
    undoable,
    undoKeys(turn) {
      if (!turn.after || turn.foreign) return undefined
      const presses = pressesBack(turn)
      return presses > 0 ? { place: 'document', laterFirst: presses > 1, presses } : undefined
    },
    undo(turn) {
      if (!undoable(turn)) throw new Error('the document is not as this turn left it')
      for (let press = pressesBack(turn); press > 0; press--) host().undo()
    },
  }
}
