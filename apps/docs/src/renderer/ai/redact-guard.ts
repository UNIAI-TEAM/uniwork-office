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
export interface HiddenPassage {
  label: string
  /** the withheld words, or what tells a picture from another one */
  held: string
  /** in a tracked deletion: accepting it is all that is left to lose them */
  struck: boolean
}

const isWithheldRun = (run: unknown): run is { text?: unknown; rawRPr: string; del?: unknown } => {
  const rawRPr = (run as { rawRPr?: unknown } | null)?.rawRPr
  return typeof rawRPr === 'string' && REDACT_RPR_RE.test(rawRPr)
}

/** Adds to `out`; neighbours under one label are one passage, however formatting splits them. */
function collector(out: HiddenPassage[]) {
  let open: HiddenPassage | null = null
  return {
    add(label: string, held: string, struck: boolean) {
      if (open && open.label === label && open.struck === struck) open.held += held
      else out.push((open = { label, held, struck }))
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
  if (part && !node.attrs.textboxes) out.push(...part.words.map((words) => ({ ...words, struck })))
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
    passages.add(
      String(mark.attrs.label),
      child.text ?? `${child.type.name}:${String(child.attrs.dataUrl ?? '')}`,
      struck || child.marks.some((m) => m.type.name === 'del'),
    )
  })
}

/** All that a header, a footer, a note or a list of them withholds. */
export function hiddenPassages(part: unknown): HiddenPassage[] {
  const out: HiddenPassage[] = []
  passagesInModel({ part }, false, out)
  return out
}

/**
 * The first of `before` that `after` has no more, or only as a tracked deletion.
 * A struck copy may go while the words themselves stay (an accepted move).
 */
function lostPassage<T extends HiddenPassage>(
  before: readonly T[],
  after: readonly HiddenPassage[],
): T | undefined {
  const key = ({ label, held, struck }: HiddenPassage) => JSON.stringify([label, held, struck])
  const left = new Map<string, number>()
  for (const passage of after) left.set(key(passage), (left.get(key(passage)) ?? 0) + 1)
  return before.find((passage) => {
    const count = left.get(key(passage)) ?? 0
    left.set(key(passage), count - 1)
    return count <= 0 && !(passage.struck && left.has(key({ ...passage, struck: false })))
  })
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
  // a block both documents share cannot have lost anything
  const old = new Set<PmNode>()
  before.forEach((block) => old.add(block))
  const fresh: PmNode[] = []
  const kept = new Set<PmNode>()
  after.forEach((block) => (old.has(block) ? kept.add(block) : fresh.push(block)))
  const held: Array<HiddenPassage & { block: number }> = []
  before.forEach((block, _offset, index) => {
    if (kept.has(block)) return
    const found: HiddenPassage[] = []
    passagesInNode(block, false, found)
    for (const passage of found) held.push({ ...passage, block: index })
  })
  if (held.length === 0) return null
  const now: HiddenPassage[] = []
  for (const block of fresh) passagesInNode(block, false, now)
  const lost = lostPassage(held, now)
  return lost ? refusalAt(what, lost.label, `block ${lost.block}`) : null
}

/** Check a change of something outside the body: a header, a footer or a note. */
export function redactGuardForPart(
  what: string,
  where: string,
  before: unknown,
  after: unknown,
): RedactionRefusal | null {
  const lost = lostPassage(hiddenPassages(before), hiddenPassages(after))
  return lost ? refusalAt(what, lost.label, where) : null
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
