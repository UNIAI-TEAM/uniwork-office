/** What a deck withholds from the model, and the refusal of an op that would lose any of it. */
import { lostPassage, type WithheldPassage } from '@genoffice/agent-core/redact-core'
import {
  REDACT_EXT_URI,
  type OpenedPptx,
  type SlideElement,
  type TextBody,
} from '@genoffice/pptx-engine'

function inText(text: TextBody | undefined): WithheldPassage[] {
  return (text?.paragraphs ?? []).flatMap(({ runs }) => {
    const found: WithheldPassage[] = []
    runs.forEach((run, i) => {
      if (!run.redact) return
      if (runs[i - 1]?.redact === run.redact) found.at(-1)!.held += run.text
      else found.push({ label: run.redact, held: run.text })
    })
    return found
  })
}

function inElement(el: SlideElement): WithheldPassage[] {
  if (el.type === 'group') return el.children.flatMap(inElement)
  if (el.type === 'table') return el.rows.flat().flatMap((cell) => inText(cell.text))
  if (el.type === 'picture' && el.redact)
    return [{ label: el.redact, held: JSON.stringify([el.mediaRef, el.media?.target ?? null]) }]
  return 'text' in el ? inText(el.text) : []
}

/** Speaker notes are edited as XML, never parsed into the model. */
function inNotes(opened: OpenedPptx): WithheldPassage[] {
  return [...opened.archive.entries.keys()]
    .filter((path) => path.startsWith('ppt/notesSlides/') && path.endsWith('.xml'))
    .flatMap((path) => {
      const xml = opened.archive.readText(path) ?? ''
      if (!xml.includes(REDACT_EXT_URI)) return []
      return (xml.match(/<a:r\b(?:(?!<\/a:r>)[\s\S])*<\/a:r>/g) ?? [])
        .filter((run) => run.includes(REDACT_EXT_URI))
        .map((run) => ({
          label: /<go:redact\b[^>]*\blabel="([^"]*)"/.exec(run)?.[1] ?? '',
          held: /<a:t\b[^>]*>([^<]*)<\/a:t>/.exec(run)?.[1] ?? '',
        }))
    })
}

export function withheldIn(opened: OpenedPptx): WithheldPassage[] {
  return [
    ...opened.deck.slides.flatMap((slide) => slide.elements.flatMap(inElement)),
    ...inNotes(opened),
  ]
}

/** Why an edit that turned `before` into `after` is refused, or null. */
export function withheldRefusal(
  before: readonly WithheldPassage[],
  after: readonly WithheldPassage[],
): string | null {
  const lost = lostPassage(before, after)
  return (
    (lost &&
      `this would take away something withheld from the model ({{${lost.label}}}), or the mark on it. ` +
        'It stays as it is: edit around it, or leave this change to the user.') ||
    null
  )
}
