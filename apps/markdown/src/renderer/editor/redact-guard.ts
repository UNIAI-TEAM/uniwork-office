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

/** Words, or a formula, picture or note, withheld under one label. */
interface HiddenPassage {
  label: string
  held: string
}

function passagesIn(node: PmNode, out: HiddenPassage[]): void {
  out.push(...withheldInHtml(htmlSourceOf(node) ?? ''))
  // neighbours under one label are one passage, however formatting splits them
  let open: HiddenPassage | null = null
  node.forEach((child) => {
    const mark = child.marks.find((m) => m.type.name === REDACT_MARK)
    if (!mark) {
      open = null
      passagesIn(child, out)
      return
    }
    const label = String(mark.attrs.label)
    const held = child.text ?? `${child.type.name}:${JSON.stringify(child.toJSON().attrs)}`
    if (open?.label === label) open.held += held
    else out.push((open = { label, held }))
  })
}

/** Check one change. The message the model reads, or null when it may proceed. */
export function redactGuardForChange(what: string, before: PmNode, after: PmNode): string | null {
  if (before === after) return null
  // a block both documents share cannot have lost anything
  const old = new Set<PmNode>()
  before.forEach((block) => old.add(block))
  const kept = new Set<PmNode>()
  const left = new Map<string, number>()
  const key = ({ label, held }: HiddenPassage) => JSON.stringify([label, held])
  after.forEach((block) => {
    if (old.has(block)) {
      kept.add(block)
      return
    }
    const found: HiddenPassage[] = []
    passagesIn(block, found)
    for (const passage of found) left.set(key(passage), (left.get(key(passage)) ?? 0) + 1)
  })
  for (let index = 0; index < before.childCount; index++) {
    const block = before.child(index)
    if (kept.has(block)) continue
    const found: HiddenPassage[] = []
    passagesIn(block, found)
    for (const passage of found) {
      const count = left.get(key(passage)) ?? 0
      if (count === 0) return refusalAt(what, passage.label, `block ${index}`)
      left.set(key(passage), count - 1)
    }
  }
  return null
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
