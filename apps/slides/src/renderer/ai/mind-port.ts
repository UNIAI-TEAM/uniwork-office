/**
 * The Slides editor as the document Mind sees it: the same tools the earlier panel runs, and one
 * history batch per turn, so that one Undo takes the whole turn back. The history lives with the
 * session (main process, or the web frame's engine), which says how many presses that is.
 */
import type { AgentSkill, AgentToolCall, MindChange, MindEditorPort } from '@genoffice/agent-core'
import { mindExcerpt, mindText, type MindStringKey } from '@genoffice/ui'
import type { RenderNode, RenderSlide, TableRenderNode } from '@genoffice/pptx-render'
import { tokenizer } from 'acorn'

import { getLang, t } from '../i18n/locale'
import { textForModel } from './redact-view'
import { findNodeById, opLabel } from './slides-skill'

/** what a layout script's writes do, by the name it calls them with */
const SCRIPT_LABELS = [
  [['setText'], 'aiOpEditText'],
  [['setStyle'], 'aiOpEditFormat'],
  [['setFill'], 'aiOpSetFill'],
  [['setStroke'], 'aiOpSetStroke'],
  [['setBox', 'moveBy', 'resizeBy'], 'aiOpMoveElement'],
] as const

/** the names a script uses, as its runner reads them: none from a string or a comment */
function scriptNames(code: string): Set<string> {
  const names = new Set<string>()
  try {
    for (const token of tokenizer(code, { ecmaVersion: 'latest' })) {
      // `value` is the decoded name, whatever way the script spelled it
      if (token.type.label === 'name') names.add(String((token as { value?: unknown }).value))
    }
  } catch {
    // a script that cannot be read does not run either
  }
  return names
}

/** whether an op takes something out that its own label does not already say is deleted */
function destroys(op: object, name: string): boolean {
  if (name === 'deleteSlide' || name === 'deleteElement') return false
  return (
    /^(delete|remove|clear)/.test(name) ||
    (name === 'tableStructure' && 'kind' in op && String(op.kind).startsWith('delete')) ||
    (name === 'editSmartArtNode' && 'action' in op && String(op.action).startsWith('delete')) ||
    (name === 'findReplace' && 'replace' in op && op.replace === '')
  )
}

/**
 * The deck as the ops of one card leave it, one after another: the executor reads each slide, row
 * and column number against what the ops before it did.
 */
interface Walk {
  /** by the number an op would name it with now: the slide it was, null for one that is new */
  slides: Array<number | null>
  /** the words of each cell of a table some op has named, by slide and element */
  tables: Map<string, string[][]>
}

const words = (table: TableRenderNode): string[][] => {
  const grid: string[][] = []
  for (const cell of table.cells) {
    const text = cell.text?.lines.flatMap((line) => line.runs.map((run) => run.text)).join('')
    ;(grid[cell.row] ??= [])[cell.col] = text?.trim() ?? ''
  }
  return grid
}

/**
 * The rows or columns a `tableStructure` adds or takes out, each named by its first words, and the
 * table as the op leaves it. Null where a line has none: the op's general words say it then.
 */
function tableLines(grid: string[][], op: object): string[] | null {
  const kind = 'kind' in op ? String(op.kind) : ''
  const index = 'index' in op && typeof op.index === 'number' ? op.index : -1
  const count = 'count' in op && typeof op.count === 'number' ? op.count : 1
  const column = kind.endsWith('col')
  const deleting = kind.startsWith('delete')
  const key = deleting
    ? column
      ? 'willDeleteColumn'
      : 'willDeleteRow'
    : column
      ? 'willAddColumn'
      : 'willAddRow'
  const size = column ? (grid[0]?.length ?? 0) : grid.length
  const label = (line: number): string =>
    (column ? grid.map((row) => row[line]) : (grid[line] ?? [])).find((text) => text) ?? ''
  // a delete takes `count` of them from `index` on; an addition stands beside the one at `index`
  const named: string[] = []
  for (let i = index; i < Math.min(index + (deleting ? count : 1), size); i++) named.push(label(i))

  const at = deleting || ('before' in op && op.before === true) ? index : index + 1
  const added = deleting ? 0 : count
  if (column)
    for (const row of grid) row.splice(at, deleting ? count : 0, ...Array<string>(added).fill(''))
  else grid.splice(at, deleting ? count : 0, ...Array.from({ length: added }, () => [] as string[]))

  if (named.length === 0 || named.some((text) => !text)) return null
  return named.map((text) => mindText(getLang(), key, { text: mindExcerpt(text) }))
}

/** where an op leaves the slides, for the numbers of the ops after it */
function moveSlides(order: Walk['slides'], kind: string, at: number, op: object): void {
  if (kind === 'deleteSlide') order.splice(at, 1)
  else if (kind === 'moveSlide' && 'to' in op && typeof op.to === 'number') {
    order.splice(op.to, 0, ...order.splice(at, 1))
  } else if (/^(duplicateSlide|addBlankSlide|addSlideWithLayout)$/.test(kind)) {
    order.splice(at + 1, 0, null)
  }
}

/** what an op does to the element it names, in that element's own words; null where it has none */
function elementLines(node: RenderNode | undefined, kind: string): string[] | null {
  if (!node) return null
  if (kind !== 'setText' && kind !== 'deleteElement') return null
  const text = mindExcerpt(textForModel(node, true))
  if (!text) return null
  if (kind === 'setText') return [mindText(getLang(), 'willReplaceText', { text })]
  return [
    mindText(getLang(), node.type === 'table' ? 'willDeleteTable' : 'willDeleteText', { text }),
  ]
}

/** the lines of `ops`, read one after another against what `walk` holds of the deck */
function opsLines(ops: unknown, slides: RenderSlide[], walk: Walk): string[] {
  const say = (key: MindStringKey) => mindText(getLang(), key)
  const found: string[] = []
  /** the general lines said so far: a look that several ops give is said once */
  const said = new Set<string>()
  for (const op of Array.isArray(ops) ? (ops as unknown[]) : []) {
    if (!op || typeof op !== 'object') {
      found.push(say('willEdit'))
      continue
    }
    const target = 'target' in op && op.target && typeof op.target === 'object' ? op.target : {}
    const at = 'slide' in target && typeof target.slide === 'number' ? target.slide : undefined
    const el = 'el' in target && typeof target.el === 'string' ? target.el : undefined
    const kind = 'op' in op ? String(op.op) : ''
    // the slide is named by the number it has before any of this runs
    const was = at === undefined ? undefined : walk.slides[at]
    const number = at === undefined ? undefined : (was ?? at) + 1
    const line = (what: string): string =>
      number === undefined ? what : `${t('aiScopeSlide', { n: number })} · ${what}`
    const node =
      typeof was === 'number' && el ? findNodeById(slides[was]?.nodes ?? [], el) : undefined
    // an element's words say which one it is; a table's rows and columns are read as they stand
    let grid: string[][] | undefined
    if (kind === 'tableStructure' && node?.type === 'table') {
      const key = `${was}/${el}`
      grid = walk.tables.get(key)
      if (!grid) walk.tables.set(key, (grid = words(node)))
    }
    const named = grid ? tableLines(grid, op) : elementLines(node, kind)
    if (at !== undefined) moveSlides(walk.slides, kind, at, op)
    if (named) {
      found.push(...named.map(line))
      continue
    }
    const label = opLabel(op)
    if (destroys(op, kind)) {
      if (label) found.push(line(label))
      found.push(line(say('willDelete')))
      continue
    }
    const what = line(label ?? say('willEdit'))
    // each thing that goes has its line, however alike they read
    if (!kind.startsWith('delete') && said.has(what)) continue
    said.add(what)
    found.push(what)
  }
  return found
}

/**
 * What an edit is about to do, for the card of "ask": a deck has no preview. A slide named only by
 * its durable id is left unnumbered. `earlier` are the edits of the card that run before it.
 */
function describeEdit(
  { name, input }: AgentToolCall,
  slides: RenderSlide[],
  earlier: readonly AgentToolCall[],
): MindChange[] {
  const say = (key: MindStringKey) => mindText(getLang(), key)
  const walk: Walk = { slides: slides.map((_, i) => i), tables: new Map() }
  for (const other of earlier) {
    if (other.name === 'apply_ops') opsLines(other.input.ops, slides, walk)
  }
  const line = (what: string): string => {
    const at = input.slideIndex
    if (typeof at !== 'number') return what
    // as for an op: the number the slide has before any of the card runs
    return `${t('aiScopeSlide', { n: (walk.slides[at] ?? at) + 1 })} · ${what}`
  }
  const lines = (): string[] => {
    switch (name) {
      case 'apply_ops':
        return opsLines(input.ops, slides, walk)
      case 'execute_slide_script': {
        // the model's own sentence, and beside it what the script itself calls: the sentence is
        // not held to the script
        const said = typeof input.explanation === 'string' ? input.explanation.trim() : ''
        const used = scriptNames(typeof input.code === 'string' ? input.code : '')
        const calls = SCRIPT_LABELS.filter(([names]) => names.some((n) => used.has(n))).map(
          ([, key]) => t(key),
        )
        return [...new Set([...(said ? [said] : []), ...calls])].map(line)
      }
      case 'generate_deck':
        return [say(input.insert_mode === 'append' ? 'willSlides' : 'willReplaceDeck')]
      case 'regenerate_slide':
        return [line(say('willRedoSlide'))]
      case 'edit_chart':
        return [line(say('willChart'))]
      case 'insert_web_image':
      case 'replace_image':
        return [line(say('willPicture'))]
      case 'save_style_template':
        return [say('willTemplate')]
      default:
        return []
    }
  }
  const found = lines()
  return (found.length > 0 ? found : [say('willEdit')]).map((where) => ({ where }))
}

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
  /** the deck as it is drawn now */
  slides(): RenderSlide[]
  /** names the deck as it is now: another value after every change of it */
  revision(): string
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
    describe: (call, earlier = []) => describeEdit(call, host().slides(), earlier),
    revision: () => host().revision(),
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
