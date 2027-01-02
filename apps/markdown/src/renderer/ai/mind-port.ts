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
import { getLang, t } from '../i18n/locale'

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

const SNIPPET = 40

const fields = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

const quoted = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return `“${flat.length > SNIPPET ? `${flat.slice(0, SNIPPET).trimEnd()}…` : flat}”`
}

/** where a person finds block `index`: the heading it stands under, then how it begins */
function placeOf(doc: Node, index: number): string {
  if (index < 0 || doc.childCount === 0) return ''
  const at = Math.min(index, doc.childCount - 1)
  const names: string[] = []
  for (let i = at; i >= 0; i--) {
    const block = doc.child(i)
    if (block.type.name !== 'heading' || !block.textContent.trim()) continue
    names.push(quoted(block.textContent))
    if (i === at) return names[0]!
    break
  }
  const own = doc.child(at).textContent
  if (own.trim()) names.push(quoted(own))
  return names.join(' › ')
}

/** the block the person's selection starts, or ends, in */
const selected = ({ doc, selection }: EditorState, end = false): number =>
  Math.min(doc.resolve(end ? selection.to : selection.from).index(0), doc.childCount - 1)

/**
 * What an edit is about to do, for the card of "ask": Markdown shows no preview. One line for
 * each kind of change at each place, so that a deletion is said beside what it comes with.
 */
function describeEdit(state: EditorState, { name, input }: AgentToolCall): MindChange[] {
  const { doc } = state
  const line = (key: MindStringKey, place: string): string => {
    const words = mindText(getLang(), key)
    return place ? `${words}: ${place}` : words
  }
  const after = (anchor: unknown): string => {
    if (anchor === 'selection') return placeOf(doc, selected(state, true))
    return placeOf(doc, typeof anchor === 'number' ? anchor : doc.childCount - 1)
  }
  const op = (raw: unknown): string => {
    const { op: kind, target, markdown, replace, action, yaml, after: anchor } = fields(raw)
    if (kind === 'setFrontmatter') {
      return line(String(yaml ?? '').trim() ? 'willEdit' : 'willDelete', t('fmProperties'))
    }
    let key = (typeof kind === 'string' && OP_WORDS[kind]) || 'willEdit'
    // text replaced by nothing is a deletion, and so are a table's rows and columns
    if (kind === 'replaceBlocks' && !String(markdown ?? '').trim()) key = 'willDelete'
    if (kind === 'replaceText' && !replace) key = 'willDelete'
    if (kind === 'editTable' && String(action).startsWith('delete')) key = 'willDelete'
    if (anchor !== undefined && target === undefined) return line(key, after(anchor))
    const { start } = fields(target)
    return line(key, placeOf(doc, typeof start === 'number' ? start : selected(state)))
  }
  const lines = (): string[] => {
    if (name === 'apply_ops') return Array.isArray(input.ops) ? input.ops.map(op) : []
    if (name === 'write_document') {
      if (input.replaceDocument === true) return [line('willRewrite', '')]
      return [line('willAdd', after(input.afterIndex))]
    }
    if (name === 'insert_image') return [line('willPicture', after(input.afterIndex))]
    return []
  }
  const found = [...new Set(lines())]
  return (found.length > 0 ? found : [line('willEdit', '')]).map((where) => ({ where }))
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
    describe: (call) => describeEdit(host().editor().state, call),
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
