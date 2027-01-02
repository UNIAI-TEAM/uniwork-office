/**
 * A change made to a header or footer outside its editor (a built-in design, a picture's
 * link) is kept with the strip, in app state. This puts it into the undo history as its
 * own step, so Undo takes it back like a change to the document's text.
 */
import type { Editor } from '@tiptap/core'
import type { HeaderFooter } from '@genoffice/docx-engine'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { Step, StepResult } from '@tiptap/pm/transform'
import type { HfSectionState } from '../hf-sections'
import { TRACK_IGNORE } from './revisions'

/** the pending content of one strip (HfSectionState.edits) before and after a change */
export interface HfEditSwap {
  key: string
  from: HeaderFooter | undefined
  to: HeaderFooter | undefined
  /** the parts the file held when the change was made (HfSectionState.parsed): what `from` and `to` were read from */
  era?: object | null
}

export class HfEditStep extends Step {
  constructor(readonly swaps: readonly HfEditSwap[]) {
    super()
  }

  // a new document object over the same content: the change counts as an edit
  apply(doc: PMNode): StepResult {
    return StepResult.ok(doc.type.create(doc.attrs, doc.content, doc.marks))
  }

  invert(): Step {
    return new HfEditStep(this.swaps.map((swap) => ({ ...swap, from: swap.to, to: swap.from })))
  }

  map(): Step {
    return this
  }

  toJSON(): { stepType: string } {
    return { stepType: 'hfEdit' }
  }
}

const RECORDING = 'hfEditRecording'

/** the strips whose pending content differs between two maps */
export function hfEditSwaps(
  before: Readonly<Record<string, HeaderFooter>>,
  after: Readonly<Record<string, HeaderFooter>>,
  made: Pick<HfEditSwap, 'era'> = {},
): HfEditSwap[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => before[key] !== after[key])
    .map((key) => ({ key, from: before[key], to: after[key], ...made }))
}

/** `joinPrevious`: the change belongs to the action that made the last history entry */
export function recordHfEdit(editor: Editor, swaps: HfEditSwap[], joinPrevious: boolean): void {
  if (swaps.length === 0) return
  const tr = editor.state.tr
    .step(new HfEditStep(swaps))
    .setMeta(RECORDING, true)
    .setMeta(TRACK_IGNORE, true)
  if (joinPrevious) tr.setMeta('appendedTransaction', editor.state.tr)
  editor.view.dispatch(tr)
}

/** what an undo or redo transaction asks the strips to take, in order */
export function replayedHfEdits(tr: Transaction): HfEditSwap[] {
  if (tr.getMeta(RECORDING)) return []
  return tr.steps.flatMap((step) => (step instanceof HfEditStep ? step.swaps : []))
}

/**
 * The pending map with the swaps put in. A strip that changed since the step was made
 * (typed into, a picture moved, written by a save) keeps what it has.
 */
export function replayHfEditSwaps(
  state: HfSectionState,
  swaps: readonly HfEditSwap[],
): Record<string, HeaderFooter> {
  const edits = { ...state.edits }
  for (const { key, from, to, era } of swaps) {
    if ((era !== undefined && era !== (state.parsed ?? null)) || edits[key] !== from) continue
    if (to === undefined) delete edits[key]
    else edits[key] = to
  }
  return edits
}
