import type { JSONContent } from '@tiptap/core'
import { REDACT_MARK } from './redact'
import { keepOpenSpans } from './redact-html'

/** What the markdown manager does not do by itself to keep withheld words withheld in the file. */

/** The span a withheld passage is saved as, around what is already markdown. */
export function redactionSpan(label: string, markdown: string): string {
  const attr = label
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  return `<span class="redact-span" data-redaction="" data-label="${attr}">${markdown}</span>`
}

interface Manager {
  createLexer(): { lex(source: string): Parameters<typeof keepOpenSpans>[0] }
  renderNodesWithMarkBoundaries(nodes: JSONContent[], ...rest: unknown[]): string
  renderNodeToMarkdown(node: JSONContent, ...rest: unknown[]): string
}

/** a withheld formula, picture, note embed or footnote mark, and its label */
const withheldAtoms = new WeakMap<JSONContent, string>()

export function patchRedactionFile(target: unknown): void {
  const manager = target as Manager

  const createLexer = manager.createLexer.bind(manager)
  manager.createLexer = () => {
    const lexer = createLexer()
    const lex = lexer.lex.bind(lexer)
    lexer.lex = (source) => keepOpenSpans(lex(source))
    return lexer
  }

  // a mark is written around text alone, and closed before any other node
  const renderNodes = manager.renderNodesWithMarkBoundaries.bind(manager)
  manager.renderNodesWithMarkBoundaries = (nodes, ...rest) =>
    renderNodes(nodes.map(withoutMark), ...rest)
  const renderNode = manager.renderNodeToMarkdown.bind(manager)
  manager.renderNodeToMarkdown = (node, ...rest) => {
    const markdown = renderNode(node, ...rest)
    const label = withheldAtoms.get(node)
    return label === undefined
      ? markdown
      : redactionSpan(label, markdown.replace(/<(?=\/?span\b)/gi, '&lt;'))
  }
}

function withoutMark(node: JSONContent): JSONContent {
  if (node.type === 'text' || node.type === 'hardBreak') return node
  const mark = node.marks?.find((m) => m.type === REDACT_MARK)
  if (!mark) return node
  const plain = { ...node, marks: node.marks!.filter((m) => m !== mark) }
  withheldAtoms.set(plain, String(mark.attrs?.label ?? 'private'))
  return plain
}
