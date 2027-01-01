import { Fragment, type ReactNode } from 'react'
import katex from 'katex'
// Every chat host renders through this component, so the KaTeX stylesheet
// rides along here instead of being repeated in each app's entry.
import 'katex/dist/katex.min.css'

/**
 * Minimal markdown for chat bubbles: paragraphs, ul/ol, headings, pipe
 * tables, fenced code, **bold**, *italic*, `inline code`, and LaTeX math
 * (`$…$`, `\(…\)` inline; `$$…$$`, `\[…\]` display, also across lines),
 * typeset with KaTeX — KaTeX is its only dependency and the only HTML this
 * component injects. Tolerates partial (streaming) input — anything
 * unrecognized, an unclosed formula or a formula KaTeX rejects renders as
 * plain text.
 *
 * Markdown links stay literal text unless the host passes `nav` and the href
 * carries its scheme — then they become in-app navigation links. External
 * URLs never turn into clickable links here.
 */

/**
 * A host-owned pattern in the plain text (e.g. a `[S1]` citation marker). `render` returns the node
 * for a match, or the matched text itself to leave it alone. Plain-text runs are scanned, and so is
 * the text inside a bold or italic run; code spans and links are never touched.
 */
export interface MarkdownInlineToken {
  pattern: RegExp
  render: (match: RegExpMatchArray, key: number) => ReactNode
}

export interface MarkdownNav {
  /** href prefix that renders as an in-app navigation link (e.g. 'docnav://') */
  scheme: string
  onNavigate: (href: string) => void
}

// Hrefs may carry one level of balanced parens (sheet names like `Data (2)`
// arrive as sheetnav://Data%20(2)!B2), so the href cannot simply stop at ')'.
const HREF = /(?:[^\s()]|\([^\s()]*\))+/.source
// Math spans, tried at the same position as the markdown tokens below so that
// `*` and `_` inside a formula are never emphasis. A `\$` is a literal dollar.
// `$…$` follows the pandoc rule that keeps prices like `$5 and $10` text: the
// opening `$` is not followed by whitespace, the closing `$` is not preceded
// by whitespace and not followed by a word character; the opening `$` is not
// preceded by one either (a `\$` escape is its own token), nor by another `$`:
// that is a display formula still streaming in. That keeps shell
// variables like `$HOME/bin:$PATH`, cell references like `$A$1` and `$a$b`
// text. Bodies are length-capped and stop at the next opener, and a link's text
// stops at the next `[`, so a long run of unclosed openers cannot make the scan
// quadratic. A `\\` pair is its own token so that the backslash before
// a `$` is only an escape when it is not itself escaped.
const MATH = [
  /\\\\/,
  /\\\$/,
  /\$\$.{1,2000}?\$\$/,
  /\\\[(?:\\\\|\\(?![\\[\]])|[^\\]){1,2000}?\\\]/,
  /\\\((?:\\\\|\\(?![\\()])|[^\\]){1,2000}?\\\)/,
  /(?<![\w$])\$(?![\s$])(?:\\.|[^$\\\n]){1,2000}?(?<!\s)\$(?!\w)/,
]
  .map((r) => r.source)
  .join('|')
const INLINE_RE = new RegExp(
  `(\`[^\`\\n]+\`|\\*\\*[^*\\n]+?\\*\\*|\\*[^*\\n]+?\\*|${MATH}|\\[[^[\\]\\n]+\\]\\(${HREF}\\))`,
  'g',
)
const LINK_RE = new RegExp(`^\\[([^\\]]+)\\]\\((${HREF})\\)$`)

/**
 * The reply is model output. A formula is bounded in source length, and one that
 * defines macros stays source: `maxExpand` counts expansions but not what each one
 * emits, so a long macro called a few hundred times would freeze the window.
 */
const MAX_TEX = 4000
const TEX_DEFINES =
  /\\(?:[egx]?def|(?:re)?newcommand|providecommand|(?:future)?let|global|long)(?![a-zA-Z])/

/**
 * A `$…$` pair can also be two amounts far apart (`giá $10, gói B 20$`) or
 * swallow a link or a citation: accented letters or a linking word outside
 * `\text{}`, a link or a token of the host mean prose.
 */
const TEXT_ARG = /\\(?:text[a-z]*|mbox|mathrm|operatorname\*?)\{[^{}]*\}/g
const PROSE = /[\u0300-\u036F\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u1E00-\u1EFF]|\]\([a-z]+:\/\//
const WORD = /(?<![\\a-zA-Z])(?:and|or|to|from|per|for|with|the|is|are)(?![a-zA-Z])/
function isProse(tex: string, token?: MarkdownInlineToken): boolean {
  const bare = tex.replace(TEXT_ARG, '')
  return PROSE.test(bare) || WORD.test(bare) || (token != null && bare.search(token.pattern) >= 0)
}

/**
 * KaTeX markup for a formula, or null when it is refused (caller keeps the
 * source). `trust` off leaves links, images and HTML attributes inert, and
 * `maxSize` keeps a reply from typesetting a box wider than the bubble.
 */
function typeset(tex: string, displayMode: boolean): string | null {
  if (tex.length > MAX_TEX || TEX_DEFINES.test(tex)) return null
  const id = `${displayMode ? 'd' : 'i'}${tex}`
  let html = typesetCache.get(id)
  if (html === undefined) {
    html = katexHtml(tex, displayMode)
    typesetChars += id.length + (html?.length ?? 0)
    for (const [old, markup] of typesetCache) {
      if (typesetChars <= TYPESET_CACHE_CHARS) break
      typesetCache.delete(old)
      typesetChars -= old.length + (markup?.length ?? 0)
    }
  } else typesetCache.delete(id)
  // last in the map: the entry dropped first is the one not used for longest
  typesetCache.set(id, html)
  return html
}

/**
 * A streaming reply renders again with every chunk, and the whole chat with it:
 * what is typeset once is kept, several full replies of it.
 */
const typesetCache = new Map<string, string | null>()
const TYPESET_CACHE_CHARS = 8_000_000
let typesetChars = 0

function katexHtml(tex: string, displayMode: boolean): string | null {
  try {
    return katex.renderToString(tex, {
      throwOnError: true,
      displayMode,
      strict: 'ignore',
      trust: false,
      maxSize: 20,
      maxExpand: 1000,
    })
  } catch {
    return null
  }
}

/** a math token without its n-character delimiters on each side */
const unwrap = (tok: string, n: number): string => tok.slice(n, -n)

/** what one reply may still typeset; the formulas past it show their source */
interface MathBudget {
  formulas: number
  markup: number
}
const mathBudget = (): MathBudget => ({ formulas: 300, markup: 1_000_000 })

function renderMath(
  tok: string,
  tex: string,
  displayMode: boolean,
  key: number,
  budget: MathBudget,
): ReactNode {
  if (!tex.trim() || budget.formulas <= 0 || budget.markup <= 0) return tok
  budget.formulas -= 1
  const html = typeset(tex, displayMode)
  if (html === null) return tok
  budget.markup -= html.length
  return (
    <span
      key={key}
      dir="ltr"
      className={displayMode ? 'ai-md-math ai-md-math-display' : 'ai-md-math'}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

function renderInline(
  text: string,
  budget: MathBudget,
  nav?: MarkdownNav,
  token?: MarkdownInlineToken,
): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let key = 0
  // a plain run is split on the host's pattern (always scanned globally, whatever flags it came with)
  const plainRuns = (run: string): ReactNode[] => {
    if (!run) return []
    if (!token) return [run]
    const parts: ReactNode[] = []
    const re = new RegExp(token.pattern.source, token.pattern.flags.replace('g', '') + 'g')
    let from = 0
    for (const m of run.matchAll(re)) {
      const at = m.index ?? 0
      if (at > from) parts.push(run.slice(from, at))
      parts.push(token.render(m, key++))
      from = at + m[0].length
    }
    if (from < run.length) parts.push(run.slice(from))
    return parts
  }
  const pushPlain = (run: string): void => {
    out.push(...plainRuns(run))
  }
  for (const m of text.matchAll(INLINE_RE)) {
    const i = m.index ?? 0
    if (i > last) pushPlain(text.slice(last, i))
    const tok = m[0] ?? ''
    if (tok.startsWith('`'))
      out.push(
        <code key={key++} dir="ltr">
          {tok.slice(1, -1)}
        </code>,
      )
    else if (tok === '\\\\') out.push(tok)
    else if (tok === '\\$') out.push('$')
    else if (tok.startsWith('$$') || tok.startsWith('\\['))
      out.push(renderMath(tok, unwrap(tok, 2), true, key++, budget))
    else if (tok.startsWith('\\(')) out.push(renderMath(tok, unwrap(tok, 2), false, key++, budget))
    else if (tok.startsWith('$')) {
      const tex = unwrap(tok, 1)
      // prose between two dollars keeps its own formatting and links
      if (isProse(tex, token))
        out.push('$', <Fragment key={key++}>{renderInline(tex, budget, nav, token)}</Fragment>, '$')
      else out.push(renderMath(tok, tex, false, key++, budget))
    } else if (tok.startsWith('**')) {
      const inner = tok.slice(2, -2)
      out.push(<strong key={key++}>{renderInline(inner, budget, nav, token)}</strong>)
    } else if (tok.startsWith('[')) {
      const link = LINK_RE.exec(tok)
      const href = link?.[2] ?? ''
      if (link && nav && href.startsWith(nav.scheme)) {
        out.push(
          <a
            key={key++}
            className="ai-md-nav"
            href={href}
            onClick={(e) => {
              e.preventDefault()
              nav.onNavigate(href)
            }}
          >
            {link[1]}
          </a>,
        )
      } else {
        out.push(tok) // non-nav links keep today's literal rendering
      }
    } else {
      const inner = tok.slice(1, -1)
      out.push(<em key={key++}>{renderInline(inner, budget, nav, token)}</em>)
    }
    last = i + tok.length
  }
  if (last < text.length) pushPlain(text.slice(last))
  return out
}

type CellAlign = 'left' | 'center' | 'right' | undefined

type MdBlock =
  | { kind: 'p'; lines: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'h'; text: string }
  | { kind: 'table'; align: CellAlign[]; head: string[]; rows: string[][] }
  | { kind: 'code'; lines: string[] }
  | { kind: 'math'; tex: string; source: string[] }

const FENCE_RE = /^\s*(`{3,}|~{3,})/
/** a line that opens a display formula and leaves it open: `$$` or `\[` */
const MATH_OPEN_RE = /^\s*(\$\$|\\\[)(.*)$/

/**
 * A display formula that opens on `lines[start]` and closes at the end of a
 * later line. Null when the opener is already closed on its own line (the
 * inline pass takes that one) or no closer turns up before a blank line or
 * within the length cap — a formula still streaming in stays plain text.
 */
function matchMathBlock(lines: string[], start: number): { end: number; block: MdBlock } | null {
  const open = MATH_OPEN_RE.exec((lines[start] ?? '').trimEnd())
  if (!open) return null
  const closer = open[1] === '$$' ? '$$' : '\\]'
  if ((open[2] ?? '').includes(closer)) return null
  const source = [lines[start] ?? '']
  const body = [open[2] ?? '']
  let length = 0
  for (let j = start + 1; j < lines.length && length <= MAX_TEX; j++) {
    const ln = (lines[j] ?? '').trimEnd()
    if (!ln.trim()) return null
    length += ln.length
    source.push(ln)
    if (ln.endsWith(closer)) {
      body.push(ln.slice(0, -closer.length))
      return { end: j, block: { kind: 'math', tex: body.join('\n'), source } }
    }
    // another opener: this one never closed, and looking further for each would be quadratic
    if (MATH_OPEN_RE.test(ln)) return null
    body.push(ln)
  }
  return null
}

const DELIM_CELL_RE = /^\s*:?-+:?\s*$/

/** Splits a table row on pipes that are neither escaped nor inside inline code. */
function splitCells(line: string): string[] {
  const cells: string[] = []
  let cur = ''
  let inCode = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '\\' && line[i + 1] === '|') {
      cur += '|'
      i++
    } else if (ch === '`') {
      inCode = !inCode
      cur += ch
    } else if (ch === '|' && !inCode) {
      cells.push(cur)
      cur = ''
    } else cur += ch
  }
  cells.push(cur)
  if (cells.length && !cells[0]?.trim()) cells.shift()
  if (cells.length && !cells[cells.length - 1]?.trim()) cells.pop()
  return cells.map((c) => c.trim())
}

function parseDelimiterRow(line: string): CellAlign[] | null {
  if (!line.includes('-')) return null
  const cells = splitCells(line)
  if (!cells.length || !cells.every((c) => DELIM_CELL_RE.test(c))) return null
  return cells.map((c) => {
    const l = c.startsWith(':')
    const r = c.endsWith(':')
    if (l && r) return 'center'
    if (r) return 'right'
    if (l) return 'left'
    return undefined
  })
}

function parseBlocks(text: string): MdBlock[] {
  const blocks: MdBlock[] = []
  let cur: MdBlock | null = null
  const flush = (): void => {
    if (cur) {
      blocks.push(cur)
      cur = null
    }
  }
  const lines = text.split('\n')
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx] ?? ''
    const line = raw.trimEnd()
    if (cur?.kind === 'code') {
      if (FENCE_RE.test(line)) flush()
      else cur.lines.push(raw)
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    if (FENCE_RE.test(line)) {
      flush()
      cur = { kind: 'code', lines: [] }
      continue
    }
    if (cur?.kind === 'table') {
      if (line.includes('|')) {
        const width = cur.head.length
        const cells = splitCells(line).slice(0, width)
        while (cells.length < width) cells.push('')
        cur.rows.push(cells)
        continue
      }
      flush()
    }
    if (line.includes('|')) {
      const align = parseDelimiterRow(lines[idx + 1] ?? '')
      if (align) {
        const head = splitCells(line)
        if (head.length === align.length) {
          flush()
          cur = { kind: 'table', align, head, rows: [] }
          idx++
          continue
        }
      }
    }
    const math = matchMathBlock(lines, idx)
    if (math) {
      flush()
      blocks.push(math.block)
      idx = math.end
      continue
    }
    const h = /^#{1,6}\s+(.*)$/.exec(line)
    if (h) {
      flush()
      blocks.push({ kind: 'h', text: h[1] ?? '' })
      continue
    }
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line)
    if (ul) {
      if (cur?.kind !== 'ul') {
        flush()
        cur = { kind: 'ul', items: [] }
      }
      cur.items.push(ul[1] ?? '')
      continue
    }
    const ol = /^\s*\d+[.、)]\s+(.*)$/.exec(line)
    if (ol) {
      if (cur?.kind !== 'ol') {
        flush()
        cur = { kind: 'ol', items: [] }
      }
      cur.items.push(ol[1] ?? '')
      continue
    }
    if (cur?.kind !== 'p') {
      flush()
      cur = { kind: 'p', lines: [] }
    }
    cur.lines.push(line)
  }
  flush()
  return blocks
}

const RTL_LETTER =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}]/u

/**
 * Column order of a table: the first letter of its header, else of its body.
 * Worked out here because the cells carry their own `dir`, and `dir="auto"`
 * on the table would skip them all.
 */
function tableDir(b: { head: string[]; rows: string[][] }): 'rtl' | 'ltr' {
  for (const ch of [...b.head, ...b.rows.flat()].join(' ').replace(/`[^`]*`/g, ''))
    if (/\p{L}/u.test(ch)) return RTL_LETTER.test(ch) ? 'rtl' : 'ltr'
  return 'ltr'
}

/**
 * `lead` opens the first paragraph (the result chip is the first word of the answer, in the same
 * node as the text); when the first block is not a plain paragraph it gets a paragraph of its own.
 */
export function Markdown({
  text,
  nav,
  lead,
  inlineToken,
}: {
  text: string
  nav?: MarkdownNav
  lead?: ReactNode
  inlineToken?: MarkdownInlineToken
}): React.JSX.Element {
  const blocks = parseBlocks(text)
  const budget = mathBudget()
  const leadsFirstBlock = lead != null && blocks[0]?.kind === 'p'
  return (
    <div className="ai-md">
      {lead != null && !leadsFirstBlock && <p dir="auto">{lead}</p>}
      {blocks.map((b, i) => {
        if (b.kind === 'h') {
          return (
            <p key={i} dir="auto" className="ai-md-h">
              {renderInline(b.text, budget, nav, inlineToken)}
            </p>
          )
        }
        if (b.kind === 'math') {
          const node = renderMath(b.source.join('\n'), b.tex, true, 0, budget)
          return typeof node === 'string' ? (
            <p key={i} dir="auto">
              {b.source.map((ln, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  {ln}
                </Fragment>
              ))}
            </p>
          ) : (
            <div key={i} className="ai-md-math-block">
              {node}
            </div>
          )
        }
        if (b.kind === 'ul' || b.kind === 'ol') {
          const items = b.items.map((it, j) => (
            <li key={j}>{renderInline(it, budget, nav, inlineToken)}</li>
          ))
          // the items carry no dir of their own: one list keeps its markers on one side
          return b.kind === 'ul' ? (
            <ul key={i} dir="auto">
              {items}
            </ul>
          ) : (
            <ol key={i} dir="auto">
              {items}
            </ol>
          )
        }
        if (b.kind === 'code') {
          return (
            <pre key={i} dir="ltr" className="ai-md-pre">
              <code>{b.lines.join('\n')}</code>
            </pre>
          )
        }
        if (b.kind === 'table') {
          const cellStyle = (j: number): React.CSSProperties | undefined =>
            b.align[j] ? { textAlign: b.align[j] } : undefined
          return (
            <div key={i} className="ai-md-table-wrap">
              <table className="ai-md-table" dir={tableDir(b)}>
                <thead>
                  <tr>
                    {b.head.map((c, j) => (
                      <th key={j} dir="auto" style={cellStyle(j)}>
                        {renderInline(c, budget, nav, inlineToken)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((row, r) => (
                    <tr key={r}>
                      {row.map((c, j) => (
                        <td key={j} dir="auto" style={cellStyle(j)}>
                          {renderInline(c, budget, nav, inlineToken)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
        return (
          <p key={i} dir="auto">
            {i === 0 && leadsFirstBlock && <>{lead} </>}
            {b.lines.map((ln, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {renderInline(ln, budget, nav, inlineToken)}
              </Fragment>
            ))}
          </p>
        )
      })}
    </div>
  )
}
