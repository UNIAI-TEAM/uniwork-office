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

/** the element an op names, where the slide is said by its number */
function elementOf(slides: RenderSlide[], slide: unknown, el: unknown): RenderNode | undefined {
  if (typeof slide !== 'number' || typeof el !== 'string') return undefined
  return findNodeById(slides[slide]?.nodes ?? [], el)
}

/** one line per row or column a `tableStructure` adds or takes out, named by its first cell */
function tableLines(table: TableRenderNode, op: object): string[] | null {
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
  // a delete takes `count` of them from `index` on; an addition stands beside the one at `index`
  const lines: string[] = []
  for (let i = index; i < index + (deleting ? count : 1); i++) {
    const [first] = table.cells
      .filter((cell) => (column ? cell.col : cell.row) === i)
      .sort((a, b) => (column ? a.row - b.row : a.col - b.col))
    const words = first?.text?.lines.flatMap((line) => line.runs.map((run) => run.text)).join('')
    // a row or column that cannot be named leaves the op to its general words
    if (!words?.trim()) return null
    lines.push(mindText(getLang(), key, { text: mindExcerpt(words) }))
  }
  return lines.length > 0 ? lines : null
}

/** what an op does to the element it names, in that element's own words; null where it has none */
function elementLines(node: RenderNode | undefined, op: object, kind: string): string[] | null {
  if (!node) return null
  if (kind === 'tableStructure') return node.type === 'table' ? tableLines(node, op) : null
  if (kind !== 'setText' && kind !== 'deleteElement') return null
  const text = mindExcerpt(textForModel(node, true))
  if (!text) return null
  if (kind === 'setText') return [mindText(getLang(), 'willReplaceText', { text })]
  return [
    mindText(getLang(), node.type === 'table' ? 'willDeleteTable' : 'willDeleteText', { text }),
  ]
}

/**
 * What an edit is about to do, for the card of "ask": a deck has no preview. One line per kind of
 * thing and slide; a slide named only by its durable id is left unnumbered.
 */
function describeEdit({ name, input }: AgentToolCall, slides: RenderSlide[]): MindChange[] {
  const say = (key: MindStringKey) => mindText(getLang(), key)
  const line = (what: string, slide: unknown = input.slideIndex): string =>
    typeof slide === 'number' ? `${t('aiScopeSlide', { n: slide + 1 })} · ${what}` : what
  const lines = (): string[] => {
    switch (name) {
      case 'apply_ops': {
        const ops = Array.isArray(input.ops) ? input.ops : []
        return ops.flatMap((op: unknown) => {
          if (!op || typeof op !== 'object') return [say('willEdit')]
          const target = 'target' in op ? op.target : undefined
          const slide =
            target && typeof target === 'object' && 'slide' in target ? target.slide : undefined
          const kind = 'op' in op ? String(op.op) : ''
          const el = target && typeof target === 'object' && 'el' in target ? target.el : undefined
          // an element's words say which one it is, where the op is about them
          const named = elementLines(elementOf(slides, slide, el), op, kind)
          if (named) return named.map((what) => line(what, slide))
          const label = opLabel(op)
          if (!destroys(op, kind)) return [line(label ?? say('willEdit'), slide)]
          return [...(label ? [line(label, slide)] : []), line(say('willDelete'), slide)]
        })
      }
      case 'execute_slide_script': {
        // the model's own sentence, and beside it what the script itself calls: the sentence is
        // not held to the script
        const said = typeof input.explanation === 'string' ? input.explanation.trim() : ''
        const used = scriptNames(typeof input.code === 'string' ? input.code : '')
        const calls = SCRIPT_LABELS.filter(([names]) => names.some((n) => used.has(n))).map(
          ([, key]) => t(key),
        )
        return [...(said ? [said] : []), ...calls].map((what) => line(what))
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
  const found = [...new Set(lines())]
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
    describe: (call) => describeEdit(call, host().slides()),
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
