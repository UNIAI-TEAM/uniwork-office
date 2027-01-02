import { lostPassage, type WithheldPassage } from '@genoffice/agent-core/redact-core'
import type { Node as PmNode } from '@tiptap/pm/model'
import { REDACT_MARK, placeholderSource } from './redact'
import { htmlSourceOf, withheldInHtml } from './redact-html'

/**
 * Stop a model write from taking away words the reader withheld.
 *
 * The model reads a withheld word as `{{label}}`. When it writes the paragraph
 * back, that label would land as plain text and the word would be gone from the
 * file. Docs, Sheets, Slides and HTML keep the same guard.
 *
 * What counts is the result, not the op: a change is refused when something
 * withheld before it is not there, whole and still withheld, after it. So
 * formatting, moving and edits beside the word pass, and a new op is covered
 * without being named here. The reader's own edits never come through this.
 */

function addPassages(node: PmNode, out: WithheldPassage[]): void {
  // a span inside a comment withholds nothing the reader can see: the comment may go
  out.push(...withheldInHtml(htmlSourceOf(node) ?? '').filter((span) => !span.inComment))
  // neighbours under one label are one passage, however formatting splits them
  let open: WithheldPassage | null = null
  node.forEach((child) => {
    const mark = child.marks.find((m) => m.type.name === REDACT_MARK)
    if (!mark) {
      open = null
      addPassages(child, out)
      return
    }
    const label = String(mark.attrs.label)
    const held = child.text ?? `${child.type.name}:${JSON.stringify(child.toJSON().attrs)}`
    if (open?.label === label) open.held += held
    else out.push((open = { label, held }))
  })
}

/** a block never changes, and a batch asks for the same ones after every op */
const passages = new WeakMap<PmNode, readonly WithheldPassage[]>()

function passagesIn(block: PmNode): readonly WithheldPassage[] {
  let found = passages.get(block)
  if (!found) {
    const out: WithheldPassage[] = []
    addPassages(block, out)
    passages.set(block, (found = out))
  }
  return found
}

/** Check one change. The message the model reads, or null when it may proceed. */
export function redactGuardForChange(what: string, before: PmNode, after: PmNode): string | null {
  if (before === after) return null
  // a block both documents hold, as often, cannot have lost anything; one block
  // can stand in several places
  const spare = new Map<PmNode, number>()
  after.forEach((block) => spare.set(block, (spare.get(block) ?? 0) + 1))
  const held: Array<WithheldPassage & { block: number }> = []
  before.forEach((block, _offset, index) => {
    const count = spare.get(block) ?? 0
    if (count > 0) spare.set(block, count - 1)
    else for (const passage of passagesIn(block)) held.push({ ...passage, block: index })
  })
  if (held.length === 0) return null
  const now: WithheldPassage[] = []
  after.forEach((block) => {
    const count = spare.get(block)!
    if (count === 0) return
    spare.set(block, count - 1)
    now.push(...passagesIn(block))
  })
  const lost = lostPassage(held, now)
  return lost ? refusalAt(what, lost.label, `block ${lost.block}`) : null
}

/** The sentence Docs and Sheets use. */
function refusalAt(what: string, label: string, where: string): string {
  return (
    `${what} would take away words withheld from the model — it was never shown them, so it ` +
    `cannot have meant to replace them; change the blocks around them instead, or ask the user ` +
    `to show you those words first (${where}, private placeholder ${placeholderSource(label)}). ` +
    `Nothing was changed.`
  )
}
