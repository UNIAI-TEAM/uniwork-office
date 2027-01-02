/**
 * The Word editor as the document Mind sees it: the same tools the earlier panel runs, and the run
 * snapshot as the point a turn can be taken back to. A snapshot replaces the whole document, so
 * its undo is offered only while everything it would replace is exactly what the turn left.
 */
import type { Editor } from '@tiptap/core'
import type { AgentSkill, AgentToolCall, MindChange, MindEditorPort } from '@genoffice/agent-core'
import { mindExcerpt, mindText, type MindStringKey } from '@genoffice/ui'
import { undo, undoDepth } from '@tiptap/pm/history'
import { TableMap } from '@tiptap/pm/tables'
import { Mark, type Node } from '@tiptap/pm/model'
import type { EditorState, Plugin, Transaction } from '@tiptap/pm/state'

import { getLang } from '../i18n/locale'
import { walkOps } from './ops'
import {
  frozenScope,
  picturesReplaceLoses,
  replaceShift,
  selectionRange,
  type DocsRun,
} from './tools'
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
  insert_text_box: 'willAdd',
  accept_changes: 'willAccept',
  reject_changes: 'willReject',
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

/** the words of the block at `index`, as a card quotes them; '' where there are none */
function quote(doc: Node, index: unknown): string {
  if (typeof index !== 'number' || !Number.isInteger(index)) return ''
  if (index < 0 || index >= doc.childCount) return ''
  const block = doc.child(index)
  return mindExcerpt(block.textBetween(0, block.content.size, ' ', ' '))
}

/** the heading the block at `index` stands under; '' for a heading itself, or under none */
function sectionOf(doc: Node, index: unknown): string {
  if (typeof index !== 'number' || !Number.isInteger(index)) return ''
  for (let i = Math.min(index, doc.childCount - 1); i >= 0; i--) {
    if (doc.child(i).type.name === 'docHeading') return i === index ? '' : quote(doc, i)
  }
  return ''
}

const say = (key: MindStringKey, params?: Record<string, string>): string =>
  mindText(getLang(), key, params)

/** `what`, with the section of the block it is about, and which of alike places where needed */
function placed(doc: Node, what: string, index: unknown): string {
  const section = sectionOf(doc, index)
  const line = section ? say('inSection', { what, section }) : what
  const text = quote(doc, index)
  if (!text) return line
  // blocks that read the same under the same heading are told apart by their order
  let alike = 0
  let nth = 0
  for (let i = 0; i < doc.childCount; i++) {
    if (quote(doc, i) !== text || sectionOf(doc, i) !== section) continue
    alike++
    if (i === index) nth = alike
  }
  return alike > 1 ? say('nthPlace', { what: line, number: String(nth) }) : line
}

/** new content, named by what it comes after */
function addition(doc: Node, after: unknown): string {
  if (after === -1) return say('willAddStart')
  const text = quote(doc, after)
  if (text) return placed(doc, say('willAddAfter', { text }), after)
  if (typeof after !== 'number') return say('willAdd')
  // an empty line has no words of its own: what comes next names the place
  const next = quote(doc, after + 1)
  if (next) return placed(doc, say('willAddBefore', { text: next }), after + 1)
  return after >= doc.childCount - 1 ? say('willAddEnd') : placed(doc, say('willAdd'), after)
}

/** the table ops that add or take out a row or column, by the words for it */
const TABLE_WORDS: Record<string, MindStringKey> = {
  insertTableRow: 'willAddRow',
  deleteTableRow: 'willDeleteRow',
  insertTableColumn: 'willAddColumn',
  deleteTableColumn: 'willDeleteColumn',
}

/** the one table an op's target names, as the op itself resolves it; undefined for none or many */
function tableOf(doc: Node, target: unknown): number | undefined {
  if (!target || typeof target !== 'object') return undefined
  const named = 'blockIndexes' in target ? target.blockIndexes : undefined
  const holds = 'containsText' in target ? String(target.containsText) : ''
  const found: number[] = []
  doc.forEach((block, _, i) => {
    if (block.type.name !== 'docTable') return
    if (Array.isArray(named) && !named.includes(i)) return
    if (holds && !block.textContent.includes(holds)) return
    found.push(i)
  })
  return found.length === 1 ? found[0] : undefined
}

/** one line per row or column that goes, each named by the first words in it; one for an addition */
function tableLines(doc: Node, name: string, op: object): string[] {
  const column = name.endsWith('Column')
  const deleting = name.startsWith('delete')
  const general = [say(deleting ? 'willDelete' : 'willAdd')]
  const at = tableOf(doc, 'target' in op ? op.target : undefined)
  const index = column ? ('col' in op ? op.col : -1) : 'row' in op ? op.row : -1
  if (at === undefined || typeof index !== 'number') return general
  const table = doc.child(at)
  const map = TableMap.get(table)
  const [size, across] = column ? [map.width, map.height] : [map.height, map.width]
  const label = (line: number): string => {
    for (let other = 0; other < across; other++) {
      const cell = column ? other * map.width + line : line * map.width + other
      const text = mindExcerpt(table.nodeAt(map.map[cell]!)?.textContent ?? '')
      if (text) return text
    }
    return ''
  }
  const count = deleting && 'count' in op && typeof op.count === 'number' ? op.count : 1
  const lines: string[] = []
  for (let line = index; line < Math.min(index + count, size); line++) {
    const text = label(line)
    // one that has no words of its own is still said to go
    const words = text ? say(TABLE_WORDS[name]!, { text }) : general[0]!
    lines.push(placed(doc, words, at))
  }
  return lines.length > 0 ? lines : general
}

/**
 * One line per block of a deletion that takes a table, by number or by asking for tables: the card
 * says the table goes, not only what is written in it. Null for a deletion of no table.
 */
function tablesGone(doc: Node, target: unknown, named: readonly unknown[]): string[] | null {
  const isTable = (i: number): boolean => doc.maybeChild(i)?.type.name === 'docTable'
  let blocks = named.filter((i): i is number => typeof i === 'number' && !!doc.maybeChild(i))
  const kind = target && typeof target === 'object' && 'nodeType' in target ? target.nodeType : ''
  if (named.length === 0 && (kind === 'table' || kind === 'docTable')) {
    const holds =
      target && typeof target === 'object' && 'containsText' in target
        ? String(target.containsText)
        : ''
    doc.forEach((block, _, i) => {
      if (isTable(i) && block.textContent.includes(holds)) blocks = [...blocks, i]
    })
  }
  if (!blocks.some(isTable)) return null
  return blocks.map((i) => {
    const text = quote(doc, i)
    if (!text) return say(isTable(i) ? 'willDeleteEmptyTable' : 'willDelete')
    return placed(doc, say(isTable(i) ? 'willDeleteTable' : 'willDeleteText', { text }), i)
  })
}

/** what one op of `apply_ops` does, and to which words where it names its blocks */
function opLines(doc: Node, op: unknown): string[] {
  if (!op || typeof op !== 'object' || !('op' in op) || typeof op.op !== 'string') {
    return [say('willFormat')]
  }
  if (Object.hasOwn(TABLE_WORDS, op.op)) return tableLines(doc, op.op, op)
  if (op.op === 'findReplace' && 'find' in op && 'replace' in op) {
    const find = mindExcerpt(String(op.find))
    const replace = mindExcerpt(String(op.replace))
    // a replacement with nothing takes the words out
    return [
      String(op.replace) === ''
        ? say('willDeleteText', { text: find })
        : say('willReplaceWith', { find, replace }),
    ]
  }
  const key = OP_WORDS[op.op] ?? 'willFormat'
  const target = 'target' in op ? op.target : undefined
  const named =
    target && typeof target === 'object' && 'blockIndexes' in target ? target.blockIndexes : []
  if (key === 'willDelete') {
    const gone = tablesGone(doc, target, Array.isArray(named) ? named : [])
    if (gone) return gone
  }
  const blocks = (Array.isArray(named) ? named : []).filter((i) => quote(doc, i) !== '')
  if (blocks.length === 0) return [say(key)]
  const first = blocks[0] as number
  const text = quote(doc, first)
  if (key === 'willDelete') {
    const run = blocks.every((i, at) => i === first + at)
    if (blocks.length > 1 && run) {
      const to = quote(doc, blocks.at(-1))
      return [placed(doc, say('willDeleteRange', { from: text, to }), first)]
    }
    return blocks.map((i) =>
      placed(doc, say('willDeleteText', { text: quote(doc, i) }), i as number),
    )
  }
  if (key === 'willMove') return [placed(doc, say('willMoveText', { text }), first)]
  // one block is quoted; of several the first would stand for all
  if (key === 'willFormat' && blocks.length === 1) {
    return [placed(doc, say('willFormatText', { text }), first)]
  }
  return [say(key)]
}

/** the first block an edit can move away from its number; undefined for one that moves none */
function movesFrom(
  { name, input }: AgentToolCall,
  editor: Editor,
  tracked: boolean,
): number | undefined {
  const after = (index: unknown): number => (typeof index === 'number' ? index + 1 : Infinity)
  switch (name) {
    case 'apply_ops': {
      let from: number | undefined
      for (const op of Array.isArray(input.ops) ? input.ops : []) {
        const kind = op && typeof op === 'object' && 'op' in op ? String(op.op) : ''
        if (kind !== 'deleteBlocks' && kind !== 'moveBlocks' && kind !== 'insertToc') continue
        const named = Math.min(...blocksOf(op))
        const to =
          kind === 'moveBlocks' ? after((op as Record<string, unknown>).afterBlockIndex) : 0
        const first = Number.isFinite(named) ? Math.min(named, to || named) : 0
        from = Math.min(from ?? first, first)
      }
      return from
    }
    case 'write_document':
      return input.replaceDocument === true ? 0 : after(input.afterBlockIndex)
    case 'replace_blocks':
      // as many blocks as it takes away leave every number where it was
      return replaceShift(editor, input, tracked) === 0
        ? undefined
        : (input.startBlockIndex as number)
    case 'add_comment':
    case 'set_header_footer':
    case 'set_watermark':
    case 'replace_selection':
      return undefined
    default:
      return name.startsWith('insert_') || name === 'generate_image'
        ? after(input.afterBlockIndex)
        : undefined
  }
}

const blocksOf = (op: unknown): number[] => {
  const target = op && typeof op === 'object' && 'target' in op ? op.target : undefined
  const named =
    target && typeof target === 'object' && 'blockIndexes' in target ? target.blockIndexes : []
  return (Array.isArray(named) ? named : []).filter((i) => typeof i === 'number')
}

/** the last block an edit names by number; -1 for one that names none */
function readsUpTo({ name, input }: AgentToolCall): number {
  const numbers =
    name === 'apply_ops'
      ? (Array.isArray(input.ops) ? input.ops : []).flatMap(blocksOf)
      : [input.startBlockIndex, input.endBlockIndex, input.afterBlockIndex, input.blockIndex]
  return Math.max(-1, ...numbers.filter((n): n is number => typeof n === 'number'))
}

const MOVED =
  'An edit before this one, in the same step, moves the blocks this one names by number, so what ' +
  'it would change cannot be shown. Send the first edit alone, read the document again, then send ' +
  'the next.'

/**
 * What an edit is about to do, for the card of "ask": Word shows no preview. Plain words, with the
 * text it is about quoted, and a line of its own for whatever takes something out.
 */
function describeEdit(
  call: AgentToolCall,
  editor: Editor,
  earlier: readonly AgentToolCall[],
  run: DocsRun,
): MindChange[] {
  const { name, input } = call
  const { doc } = editor.state
  const reads = readsUpTo(call)
  // the ops of `apply_ops` calls before this one are walked with it; no other edit's are
  const walked = name === 'apply_ops' ? earlier.filter((other) => other.name === 'apply_ops') : []
  const moves = (other: AgentToolCall): boolean =>
    !walked.includes(other) && (movesFrom(other, editor, run.tracked()) ?? Infinity) <= reads
  if (earlier.some(moves)) {
    throw new Error(MOVED)
  }
  // what an edit before this one leaves is no longer the document the selection was frozen in
  const scope = earlier.length === 0 ? frozenScope(editor, run.frozenSelection()) : null
  const lines = (): string[] => {
    switch (name) {
      case 'apply_ops': {
        const opsOf = (other: AgentToolCall): unknown[] =>
          Array.isArray(other.input.ops) ? other.input.ops : []
        const ops = opsOf(call)
        const before = walked.flatMap(opsOf)
        const found: string[] = []
        let at = 0
        // each op is read against what the ones before it leave, as it will run
        const runs = walkOps(editor, [...before, ...ops], scope, (op, now) => {
          if (at++ >= before.length) found.push(...opLines(now, op))
        })
        return runs ? found : ops.flatMap((op) => opLines(doc, op))
      }
      case 'insert_content':
        return [addition(doc, input.afterBlockIndex)]
      case 'write_document':
        return [
          input.replaceDocument === true
            ? say('willRewrite')
            : addition(doc, input.afterBlockIndex),
        ]
      case 'replace_blocks': {
        const from = quote(doc, input.startBlockIndex)
        const to = quote(doc, input.endBlockIndex)
        const what =
          from && to && input.startBlockIndex !== input.endBlockIndex
            ? say('willReplaceRange', { from, to })
            : from
              ? say('willReplaceText', { text: from })
              : say('willReplace')
        const replaced = placed(doc, what, input.startBlockIndex)
        return picturesReplaceLoses(editor, input) > 0
          ? [replaced, say('willPictureDelete')]
          : [replaced]
      }
      case 'replace_selection': {
        const range = selectionRange(editor, scope)
        const text = range ? mindExcerpt(doc.textBetween(range.from, range.to, ' ', ' ')) : ''
        return [text ? say('willReplaceText', { text }) : say('willReplace')]
      }
      case 'add_comment': {
        const text =
          typeof input.text === 'string' && input.text
            ? mindExcerpt(input.text)
            : quote(doc, input.blockIndex)
        const what = text ? say('willCommentOn', { text }) : say('willComment')
        return [placed(doc, what, input.blockIndex)]
      }
      case 'set_header_footer':
        return input.text === '' ? [say('willHeader'), say('willDelete')] : [say('willHeader')]
      case 'set_watermark':
        if (typeof input.image === 'string') return [say('willPage'), say('willPicture')]
        // the two ways `resolveWatermark` reads as "take it off"
        return [
          input.text === null || (input.image === null && input.text === undefined)
            ? say('willWatermarkRemove')
            : say('willPage'),
        ]
      default:
        return [say(TOOL_WORDS[name] ?? 'willEdit')]
    }
  }
  // formatting is said once however many ops do it; each thing that goes or comes has its line
  const found = lines().filter(
    (line, at, all) => line !== say('willFormat') || all.indexOf(line) === at,
  )
  return (found.length > 0 ? found : [say('willEdit')]).map((where) => ({ where }))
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
export function createDocsMindPort(
  skill: AgentSkill,
  host: () => DocsMindHost,
  run: DocsRun = { frozenSelection: () => null, tracked: () => false },
): DocsMindPort {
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
    describe: (call, earlier = []) => describeEdit(call, host().editor(), earlier, run),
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
