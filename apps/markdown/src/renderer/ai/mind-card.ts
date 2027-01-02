/**
 * What the card of "ask" says of a Markdown edit, in plain words: the file's own words say where,
 * never a number or a sign. And what the edit points at, so that it is made only on that.
 */
import type { AgentToolCall, MindChange } from '@genoffice/agent-core'
import { mindExcerpt, mindText, type MindStringKey } from '@genoffice/ui'
import type { Node } from '@tiptap/pm/model'
import type { EditorState } from '@tiptap/pm/state'

import { blockIndexRange } from '../editor/ops'
import { getLang, t, type StringKey } from '../i18n/locale'

const fields = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

const opsOf = (input: Record<string, unknown>): Record<string, unknown>[] =>
  Array.isArray(input.ops) ? input.ops.map(fields) : []

interface Span {
  start: number
  end: number
}

/** the top-level blocks `target` names as the document stands; null when it names none */
function spanOf({ doc, selection }: EditorState, target: unknown): Span | null {
  if (target === 'selection') {
    const { startIndex, endIndex } = blockIndexRange(doc, selection.from, selection.to)
    return { start: startIndex, end: endIndex }
  }
  const { start, end } = fields(target)
  if (typeof start !== 'number' || start < 0 || start >= doc.childCount) return null
  const last = typeof end === 'number' ? end : start
  return { start, end: Math.max(start, Math.min(last, doc.childCount - 1)) }
}

/** the cell an `editTable` acts at, counted from 0 */
function cellOf(state: EditorState, op: Record<string, unknown>): { row: number; col: number } {
  if (op.target === 'selection') {
    const { $from } = state.selection
    for (let depth = $from.depth - 1; depth > 0; depth--) {
      if ($from.node(depth).type.name === 'table') {
        return { row: $from.index(depth), col: $from.index(depth + 1) }
      }
    }
  }
  return {
    row: typeof op.row === 'number' ? op.row : 0,
    col: typeof op.col === 'number' ? op.col : 0,
  }
}

const textOf = (node: Node): string => mindExcerpt(node.textBetween(0, node.content.size, ' ', ' '))

/**
 * The words a format on "selection" really touches: the ones selected, not the blocks around
 * them. A new block type takes whole paragraphs, but only those the selection is in. Empty for
 * every other op.
 */
function selectedWords({ doc, selection }: EditorState, op: Record<string, unknown>): string {
  if (!takesSelection(op)) return ''
  const { $from, $to } = selection
  if (op.op !== 'setBlockType') {
    return mindExcerpt(doc.textBetween($from.pos, $to.pos, ' ', ' '))
  }
  if (!$from.parent.isTextblock || !$to.parent.isTextblock) return ''
  return mindExcerpt(doc.textBetween($from.start(), $to.end(), ' ', ' '))
}

/** an edit that takes the selection itself, not the blocks around it */
const takesSelection = (op: Record<string, unknown>): boolean =>
  op.target === 'selection' &&
  typeof op.find !== 'string' &&
  (op.op === 'setStyle' || op.op === 'setLink' || op.op === 'setBlockType')

function hasPicture(node: Node): boolean {
  let found = node.type.name === 'image'
  node.descendants((child) => {
    found ||= child.type.name === 'image'
  })
  return found
}

/** what a block without words is */
function kindOf(node: Node): StringKey {
  if (node.type.name === 'horizontalRule') return 'mindCardDivider'
  if (node.type.name === 'table') return 'mindCardTable'
  if (hasPicture(node)) return 'mindCardPicture'
  return node.type.name === 'paragraph' && node.childCount === 0
    ? 'mindCardEmptyLine'
    : 'mindCardNoText'
}

/** how a person knows a block: its words, or what it is when it has none */
function nameOf(node: Node): string {
  const text = textOf(node)
  if (!text) return `(${t(kindOf(node))})`
  // a picture among the words goes or changes with them
  return hasPicture(node) ? `${text} (${t('mindCardPicture')})` : text
}

/** a line of the card, and what it is about: two places never read as one */
interface Line {
  words: string
  at: string
}

/** how a row or a column of a table is known: its first cell, and which of those that read alike */
function lineOfTable(table: Node, action: string, row: number, col: number): string {
  const empty = `(${t('mindCardEmpty')})`
  const cells = (r: number): Node[] => {
    const found: Node[] = []
    table.maybeChild(r)?.forEach((cell) => found.push(cell))
    return found
  }
  const rows = Array.from({ length: table.childCount }, (_, r) => cells(r))
  const named = (group: Node[]): string =>
    (group[0] && textOf(group[0])) ||
    mindExcerpt(group.map((cell) => textOf(cell)).join(' ')) ||
    empty
  const first = rows[0]?.[0]
  const tableName = (first && textOf(first)) || textOf(table) || empty
  const say = (key: MindStringKey, text: string): string => mindText(getLang(), key, { text })
  const among = (key: MindStringKey, names: string[], at: number): string => {
    const name = names[at] ?? empty
    const nth = names.slice(0, at + 1).filter((other) => other === name).length
    const words = say(key, name)
    return nth > 1 ? mindText(getLang(), 'nthPlace', { what: words, number: nth }) : words
  }
  const ofRows = (key: MindStringKey): string => among(key, rows.map(named), row)
  const ofColumns = (key: MindStringKey): string => {
    const columns = (rows[0] ?? []).map((_, c) =>
      named(rows.flatMap((cellsOfRow) => cellsOfRow[c] ?? [])),
    )
    return among(key, columns, col)
  }
  switch (action) {
    case 'addRowBefore':
    case 'addRowAfter':
      return ofRows('willAddRow')
    case 'deleteRow':
      return ofRows('willDeleteRow')
    case 'addColumnBefore':
    case 'addColumnAfter':
      return ofColumns('willAddColumn')
    case 'deleteColumn':
      return ofColumns('willDeleteColumn')
    case 'toggleHeaderRow':
      return t('mindCardHeaderRow', { text: tableName })
    case 'deleteTable':
      return say('willDeleteTable', tableName)
    default:
      return mindText(getLang(), 'willEdit')
  }
}

const propertyKeys = (yaml: string): string[] =>
  yaml.split('\n').flatMap((line) => /^([^\s#:][^:]*):/.exec(line)?.[1]?.trim() ?? [])

/** the words of one document: its blocks by name, each with the heading it stands under */
function wordsOf(state: EditorState) {
  const { doc } = state
  const names: string[] = []
  const sections: string[] = []
  const headings = new Set<number>()
  let heading = ''
  doc.forEach((block, _offset, index) => {
    names.push(nameOf(block))
    const isHeading = block.type.name === 'heading'
    sections.push(isHeading ? '' : heading)
    if (isHeading) {
      headings.add(index)
      heading = textOf(block) || heading
    }
  })
  const nth = (what: string, number: number): string =>
    mindText(getLang(), 'nthPlace', { what, number })

  /** what tells a block from the others of its section that read like it */
  const apart = (index: number, words: string): string => {
    const alike = names.flatMap((name, i) =>
      name === names[index] && sections[i] === sections[index] ? [i] : [],
    )
    const number = alike.indexOf(index) + 1
    if (number < 2) return words
    const before = names[index - 1]!
    const unlike =
      before !== names[index] && alike.every((i) => i === index || names[i - 1] !== before)
    return unlike ? t('mindCardAfterText', { what: words, text: before }) : nth(words, number)
  }
  /** a line about the block at `index`: the heading it stands under, and what tells it apart */
  const placed = (words: string, index: number, section = sections[index]!): string =>
    apart(index, section ? mindText(getLang(), 'inSection', { what: words, section }) : words)
  /** a block quoted as the far end of something: which of those that read alike, from `from` on */
  const quoted = (index: number, from = 0): string => {
    const number = names.slice(from, index + 1).filter((name) => name === names[index]).length
    return number > 1 ? nth(names[index]!, number) : names[index]!
  }
  /** one line for the blocks an op takes: both ends of a range by their words */
  const ranged = (
    { start, end }: Span,
    one: (text: string) => string,
    many: (from: string, to: string) => string,
  ): Line => {
    const at = `${start}-${end}`
    if (start === end) return { words: placed(one(names[start]!), start), at }
    let across = false
    for (let i = start + 1; i <= end; i++) across ||= headings.has(i)
    const words = many(names[start]!, quoted(end, start))
    return { words: placed(words, start, across ? '' : sections[start]!), at }
  }
  /**
   * The lines of an edit of the words `find`: one for each heading the blocks that hold them
   * stand under. The first of those blocks is numbered among the ones of its section that hold the
   * same words, so that two calls never read as one.
   */
  const found = (line: string, find: string, { start, end }: Span): Line[] => {
    const holds = (i: number): boolean => doc.child(i).textContent.includes(find)
    const matched: number[] = []
    for (let i = start; i <= end; i++) if (holds(i)) matched.push(i)
    // none: the edit itself will say so
    if (matched.length === 0) matched.push(start)
    return [...new Set(matched.map((i) => sections[i]!))].map((section) => {
      const first = matched.find((i) => sections[i] === section)!
      const number =
        sections.slice(0, first).filter((other, i) => other === section && holds(i)).length + 1
      const words = section ? mindText(getLang(), 'inSection', { what: line, section }) : line
      return { words: number > 1 ? nth(words, number) : words, at: `${first}-${end} ${section}` }
    })
  }
  /** something goes in: at an end of the document, or after a block */
  const added = (anchor: unknown, thing?: StringKey): Line => {
    let index = typeof anchor === 'number' ? anchor : doc.childCount - 1
    if (anchor === 'selection') index = spanOf(state, 'selection')!.end
    index = Math.min(index, doc.childCount - 1)
    const what = (words: string): string => (thing ? `${words} (${t(thing)})` : words)
    const at = `after ${index}`
    if (index < 0) return { words: what(mindText(getLang(), 'willAddStart')), at }
    if (index === doc.childCount - 1) {
      return { words: what(mindText(getLang(), 'willAddEnd')), at }
    }
    const words = what(mindText(getLang(), 'willAddAfter', { text: names[index]! }))
    return { words: placed(words, index), at }
  }
  return { names, placed, quoted, ranged, added, found }
}

/** the properties block is written whole: what the new one leaves out is lost */
function properties(frontmatter: string, yaml: string): Line[] {
  const had = frontmatter.replace(/^---\s*$/gm, '').trim()
  const line = (words: string): Line => ({ words, at: words })
  if (!yaml.trim()) return [line(t('mindCardPropsDelete'))]
  if (!had) return [line(t('mindCardPropsAdd'))]
  const kept = new Set(propertyKeys(yaml))
  const lost = propertyKeys(had).filter((key) => !kept.has(key))
  const replaced = line(t('mindCardPropsReplace'))
  return lost.length > 0
    ? [replaced, line(t('mindCardPropsLost', { keys: lost.join(', ') }))]
    : [replaced]
}

const ADDED: Record<string, StringKey | undefined> = {
  insertContent: undefined,
  insertTable: 'mindCardTable',
  insertHorizontalRule: 'mindCardDivider',
  insertImage: 'mindCardPicture',
}

function opLines(
  state: EditorState,
  frontmatter: string,
  words: ReturnType<typeof wordsOf>,
  op: Record<string, unknown>,
): Line[] {
  const { placed, quoted, ranged, added, found } = words
  const kind = String(op.op)
  if (kind === 'setFrontmatter') return properties(frontmatter, String(op.yaml ?? ''))
  if (Object.hasOwn(ADDED, kind)) return [added(op.after, ADDED[kind])]
  const span = spanOf(state, op.target)
  const unknown = { words: mindText(getLang(), 'willEdit'), at: 'unknown' }
  if (!span) return [unknown]
  const { start, end } = span
  const say = (key: MindStringKey, params: Record<string, string>): string =>
    mindText(getLang(), key, params)
  const range = (one: MindStringKey, many: (from: string, to: string) => string): Line =>
    ranged(span, (text) => say(one, { text }), many)
  const format = (): Line =>
    range('willFormatText', (from, to) => t('mindCardFormatRange', { from, to }))
  const remove = (): Line => {
    const block = state.doc.child(start)
    if (start === end && block.type.name === 'table') {
      const words = lineOfTable(block, 'deleteTable', 0, 0)
      return { words: placed(words, start), at: `${start}` }
    }
    return range('willDeleteText', (from, to) => say('willDeleteRange', { from, to }))
  }
  const text = (value: unknown): string => mindExcerpt(String(value ?? ''))
  switch (kind) {
    case 'deleteBlocks':
      return [remove()]
    case 'replaceBlocks':
      // text replaced by nothing is a deletion
      if (!String(op.markdown ?? '').trim()) return [remove()]
      return [range('willReplaceText', (from, to) => say('willReplaceRange', { from, to }))]
    case 'replaceText': {
      const find = text(op.find)
      const line = op.replace
        ? say('willReplaceWith', { find, replace: text(op.replace) })
        : say('willDeleteText', { text: find })
      return found(line, String(op.find ?? ''), span)
    }
    case 'setStyle':
    case 'setLink':
    case 'setBlockType': {
      if (typeof op.find === 'string') {
        return found(say('willFormatText', { text: text(op.find) }), op.find, span)
      }
      const words = selectedWords(state, op)
      if (!words) return [format()]
      const line = say('willFormatText', { text: words })
      return [{ words: placed(line, start), at: `${start}-${end}` }]
    }
    case 'toggleList':
      return [format()]
    case 'duplicateBlocks':
      return [
        ranged(
          span,
          (name) => t('mindCardCopy', { text: name }),
          (from, to) => t('mindCardCopyRange', { from, to }),
        ),
      ]
    case 'moveBlocks': {
      // the edit itself refuses a move with nowhere to go
      if (typeof op.after !== 'number') return [unknown]
      const after = Math.min(op.after, state.doc.childCount - 1)
      const moved =
        after < 0
          ? ranged(
              span,
              (name) => t('mindCardMoveStart', { text: name }),
              (from, to) => t('mindCardMoveRangeStart', { from, to }),
            )
          : ranged(
              span,
              (name) => say('willMoveAfter', { text: name, after: quoted(after) }),
              (from, to) => t('mindCardMoveRangeAfter', { from, to, after: quoted(after) }),
            )
      return [{ words: moved.words, at: `${moved.at} to ${after}` }]
    }
    case 'editTable': {
      const table = state.doc.child(start)
      if (table.type.name !== 'table') return [unknown]
      const { row, col } = cellOf(state, op)
      const action = String(op.action)
      const line = lineOfTable(table, action, row, col)
      return [{ words: placed(line, start), at: `${start} ${action} ${row} ${col}` }]
    }
    default:
      return [{ words: placed(mindText(getLang(), 'willEdit'), start), at: `${start}-${end}` }]
  }
}

/** what an edit does to the blocks as they are numbered before the card's first edit */
interface Reach {
  /** the blocks it names, by target or as the one something goes in under */
  names: number[]
  /** from here on the blocks get other numbers; Infinity where none do */
  shifts: number
  /** blocks it changes where they stand */
  changes: Span[]
  properties: boolean
}

/** these leave every block where it is */
const IN_PLACE = new Set(['replaceText', 'setStyle', 'setLink', 'editTable'])

function reachOf(state: EditorState, { name, input }: AgentToolCall): Reach {
  const found: Reach = { names: [], shifts: Infinity, changes: [], properties: false }
  /** something goes in under a block; at the end of the document it moves nothing */
  const insert = (anchor: unknown): void => {
    const index = anchor === 'selection' ? spanOf(state, anchor)!.end : anchor
    if (typeof index !== 'number') return
    if (index >= 0) found.names.push(index)
    found.shifts = Math.min(found.shifts, index + 1)
  }
  if (name === 'write_document' && input.replaceDocument === true) found.shifts = 0
  else if (name !== 'apply_ops') insert(input.afterIndex)
  for (const op of name === 'apply_ops' ? opsOf(input) : []) {
    const kind = String(op.op)
    found.properties ||= kind === 'setFrontmatter'
    const span = op.target === undefined ? null : spanOf(state, op.target)
    if (span) {
      for (let i = span.start; i <= span.end; i++) found.names.push(i)
      if (IN_PLACE.has(kind) && op.action !== 'deleteTable') found.changes.push(span)
      else found.shifts = Math.min(found.shifts, span.start)
    }
    if (op.after !== undefined) insert(op.after)
  }
  return found
}

/**
 * Whether an edit of the same card would move or change what `call` names before it runs. Its
 * card could only be approved and then refused, so no card is drawn.
 */
function standsAfter(
  state: EditorState,
  call: AgentToolCall,
  earlier: readonly AgentToolCall[],
): boolean {
  const own = reachOf(state, call)
  return earlier.some((before) => {
    const other = reachOf(state, before)
    return (
      (own.properties && other.properties) ||
      own.names.some(
        (index) =>
          index >= other.shifts ||
          other.changes.some(({ start, end }) => index >= start && index <= end),
      )
    )
  })
}

/**
 * What an edit is about to do, for the card of "ask": Markdown shows no preview. One line for
 * each kind of change at each place, so that a deletion is said beside what it comes with.
 */
export function describeEdit(
  state: EditorState,
  frontmatter: string,
  call: AgentToolCall,
  earlier: readonly AgentToolCall[] = [],
): MindChange[] {
  const { name, input } = call
  if (standsAfter(state, call, earlier)) {
    throw new Error(
      'An earlier edit of this step moves or changes what this one names. Put both in one apply_ops call (its indexes refer to the document before the call), or send this one after that is done; a table takes one edit in a call.',
    )
  }
  const words = wordsOf(state)
  const lines = (): Line[] => {
    if (name === 'apply_ops') {
      const ops = opsOf(input)
      // an earlier op moves the selection: a later one would not act on what the card shows
      if (
        ops.length > 1 &&
        ops.some((op) => op.target === 'selection' || op.after === 'selection')
      ) {
        throw new Error(
          'Name the blocks by index: "selection" is only taken in a call that holds one op.',
        )
      }
      // and an edit of a table moves its rows and columns under the next one
      const tables = ops
        .filter((op) => op.op === 'editTable')
        .map((op) => spanOf(state, op.target)?.start)
      if (new Set(tables).size < tables.length) {
        throw new Error('Edit one table once in a call: send the next edit of it on its own.')
      }
      return ops.flatMap((op) => opLines(state, frontmatter, words, op))
    }
    if (name === 'write_document') {
      if (input.replaceDocument !== true) return [words.added(input.afterIndex)]
      return [{ words: mindText(getLang(), 'willRewrite'), at: '' }]
    }
    if (name === 'insert_image') return [words.added(input.afterIndex, 'mindCardPicture')]
    return []
  }
  // the same words for the same place are said once, and for another place are told apart
  const said = new Map<string, string[]>()
  const found: MindChange[] = []
  for (const { words: line, at } of lines()) {
    const places = said.get(line) ?? []
    if (places.includes(at)) continue
    said.set(line, [...places, at])
    const number = places.length + 1
    const where = number > 1 ? mindText(getLang(), 'nthPlace', { what: line, number }) : line
    found.push({ where })
  }
  return found.length > 0 ? found : [{ where: mindText(getLang(), 'willEdit') }]
}

/**
 * What a call's ops point at: the blocks themselves, which an edit replaces and a move puts
 * elsewhere, so that two alike are still two. An edit is made only while these are what its card
 * showed.
 */
export function pointedBy(
  state: EditorState,
  frontmatter: string,
  { name, input }: AgentToolCall,
): unknown[] {
  const found: unknown[] = []
  const blocks = (target: unknown): void => {
    const span = spanOf(state, target)
    if (!span) return void found.push(null)
    for (let i = span.start; i <= span.end; i++) found.push(state.doc.child(i))
  }
  /** the block something goes in under; the document's end is wherever it then is */
  const under = (anchor: unknown): void => {
    if (anchor === 'selection') blocks('selection')
    else if (typeof anchor === 'number' && anchor >= 0) blocks({ start: anchor })
  }
  if (name !== 'apply_ops') {
    under(input.afterIndex)
    return found
  }
  for (const op of opsOf(input)) {
    if (op.op === 'setFrontmatter') found.push(frontmatter)
    if (op.target !== undefined) blocks(op.target)
    under(op.after)
    // where an edit takes less than the block, another selection in the same paragraph is
    // another edit, even of the same words
    if (takesSelection(op)) {
      // counted from the block it starts in, which tells one cell or item from another
      const { $from, $to, from, to } = state.selection
      const block = $from.depth > 0 ? $from.before(1) : $from.pos
      found.push(from - block, to - block, $from.depth, $to.depth, selectedWords(state, op))
    }
    if (op.op === 'editTable') found.push(...Object.values(cellOf(state, op)))
  }
  return found
}
