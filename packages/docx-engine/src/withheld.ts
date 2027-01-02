import { REDACT_EL } from '@genoffice/agent-core/redact-range'
import { decodeEntities, previewText } from './parse-xml-text'
import { DEFAULT_REDACT_LABEL } from './redact-marks'
import { readXmlAttribute } from './xml-attributes'

/** Words withheld from the AI under one label. */
export interface WithheldWords {
  label: string
  held: string
  /** in a tracked deletion, or at the place they were moved away from */
  struck?: boolean
  /** w:name of the move they are the source (struck) or the destination of */
  move?: string
}

/** What a part of the file that is shown but not edited withholds. */
export interface WithheldPart {
  /** its text as the AI may read it: `{{label}}` for the words */
  shown: string
  words: WithheldWords[]
}

const TAG_RE = new RegExp(
  `<(/?)(w:r|m:r|w:pPr|w:del|w:move(?:From|To)(?:Range(?:Start|End))?|${REDACT_EL})(?=[\\s/>])([^>]*)>`,
  'g',
)
const MARK_RE = new RegExp(`<${REDACT_EL}(?=[\\s/>])[^>]*>`)
const LABEL_RE = /\bw:label="([^"]*)"/
const TEXT_RE = /<(?:w:t|w:delText|m:t)(?:\s[^>]*)?>([^<]*)</g

/** The label some run properties carry; null when they withhold nothing. */
export function withheldLabelOf(rPr: string | undefined): string | null {
  const mark = rPr === undefined ? null : MARK_RE.exec(rPr)
  return mark && decodeEntities(LABEL_RE.exec(mark[0])?.[1] ?? DEFAULT_REDACT_LABEL)
}

/** The outermost runs of an XML fragment that carry the label. */
export function withheldRuns(xml: string): Array<WithheldWords & { from: number; to: number }> {
  const out: Array<WithheldWords & { from: number; to: number }> = []
  const open: Array<{ name: string; from: number; label?: string; move?: string }> = []
  const ranges: Array<{ name: string; id: string; move: string }> = []
  const isStruck = (name: string) => name === 'w:del' || name === 'w:moveFrom'
  for (const tag of xml.matchAll(TAG_RE)) {
    const [whole, close, name, rest] = tag
    if (name!.startsWith('w:move') && name!.includes('Range')) {
      if (close) continue
      const id = readXmlAttribute(whole, 'w:id') ?? ''
      const side = name!.replace(/Range.*/, '')
      const at = ranges.findIndex((range) => range.name === side && range.id === id)
      if (name!.endsWith('Start'))
        ranges.push({ name: side, id, move: readXmlAttribute(whole, 'w:name') ?? `move${id}` })
      else if (at >= 0) ranges.splice(at, 1)
    } else if (name === REDACT_EL) {
      // the mark of a paragraph (w:pPr) has no text of its own
      const run = open.at(-1)
      if (run && /:r$/.test(run.name)) run.label ??= withheldLabelOf(whole)!
    } else if (!close) {
      if (rest!.endsWith('/')) continue
      const range = ranges.filter((entry) => entry.name === name).at(-1)
      open.push({ name: name!, from: tag.index, ...(range ? { move: range.move } : {}) })
    } else {
      const run = open.pop()
      if (run?.label === undefined || open.some((outer) => outer.label !== undefined)) continue
      const to = tag.index + whole.length
      const texts = [...xml.slice(run.from, to).matchAll(TEXT_RE)].map((text) => text[1])
      const struck = open.some((outer) => isStruck(outer.name))
      const side = struck ? 'w:moveFrom' : 'w:moveTo'
      const move = open.find((outer) => outer.name === side)?.move
      out.push({
        from: run.from,
        to,
        label: run.label,
        held: decodeEntities(texts.join('')),
        ...(struck ? { struck } : {}),
        ...(move !== undefined ? { move } : {}),
      })
    }
  }
  return out
}

/** Null when the fragment withholds nothing. Neighbours under one label are one passage. */
export function withheldInXml(xml: string | null | undefined): WithheldPart | null {
  if (!xml?.includes(`<${REDACT_EL}`)) return null
  const runs = withheldRuns(xml)
  if (runs.length === 0) return null
  const words: WithheldWords[] = []
  let shown = ''
  let at = 0
  for (const { from, to, ...run } of runs) {
    const last = words.at(-1)
    const { label, struck, move } = run
    if (last && from === at && last.label === label && last.struck === struck && last.move === move)
      last.held += run.held
    else {
      const marker = `{{${label}}}`.replace(/&/g, '&amp;').replace(/</g, '&lt;')
      words.push(run)
      shown += `${xml.slice(at, from)}<w:t>${marker}</w:t>`
    }
    at = to
  }
  return { shown: previewText(shown + xml.slice(at)), words }
}

/** Plain text (a comment) with every place its withheld words stand in as the label. */
export function withholdWords(text: string, words: readonly WithheldWords[] | undefined): string {
  if (!words?.length) return text
  return [...words]
    .filter(({ held }) => held !== '')
    .sort((a, b) => b.held.length - a.held.length)
    .reduce((out, { label, held }) => out.split(held).join(`{{${label}}}`), text)
}
