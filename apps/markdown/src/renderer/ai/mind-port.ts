/**
 * The Markdown editor as the document Mind sees it: the same tools the earlier panel runs. A turn
 * holds the page (no typing, no undo) and its edits are one step of the editor's history, so the
 * turn's undo is that one step. It is only claimed while it really brings everything back.
 */
import type { Editor } from '@tiptap/core'
import type { AgentSkill, AgentToolCall, MindChange, MindEditorPort } from '@genoffice/agent-core'
import { mindText, type MindStringKey } from '@genoffice/ui'
import { undo } from '@tiptap/pm/history'
import type { Node } from '@tiptap/pm/model'
import type { EditorState, Plugin } from '@tiptap/pm/state'

import { isRunOpening, runHistoryOf } from '../editor/aiRunHistory'
import { blockIndexRange } from '../editor/ops'
import { getLang, t, type StringKey } from '../i18n/locale'

export interface MarkdownMindHost {
  editor(): Editor
  /** the raw properties block as it stands */
  frontmatter(): string
  /** counts the documents put into the editor */
  generation(): number
  /** false for a view-only copy */
  writable(): boolean
  /** source-pane text still waiting goes into the editor now */
  flush(): void
  /** the editor's own editability, once a turn has let the page go */
  restoreEditable(): void
  /** the person tried to write while a turn held the page */
  blocked(): void
  /** the server's id of the turn whose tools run from now on */
  turnNamed(turnId: string): void
  /** a turn takes the page, under this run id */
  runStarted(question: string, runId: string): void
  /** the page stays the turn's until `sealed`: a tool a stop cut off may still be at it */
  runEnded(mutated: boolean, sealed: Promise<void>): void
}

/** the file at one moment */
interface Stand {
  readonly doc: Node
  readonly frontmatter: string
  readonly generation: number
}

/** one turn, and the point it can be taken back to */
export interface MarkdownMindPoint {
  readonly runId: string
  before: Stand | null
  /** what the turn left: sealed once, when it is over and its last tool has settled */
  after: Stand | null
}

export type MarkdownMindPort = MindEditorPort<MarkdownMindPoint> & {
  /** a save renamed pictures: the same document, under their new names */
  rewrote(rewrites: ReadonlyArray<{ from: string; to: string }>): void
}

/** prosemirror-history exports no key: its plugin is known by the name the key was made with */
const isHistory = (plugin: Plugin): boolean =>
  'key' in plugin && typeof plugin.key === 'string' && plugin.key.startsWith('history$')

/**
 * How many presses of undo take the run back from `state`, and the document that leaves. Tried on
 * a copy that holds the history alone, so nothing is drawn and no other plugin runs.
 */
function pressesBack(state: EditorState, runId: string): { presses: number; doc: Node } | null {
  let at = state.reconfigure({ plugins: state.plugins.filter(isHistory) })
  for (let presses = 1; ; presses++) {
    let next: EditorState | undefined
    let opened = false
    undo(at, (tr) => {
      opened = isRunOpening(tr, runId)
      next = at.apply(tr)
    })
    if (!next) return null
    at = next
    if (opened) return { presses, doc: at.doc }
  }
}

/** the ops of `apply_ops` that do more than format */
const OP_WORDS: Record<string, MindStringKey> = {
  insertContent: 'willAdd',
  insertTable: 'willAdd',
  insertHorizontalRule: 'willAdd',
  duplicateBlocks: 'willAdd',
  insertImage: 'willPicture',
  replaceBlocks: 'willReplace',
  replaceText: 'willReplace',
  deleteBlocks: 'willDelete',
  moveBlocks: 'willMove',
  setStyle: 'willFormat',
  setLink: 'willFormat',
  setBlockType: 'willFormat',
  toggleList: 'willFormat',
}

/** what an `editTable` does, and which of the cell's numbers says where */
const TABLE_WORDS: Record<string, [label: StringKey, at?: 'row' | 'col']> = {
  addRowBefore: ['tableRowAbove', 'row'],
  addRowAfter: ['tableRowBelow', 'row'],
  deleteRow: ['tableDeleteRow', 'row'],
  addColumnBefore: ['tableColLeft', 'col'],
  addColumnAfter: ['tableColRight', 'col'],
  deleteColumn: ['tableDeleteCol', 'col'],
  toggleHeaderRow: ['tableToggleHeaderRow'],
  deleteTable: ['tableDeleteTable'],
}

const SNIPPET = 40

const fields = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

const opsOf = (input: Record<string, unknown>): Record<string, unknown>[] =>
  Array.isArray(input.ops) ? input.ops.map(fields) : []

interface Span {
  start: number
  end: number
}

/** the top-level blocks `target` names as the document stands; null when it names none */
function spanOf({ doc, selection }: EditorState, target: unknown): Span | null {
  if (target === 'selection') {
    const { startIndex, endIndex } = blockIndexRange(doc, selection.from, selection.to)
    return { start: startIndex, end: endIndex }
  }
  const { start, end } = fields(target)
  if (typeof start !== 'number' || start < 0 || start >= doc.childCount) return null
  const last = typeof end === 'number' ? end : start
  return { start, end: Math.max(start, Math.min(last, doc.childCount - 1)) }
}

const quoted = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (!flat) return ''
  return `“${flat.length > SNIPPET ? `${flat.slice(0, SNIPPET).trimEnd()}…` : flat}”`
}

/**
 * Where a person finds the blocks: their numbers from 1, which tell two alike apart, the heading
 * they stand under, and how the first and the last begin.
 */
function placeOf(doc: Node, { start, end }: Span): string {
  const number = start === end ? `¶${start + 1}` : `¶${start + 1}–${end + 1}`
  const first = doc.child(start)
  let heading = ''
  for (let i = start - 1; i >= 0 && first.type.name !== 'heading' && !heading; i--) {
    const block = doc.child(i)
    if (block.type.name === 'heading') heading = quoted(block.textContent)
  }
  let name = [heading, quoted(first.textContent)].filter(Boolean).join(' › ')
  const last = end > start ? quoted(doc.child(end).textContent) : ''
  if (last) name = `${name} … ${last}`.trim()
  return name ? `${number} ${name}` : number
}

/** the cell an `editTable` acts at, counted from 0 */
function cellOf(state: EditorState, op: Record<string, unknown>): { row: number; col: number } {
  if (op.target === 'selection') {
    const { $from } = state.selection
    for (let depth = $from.depth - 1; depth > 0; depth--) {
      if ($from.node(depth).type.name === 'table') {
        return { row: $from.index(depth), col: $from.index(depth + 1) }
      }
    }
  }
  return {
    row: typeof op.row === 'number' ? op.row : 0,
    col: typeof op.col === 'number' ? op.col : 0,
  }
}

const propertyKeys = (yaml: string): string[] =>
  yaml.split('\n').flatMap((line) => /^([^\s#:][^:]*):/.exec(line)?.[1]?.trim() ?? [])

/**
 * What an edit is about to do, for the card of "ask": Markdown shows no preview. One line for
 * each kind of change at each place, so that a deletion is said beside what it comes with.
 */
function describeEdit(
  state: EditorState,
  frontmatter: string,
  { name, input }: AgentToolCall,
): MindChange[] {
  const { doc } = state
  const line = (key: MindStringKey, place: string): string => {
    const words = mindText(getLang(), key)
    return place ? `${words}: ${place}` : words
  }
  const at = (target: unknown): string => {
    const span = spanOf(state, target)
    return span ? placeOf(doc, span) : ''
  }
  /** where something goes in: above the first block, or under another */
  const under = (anchor: unknown): string => {
    let index = typeof anchor === 'number' ? anchor : doc.childCount - 1
    if (anchor === 'selection') index = spanOf(state, 'selection')!.end
    if (index < 0) return `↑ ${at({ start: 0 })}`
    return `↓ ${at({ start: Math.min(index, doc.childCount - 1) })}`
  }
  /** the properties block is written whole: what the new one leaves out is lost */
  const properties = (yaml: string): string[] => {
    const label = t('fmProperties')
    const had = frontmatter.replace(/^---\s*$/gm, '').trim()
    if (!yaml.trim()) return [line('willDelete', label)]
    if (!had) return [line('willAdd', label)]
    const kept = new Set(propertyKeys(yaml))
    const lost = propertyKeys(had).filter((key) => !kept.has(key))
    const replaced = line('willReplace', label)
    return lost.length > 0
      ? [replaced, line('willDelete', `${label} › ${lost.join(', ')}`)]
      : [replaced]
  }
  const said = (op: Record<string, unknown>): string[] => {
    const { op: kind, target, markdown, replace, action, yaml, after } = op
    if (kind === 'setFrontmatter') return properties(String(yaml ?? ''))
    let key = (typeof kind === 'string' && OP_WORDS[kind]) || 'willEdit'
    if (kind === 'editTable') {
      const [label, axis] = TABLE_WORDS[String(action)] ?? []
      const number = axis ? ` ${cellOf(state, op)[axis] + 1}` : ''
      if (String(action).startsWith('delete')) key = 'willDelete'
      return [line(key, label ? `${at(target)} › ${t(label)}${number}` : at(target))]
    }
    // text replaced by nothing is a deletion
    if (kind === 'replaceBlocks' && !String(markdown ?? '').trim()) key = 'willDelete'
    if (kind === 'replaceText' && !replace) key = 'willDelete'
    if (kind === 'moveBlocks') return [line(key, `${at(target)} → ${under(after)}`)]
    return [line(key, target === undefined ? under(after) : at(target))]
  }
  const lines = (): string[] => {
    if (name === 'apply_ops') {
      const ops = opsOf(input)
      // an earlier op moves the selection: a later one would not act on what the card shows
      if (
        ops.length > 1 &&
        ops.some((op) => op.target === 'selection' || op.after === 'selection')
      ) {
        throw new Error(
          'Name the blocks by index: "selection" is only taken in a call that holds one op.',
        )
      }
      // and an edit of a table moves its rows and columns under the next one
      const tables = ops
        .filter((op) => op.op === 'editTable')
        .map((op) => spanOf(state, op.target)?.start)
      if (new Set(tables).size < tables.length) {
        throw new Error('Edit one table once in a call: send the next edit of it on its own.')
      }
      return ops.flatMap(said)
    }
    if (name === 'write_document') {
      if (input.replaceDocument === true) return [line('willRewrite', '')]
      return [line('willAdd', under(input.afterIndex))]
    }
    if (name === 'insert_image') return [line('willPicture', under(input.afterIndex))]
    return []
  }
  const found = [...new Set(lines())]
  return (found.length > 0 ? found : [line('willEdit', '')]).map((where) => ({ where }))
}

/**
 * What a call's ops point at: the blocks themselves, which an edit replaces and a move puts
 * elsewhere, so that two alike are still two. An edit is made only while these are what its card
 * showed.
 */
function pointedBy(
  state: EditorState,
  frontmatter: string,
  { name, input }: AgentToolCall,
): unknown[] {
  const found: unknown[] = []
  const blocks = (target: unknown): void => {
    const span = spanOf(state, target)
    if (!span) return void found.push(null)
    for (let i = span.start; i <= span.end; i++) found.push(state.doc.child(i))
  }
  /** the block something goes in under; the document's end is wherever it then is */
  const under = (anchor: unknown): void => {
    if (anchor === 'selection') blocks('selection')
    else if (typeof anchor === 'number' && anchor >= 0) blocks({ start: anchor })
  }
  if (name !== 'apply_ops') {
    under(input.afterIndex)
    return found
  }
  for (const op of opsOf(input)) {
    if (op.op === 'setFrontmatter') found.push(frontmatter)
    if (op.target !== undefined) blocks(op.target)
    under(op.after)
    if (op.op === 'editTable') found.push(...Object.values(cellOf(state, op)))
  }
  return found
}

export function createMarkdownMindPort(
  skill: AgentSkill,
  host: () => MarkdownMindHost,
): MarkdownMindPort {
  let turns = 0
  /** the turn at work */
  let open: MarkdownMindPoint | null = null
  /** the tool at the document: a stop ends the turn without waiting for it */
  let tool: Promise<void> | null = null
  /** the last turn is still being sealed: the next one waits for it */
  let settling: Promise<void> | null = null
  /** a question asked meanwhile, whose page starts once the last turn has let go */
  let waiting: string | null = null
  /** picture names a save replaced, old to new */
  const renamed = new Map<string, string>()

  const stand = (): Stand => ({
    doc: host().editor().state.doc,
    frontmatter: host().frontmatter(),
    generation: host().generation(),
  })

  /** a document with every picture under its latest name */
  const named = (doc: Node): string => {
    let text = JSON.stringify(doc.toJSON())
    for (const [from, to] of renamed) {
      text = text.replaceAll(JSON.stringify(from).slice(1, -1), JSON.stringify(to).slice(1, -1))
    }
    return text
  }
  const sameDoc = (a: Node, b: Node): boolean =>
    a.eq(b) || (renamed.size > 0 && named(a) === named(b))

  /** the file as `revision` last saw it, and how many others it has seen */
  let seen: Stand | null = null
  let version = 0
  /** what each carded call pointed at, by call id */
  const carded = new Map<string, unknown[]>()
  const pointedAt = (call: AgentToolCall): unknown[] =>
    pointedBy(host().editor().state, host().frontmatter(), call)

  /** the last walk through the history: the panel asks at each render */
  let walked:
    { state: EditorState; runId: string; found: ReturnType<typeof pressesBack> } | undefined
  const walk = (runId: string): ReturnType<typeof pressesBack> => {
    const { state } = host().editor()
    if (walked?.state !== state || walked.runId !== runId) {
      walked = { state, runId, found: pressesBack(state, runId) }
    }
    return walked.found
  }

  /** how undo stands for a turn that changed something in the document still open */
  const reach = (point: MarkdownMindPoint): { presses: number } | null => {
    const { before, after } = point
    if (!before || !after || after.generation !== host().generation() || !host().writable()) {
      return null
    }
    // a properties block the turn changed and someone changed again would be overwritten
    if (before.frontmatter !== after.frontmatter && host().frontmatter() !== after.frontmatter) {
      return null
    }
    const found = walk(point.runId)
    return found && sameDoc(found.doc, before.doc) ? { presses: found.presses } : null
  }

  const undoable = (point: MarkdownMindPoint): boolean | undefined => {
    const { before, after } = point
    if (!before || !after) return false
    if (before.frontmatter === after.frontmatter && sameDoc(before.doc, after.doc)) return undefined
    return (
      reach(point)?.presses === 1 &&
      sameDoc(host().editor().state.doc, after.doc) &&
      host().frontmatter() === after.frontmatter
    )
  }

  const start = (question: string, point: MarkdownMindPoint): void => {
    host().runStarted(question, point.runId)
    runHistoryOf(host().editor()).begin(point.runId, { onBlocked: () => host().blocked() })
  }

  return {
    skill: {
      id: skill.id,
      // read through: view-only changes the tools and what is said of them
      get systemPrompt() {
        return skill.systemPrompt
      },
      get tools() {
        return skill.tools
      },
      buildContext: () => skill.buildContext?.() ?? '',
      executeTool(call, signal) {
        // an earlier edit of the same step may have moved what this one was shown to act on
        const shown = carded.get(call.id)
        const now = shown && pointedAt(call)
        if (shown && (shown.length !== now!.length || shown.some((at, i) => at !== now![i]))) {
          return {
            output:
              'What this call names is not what the card showed the person: an earlier edit moved it. Nothing was changed. Read the document again and send this edit on its own.',
            summary: mindText(getLang(), 'willEdit'),
            isError: true,
            mutated: false,
          }
        }
        const work = (async () => skill.executeTool(call, signal))()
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
    describe(call) {
      const lines = describeEdit(host().editor().state, host().frontmatter(), call)
      carded.set(call.id, pointedAt(call))
      return lines
    },
    // a save only renames pictures, which is no change of the file
    revision() {
      const now = stand()
      const unchanged =
        seen !== null &&
        seen.generation === now.generation &&
        seen.frontmatter === now.frontmatter &&
        sameDoc(seen.doc, now.doc)
      if (!unchanged) version++
      seen = now
      return String(version)
    },
    turnNamed: (turnId) => host().turnNamed(turnId),
    async ready() {
      await settling
      if (waiting !== null && open) start(waiting, open)
      waiting = null
      host().flush()
    },
    runStarted: ({ question }) => {
      carded.clear()
      open = { runId: `mind-${++turns}`, before: null, after: null }
      if (settling) waiting = question
      else start(question, open)
    },
    runEnded: ({ mutated }) => {
      const turn = open
      open = null
      // dropped while it still waited for the last turn: its page never started
      if (waiting !== null || !turn) {
        waiting = null
        return
      }
      const sealed: Promise<void> = (tool ?? Promise.resolve()).then(() => {
        const editor = host().editor()
        if (!editor.isDestroyed) {
          if (turn.before) turn.after = stand()
          runHistoryOf(editor).end(turn.runId, mutated)
          host().restoreEditable()
        }
        if (settling === sealed) settling = null
      })
      settling = sealed
      host().runEnded(mutated, sealed)
    },
    captureSnapshot() {
      // asked before each tool until one has changed something: one point for the whole turn
      const turn = open ?? { runId: '', before: null, after: null }
      turn.before ??= stand()
      return turn
    },
    rewrote(rewrites) {
      for (const [from, to] of renamed) {
        const next = rewrites.find((r) => r.from === to)
        if (next) renamed.set(from, next.to)
      }
      for (const { from, to } of rewrites) if (from !== to) renamed.set(from, to)
      walked = undefined
    },
    undoable,
    undoKeys(point) {
      const found = reach(point)
      return found
        ? { place: 'document', laterFirst: found.presses > 1, presses: found.presses }
        : undefined
    },
    undo(point) {
      // what still waits in the source pane would otherwise land on top of the undo
      host().flush()
      if (!undoable(point)) throw new Error('the document is not as this turn left it')
      host().editor().commands.undo()
    },
  }
}
