/**
 * The Word editor as the document Mind sees it: the same tools the earlier panel runs, and the run
 * snapshot as the point a turn can be taken back to. A snapshot replaces the whole document, so
 * its undo is offered only while everything it would replace is exactly what the turn left.
 */
import type { Editor } from '@tiptap/core'
import type { AgentSkill, AgentToolCall, MindChange, MindEditorPort } from '@genoffice/agent-core'
import { mindText, type MindStringKey } from '@genoffice/ui'
import { undo, undoDepth } from '@tiptap/pm/history'
import { Mark, type Node } from '@tiptap/pm/model'
import type { EditorState, Plugin, Transaction } from '@tiptap/pm/state'

import { getLang } from '../i18n/locale'
import { picturesReplaceLoses } from './tools'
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
  /** resolves once the document can be read whole */
  ready(): Promise<void>
  /** the server's id of the turn whose tools run from now on */
  turnNamed(turnId: string): void
  /** a turn begins: the page is the turn's until `runEnded` */
  runStarted(question: string): void
  /** the page stays the turn's until `sealed`: a tool a stop cut off may still be at it */
  runEnded(mutated: boolean, sealed: Promise<void>): void
  /** the panel is no longer there: a turn that settles now is not to be watched */
  gone(): boolean
}

/** the file at one moment, by identity: any change makes another object */
interface Stand {
  readonly doc: Node
  readonly side: unknown
}

interface Turn {
  readonly before: Stand
  /** the file as the turn's last tool left it */
  last: Stand
  /** what the turn left: sealed once, when it is over and its last tool has settled */
  after: Stand | null
  /** something else wrote while the turn was at work */
  foreign: boolean
  /** undo has taken its step off the history: no text that matches brings it back */
  undone: boolean
}

export type DocsMindPort = MindEditorPort<AiRunSnapshot> & {
  /** the person wrote outside the panel while the turn was at work */
  touched(): void
  /** lets go of the editor, which outlives the panel */
  unwatch(): void
}

/** rewritten outside the history by a save or by the AI marker: not what anyone wrote */
const BOOKKEEPING: Record<string, true> = {
  docxIndex: true,
  docxEpoch: true,
  originalStructure: true,
  originalFormatting: true,
  aiChanged: true,
}

const TOOL_WORDS: Record<string, MindStringKey> = {
  insert_content: 'willAdd',
  insert_text_box: 'willAdd',
  write_document: 'willAdd',
  replace_blocks: 'willReplace',
  replace_selection: 'willReplace',
  accept_changes: 'willAccept',
  reject_changes: 'willReject',
  add_comment: 'willComment',
  reply_comment: 'willComment',
  resolve_comment: 'willResolve',
  delete_comment: 'willCommentDelete',
  insert_footnote: 'willNote',
  insert_endnote: 'willNote',
  edit_note: 'willNote',
  delete_note: 'willNoteDelete',
  insert_image: 'willPicture',
  insert_picture: 'willPicture',
  generate_image: 'willPicture',
  insert_chart: 'willChart',
  edit_chart: 'willChart',
  set_header_footer: 'willHeader',
  set_page_setup: 'willPage',
  set_watermark: 'willPage',
  insert_section_break: 'willPage',
  define_style: 'willFormat',
  create_document: 'willNewFile',
}

/** the ops of `apply_ops` that do more than format */
const OP_WORDS: Record<string, MindStringKey> = {
  deleteBlocks: 'willDelete',
  findReplace: 'willReplace',
  moveBlocks: 'willMove',
  setImageProperties: 'willPicture',
  insertToc: 'willAdd',
}

function opWord(op: unknown): MindStringKey {
  if (!op || typeof op !== 'object' || !('op' in op) || typeof op.op !== 'string') {
    return 'willFormat'
  }
  // a replacement with nothing takes the words out
  if (op.op === 'findReplace' && 'replace' in op && op.replace === '') return 'willDelete'
  return OP_WORDS[op.op] ?? 'willFormat'
}

/**
 * What an edit is about to do, for the card of "ask": Word shows no preview. One line per kind of
 * thing, so that a deletion is said beside what it comes with.
 */
function describeEdit(call: AgentToolCall, editor: Editor): MindChange[] {
  const { name, input } = call
  const keys = (): MindStringKey[] => {
    switch (name) {
      case 'apply_ops':
        return (Array.isArray(input.ops) ? input.ops : []).map(opWord)
      case 'write_document':
        return [input.replaceDocument === true ? 'willRewrite' : 'willAdd']
      case 'replace_blocks':
        return picturesReplaceLoses(editor, input) > 0
          ? ['willReplace', 'willPictureDelete']
          : ['willReplace']
      case 'set_header_footer':
        return input.text === '' ? ['willHeader', 'willDelete'] : ['willHeader']
      case 'set_watermark':
        if (typeof input.image === 'string') return ['willPage', 'willPicture']
        // the two ways `resolveWatermark` reads as "take it off"
        return [
          input.text === null || (input.image === null && input.text === undefined)
            ? 'willWatermarkRemove'
            : 'willPage',
        ]
      default:
        return [TOOL_WORDS[name] ?? 'willEdit']
    }
  }
  const found = [...new Set(keys())]
  return (found.length > 0 ? found : (['willEdit'] as const)).map((key) => ({
    where: mindText(getLang(), key),
  }))
}

function sameContent(a: Node, b: Node): boolean {
  if (a === b) return true
  if (a.type !== b.type || a.text !== b.text || a.childCount !== b.childCount) return false
  if (!Mark.sameSet(a.marks, b.marks)) return false
  for (const key in a.attrs) {
    if (BOOKKEEPING[key] || a.attrs[key] === b.attrs[key]) continue
    if (JSON.stringify(a.attrs[key]) !== JSON.stringify(b.attrs[key])) return false
  }
  for (let i = 0; i < a.childCount; i++) {
    if (!sameContent(a.child(i), b.child(i))) return false
  }
  return true
}

/** prosemirror-history exports no key: its plugin is known by the name the key was made with */
const isHistory = (plugin: Plugin): boolean =>
  'key' in plugin && typeof plugin.key === 'string' && plugin.key.startsWith('history$')

/**
 * How many presses of undo take the turn back from `state`, 0 when none do: pressed down to the
 * document as the turn left it, once more has to give the one before it. A text that only matches
 * the one before, the turn already taken back, is never reached that way. Tried on a copy that
 * holds the history alone, so nothing is drawn and no other plugin runs.
 */
function undoPresses(state: EditorState, after: Node, before: Node): number {
  let at = state.reconfigure({ plugins: state.plugins.filter(isHistory) })
  for (let presses = 1; ; presses++) {
    const onTurn = sameContent(at.doc, after)
    let next: EditorState | undefined
    undo(at, (tr) => {
      next = at.apply(tr)
    })
    if (!next) return 0
    at = next
    if (onTurn && sameContent(at.doc, before)) return presses
  }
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
  /** the file as `revision` last saw it, and how many others it has seen */
  let seen: Stand | null = null
  let version = 0

  const stand = (): Stand => ({
    doc: host().editor().state.doc,
    side: host().side()?.capture(),
  })
  const same = (a: Stand, b: Stand): boolean =>
    a.doc === b.doc && (host().side()?.unchanged(a.side, b.side) ?? true)

  let unwatch = (): void => {}
  /**
   * The turn's step is on top of the history as it is sealed. An undo that leaves fewer steps
   * than that has taken it off. Only the last turn is asked about, so one is watched.
   */
  const watchStep = (turn: Turn): void => {
    if (host().gone()) return
    const editor = host().editor()
    const depth = undoDepth(editor.state)
    const onTransaction = ({ transaction }: { transaction: Transaction }): void => {
      const history = transaction.getMeta('history$') as { redo?: boolean } | undefined
      if (history && !history.redo && undoDepth(editor.state) < depth) turn.undone = true
    }
    unwatch()
    editor.on('transaction', onTransaction)
    unwatch = () => void editor.off('transaction', onTransaction)
  }

  /** the last walk through the history: the panel asks at each render */
  let walked: { doc: Node; history: unknown; after: Stand; presses: number } | undefined
  const pressesBack = (before: Stand, after: Stand): number => {
    const { state } = host().editor()
    const history = state.plugins.find(isHistory)?.getState(state)
    if (walked?.doc !== state.doc || walked.history !== history || walked.after !== after) {
      const presses = undoPresses(state, after.doc, before.doc)
      walked = { doc: state.doc, history, after, presses }
    }
    return walked.presses
  }

  const undoable = (point: AiRunSnapshot): boolean | undefined => {
    const turn = turns.get(point)
    if (!turn?.after) return false
    if (same(turn.after, turn.before)) return undefined
    if (turn.foreign) return false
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
    describe: (call) => describeEdit(call, host().editor()),
    // by content: a save re-reads the file and rewrites its bookkeeping, which is no change of it
    revision() {
      const now = stand()
      const side = host().side()
      const unchanged =
        seen !== null &&
        sameContent(seen.doc, now.doc) &&
        (!side || side.unchanged(seen.side, now.side) || side.alike(seen.side, now.side))
      if (!unchanged) version++
      seen = now
      return String(version)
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
          watchStep(turn)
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
      const turn: Turn = { before, last: before, after: null, foreign: false, undone: false }
      turns.set(point, turn)
      open = turn
      unsealed = turn
      return point
    },
    touched: () => {
      if (unsealed) unsealed.foreign = true
    },
    unwatch: () => unwatch(),
    undoable,
    undoKeys(point) {
      const turn = turns.get(point)
      if (!turn?.after || turn.foreign || turn.undone) return undefined
      // what the turn wrote beside the document is in no history
      if (!(host().side()?.unchanged(turn.before.side, turn.after.side) ?? true)) return undefined
      const presses = pressesBack(turn.before, turn.after)
      return presses > 0 ? { place: 'document', laterFirst: presses > 1, presses } : undefined
    },
    // what the turn wrote beside the document is in no history
    keysMiss(point) {
      const turn = turns.get(point)
      if (!turn?.after) return false
      return !(host().side()?.unchanged(turn.before.side, turn.after.side) ?? true)
    },
    undo(point) {
      if (!undoable(point)) throw new Error('the document is not as this turn left it')
      restoreRunSnapshot(host().editor(), point, host().side())
    },
  }
}
