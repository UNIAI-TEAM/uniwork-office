import { REDACT_EL, REDACT_NS, REDACT_PREFIX } from '@genoffice/agent-core/redact-range'

/** the character border drawn around words withheld from the AI */
export const REDACT_BDR = { val: 'single', sz: 6, color: '6B4FC0' } as const

/** the label of a mark that has none */
export const DEFAULT_REDACT_LABEL = 'private'

const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
const ATTRS = `(?:"[^"]*"|'[^']*'|[^>"'])*`
const TOKEN_RE = new RegExp(
  `<!--[\\s\\S]*?-->|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|` +
    `<(/?)(w:r|m:r|w:rPr|w:rPrChange|w:bdr|${REDACT_EL})(?=[\\s/>])${ATTRS}>`,
  'g',
)

export function isRedactBorder(
  bdr: { val: string; sz: number; color?: string | undefined } | undefined,
): boolean {
  return (
    bdr?.val.toLowerCase() === REDACT_BDR.val &&
    bdr.sz === REDACT_BDR.sz &&
    bdr.color?.replace('#', '').toUpperCase() === REDACT_BDR.color
  )
}

/** Whether a w:bdr tag is that border; Word adds attributes of its own (w:space="0"), so the others are not asked. */
export function isRedactBorderTag(tag: string): boolean {
  const attr = (name: string) =>
    new RegExp(`\\sw:${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)
      .exec(tag)
      ?.slice(1)
      .find((value) => value !== undefined)
      ?.trim() ?? ''
  return isRedactBorder({ val: attr('val'), sz: Number(attr('sz')), color: attr('color') })
}

/**
 * Word drops an element it does not know when it saves, and keeps the border.
 * So a run with exactly this border is withheld: the element is put back here,
 * where a part is read, and every reader after it finds the mark as usual. The
 * label is lost in such a file.
 */
export function restoreRedactMarks(xml: string): string {
  if (!/6b4fc0/i.test(xml)) return xml
  const at: number[] = []
  const open: string[] = []
  let border = -1
  let marked = false
  /** in the properties of a run, not in those a tracked change replaced */
  const inRun = () => open.at(-1) === 'w:rPr' && /^[wm]:r$/.test(open.at(-2) ?? '')
  for (const token of xml.matchAll(TOKEN_RE)) {
    const [tag, close, name] = token
    if (!name) continue
    const end = token.index + tag.length
    if (!close) {
      if (name === REDACT_EL && inRun()) marked = true
      if (name === 'w:bdr' && inRun() && isRedactBorderTag(tag)) border = end
      if (!tag.endsWith('/>')) open.push(name)
      continue
    }
    open.pop()
    if (name === 'w:bdr' && inRun() && border >= 0) border = end
    if (name === 'w:rPr' && /^[wm]:r$/.test(open.at(-1) ?? '')) {
      if (border >= 0 && !marked) at.push(border)
      border = -1
      marked = false
    }
  }
  if (at.length === 0) return xml
  const mark = `<${REDACT_EL} w:label="${DEFAULT_REDACT_LABEL}"/>`
  let out = ''
  let from = 0
  for (const to of at) {
    out += xml.slice(from, to) + mark
    from = to
  }
  return declareRedactMarks(out + xml.slice(from))
}

/**
 * Declare the mark on the root of a part that holds one. An undeclared prefix is
 * a parse error, and Word does not open a file with an element it does not know
 * in any part, unless `mc:Ignorable` of that part names the prefix.
 *
 * A root may declare these already: a second attribute of one name would be the
 * same parse error, so the lists are extended instead. `PreserveElements` asks
 * to keep the element; Word does not do so (see restoreRedactMarks).
 */
export function declareRedactMarks(xml: string): string {
  if (!xml.includes(`<${REDACT_EL}`)) return xml
  const root = new RegExp(`<[\\w.-]+(?::[\\w.-]+)?(?=[\\s/>])${ATTRS}>`).exec(xml)
  if (!root) return xml
  let tag = root[0]
  const add = (attr: string) => {
    tag = tag.replace(/^<[^\s/>]+/, (name) => `${name} ${attr}`)
  }
  const extend = (attr: string, value: string) => {
    const has = new RegExp(`(\\smc:${attr}=)(["'])([^"']*)\\2`).exec(tag)
    if (!has) add(`mc:${attr}="${value}"`)
    else if (!has[3]!.trim().split(/\s+/).includes(value))
      tag = tag.replace(has[0], `${has[1]}${has[2]}${`${has[3]!.trim()} ${value}`.trim()}${has[2]}`)
  }
  if (!/\sxmlns:mc=/.test(tag)) add(`xmlns:mc="${MC_NS}"`)
  if (!new RegExp(`\\sxmlns:${REDACT_PREFIX}=`).test(tag))
    add(`xmlns:${REDACT_PREFIX}="${REDACT_NS}"`)
  extend('Ignorable', REDACT_PREFIX)
  extend('PreserveElements', REDACT_EL)
  return tag === root[0]
    ? xml
    : xml.slice(0, root.index) + tag + xml.slice(root.index + root[0].length)
}
