import { lostPassage, type WithheldPassage } from '@genoffice/agent-core/redact-core'
import type { WithheldPart } from '@genoffice/docx-engine'
import { Extension, type Editor } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'

import { REDACT_RPR_RE, redactLabelIn } from '../editor/redact-rpr'
import { REDACT_MARK, placeholderSource } from './redact'
import { withheldInAtom } from './redact-view'

/**
 * Stop a model write from taking away words the reader withheld.
 *
 * The model reads a withheld word as `{{label}}`. When it writes the paragraph
 * back, that label would land as plain text and the word would be gone from the
 * file. Sheets, Slides and HTML keep the same guard in their `redact-guard.ts`.
 *
 * What counts is the result, not the tool: a change is refused when something
 * withheld before it is not there, whole and still withheld, after it. So
 * formatting, moving and edits beside the word pass, and a new tool is covered
 * without being named here. The reader's own edits never come through this.
 */

/** Words (or a picture) withheld under one label, as one paragraph holds them. */
export interface HiddenPassage extends WithheldPassage {
  struck: boolean
}

interface TrackedRun {
  text?: unknown
  rawRPr: string
  ins?: { move?: string }
  del?: { move?: string }
}

const isWithheldRun = (run: unknown): run is TrackedRun => {
  const rawRPr = (run as { rawRPr?: unknown } | null)?.rawRPr
  return typeof rawRPr === 'string' && REDACT_RPR_RE.test(rawRPr)
}

/** Adds to `out`; neighbours under one label are one passage, however formatting splits them. */
function collector(out: HiddenPassage[]) {
  let open: HiddenPassage | null = null
  return {
    add(label: string, held: string, struck: boolean, move?: string | null) {
      const same =
        open?.label === label && open.struck === struck && open.move === (move || undefined)
      if (same) open!.held += held
      else out.push((open = { label, held, struck, ...(move ? { move } : {}) }))
    },
    close() {
      open = null
    },
  }
}

/** Text boxes, nested tables, headers and notes hold runs, not marks. */
function passagesInModel(value: unknown, struck: boolean, out: HiddenPassage[]): void {
  // the bytes of a picture hold no runs
  if (!value || typeof value !== 'object' || ArrayBuffer.isView(value)) return
  const passages = collector(out)
  for (const item of Object.values(value)) {
    if (isWithheldRun(item)) {
      passages.add(
        redactLabelIn(item.rawRPr),
        typeof item.text === 'string' ? item.text : '',
        struck || !!item.del,
        (item.del ?? item.ins)?.move,
      )
    } else {
      passages.close()
      passagesInModel(item, struck, out)
    }
  }
}

function passagesInNode(node: PmNode, inStruck: boolean, out: HiddenPassage[]): void {
  const revision = node.attrs.blockRevision as { kind?: string } | null | undefined
  const struck = inStruck || revision?.kind === 'del'
  const part = (node.attrs.withheld as WithheldPart | null | undefined) ?? withheldInAtom(node)
  // a box is read from its runs below, as they are now
  if (part && !node.attrs.textboxes)
    out.push(...part.words.map((words) => ({ ...words, struck: struck || !!words.struck })))
  if (isWithheldRun(node.attrs))
    out.push({ label: redactLabelIn(node.attrs.rawRPr), held: '', struck })
  passagesInModel(node.attrs, struck, out)
  const passages = collector(out)
  node.forEach((child) => {
    const mark = child.marks.find((m) => m.type.name === REDACT_MARK)
    if (!mark) {
      passages.close()
      if (!child.isText) passagesInNode(child, struck, out)
      return
    }
    const del = child.marks.find((m) => m.type.name === 'del')
    const tracked = del ?? child.marks.find((m) => m.type.name === 'ins')
    passages.add(
      String(mark.attrs.label),
      child.text ?? `${child.type.name}:${String(child.attrs.dataUrl ?? '')}`,
      struck || !!del,
      tracked?.attrs.move as string | null | undefined,
    )
  })
}

/** a block never changes, and a batch asks for the same ones after every op */
const passagesOfBlock = new WeakMap<PmNode, readonly HiddenPassage[]>()

function passagesInBlock(block: PmNode): readonly HiddenPassage[] {
  let found = passagesOfBlock.get(block)
  if (!found) {
    const out: HiddenPassage[] = []
    passagesInNode(block, false, out)
    passagesOfBlock.set(block, (found = out))
  }
  return found
}

/** All that a header, a footer, a note or a list of them withholds. */
export function hiddenPassages(part: unknown): HiddenPassage[] {
  const out: HiddenPassage[] = []
  passagesInModel({ part }, false, out)
  return out
}

export interface RedactionRefusal {
  /** the whole message the model sees, naming the place and the label */
  readonly reason: string
  readonly label: string
  /** the block, or the part outside the body, that holds the words */
  readonly where: string
}

/** The sentence Sheets uses for a cell, for words. `what` is the tool or the op. */
export function refusalAt(what: string, label: string, where: string): RedactionRefusal {
  return {
    label,
    where,
    reason:
      `${what} would take away words withheld from the model — it was never shown them, so it ` +
      `cannot have meant to replace them; change the blocks around them instead, or ask the user ` +
      `to show you those words first (${where}, private placeholder ${placeholderSource(label)}). ` +
      `Nothing was changed.`,
  }
}

/** The label of the first withheld words in a range that would go as a whole. */
export function withheldLabelIn(doc: PmNode, from: number, to: number): string | null {
  const found: HiddenPassage[] = []
  doc.nodesBetween(from, to, (node, pos) => {
    if (found.length > 0) return false
    const mark = node.marks.find((m) => m.type.name === REDACT_MARK)
    if (mark) found.push({ label: String(mark.attrs.label), held: '', struck: false })
    else if (!node.isText && pos >= from && pos + node.nodeSize <= to)
      passagesInNode(node, false, found)
    return true
  })
  return found[0]?.label ?? null
}

/** Check one change of the body. Null when it may proceed. */
export function redactGuardForChange(
  what: string,
  before: PmNode,
  after: PmNode,
): RedactionRefusal | null {
  if (before === after) return null
  // a block both documents hold, as often, cannot have lost anything; one block
  // can stand in several places
  const spare = new Map<PmNode, number>()
  after.forEach((block) => spare.set(block, (spare.get(block) ?? 0) + 1))
  const held: Array<HiddenPassage & { block: number }> = []
  before.forEach((block, _offset, index) => {
    const count = spare.get(block) ?? 0
    if (count > 0) spare.set(block, count - 1)
    else for (const passage of passagesInBlock(block)) held.push({ ...passage, block: index })
  })
  if (held.length === 0) return null
  const now: HiddenPassage[] = []
  after.forEach((block) => {
    const count = spare.get(block)!
    if (count === 0) return
    spare.set(block, count - 1)
    now.push(...passagesInBlock(block))
  })
  const lost = lostPassage(held, now)
  return lost ? refusalAt(what, lost.label, `block ${lost.block}`) : null
}

/** One part outside the body and what a change makes of it. */
export interface PartChange {
  /** "footnote 2", "header" */
  where: string
  before: unknown
  after: unknown
}

/** What a change makes of each note of a list. */
export function noteChanges(
  kind: string,
  before: readonly { id: string }[],
  after: readonly { id: string }[],
): PartChange[] {
  const now = new Map(after.map((note) => [note.id, note]))
  return before.map((note) => ({
    where: `${kind} ${note.id}`,
    before: note,
    after: now.get(note.id) ?? null,
  }))
}

/** Check a change of one or more headers, footers or notes, each by itself. */
export function redactGuardForParts(
  what: string,
  parts: readonly PartChange[],
): RedactionRefusal | null {
  for (const { where, before, after } of parts) {
    const held = hiddenPassages(before)
    const lost = held.length > 0 && lostPassage(held, hiddenPassages(after))
    if (lost) return refusalAt(what, lost.label, where)
  }
  return null
}

export function redactGuardForPart(
  what: string,
  where: string,
  before: unknown,
  after: unknown,
): RedactionRefusal | null {
  return redactGuardForParts(what, [{ where, before, after }])
}

export interface RedactGuardStorage {
  /** the tool that is writing now; null while the reader has the document */
  writing: string | null
  /** why its last write was turned away */
  refusal: RedactionRefusal | null
}

declare module '@tiptap/core' {
  interface Storage {
    redactGuard: RedactGuardStorage
  }
}

/** Turns away a transaction of the model before it changes the document. */
export const RedactGuardExtension = Extension.create<object, RedactGuardStorage>({
  name: 'redactGuard',
  addStorage() {
    return { writing: null, refusal: null }
  },
  addProseMirrorPlugins() {
    const storage = this.storage
    return [
      new Plugin({
        key: new PluginKey('redactGuard'),
        filterTransaction: (tr) => {
          if (storage.writing === null || !tr.docChanged) return true
          const refusal = redactGuardForChange(storage.writing, tr.before, tr.doc)
          if (!refusal) return true
          storage.refusal ??= refusal
          return false
        },
      }),
    ]
  },
})

/** Runs one write of the model with the guard on; `refusal` says why it was turned away. */
export function writeKeepingHidden<T>(
  editor: Editor,
  what: string,
  write: () => T,
): { result: T; refusal: RedactionRefusal | null } {
  const storage = editor.storage.redactGuard
  if (!storage) return { result: write(), refusal: null }
  storage.writing = what
  storage.refusal = null
  try {
    const result = write()
    return { result, refusal: storage.refusal }
  } finally {
    storage.writing = null
    storage.refusal = null
  }
}
