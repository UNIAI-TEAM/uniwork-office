import { balanceFieldChars } from './field-balance'
import { readXmlAttribute } from './xml-attributes'
import { opaqueMarkupEnd, xmlTagEnd } from './xml-boundaries'

/**
 * Accept / reject tracked changes in a raw WordprocessingML part (headers,
 * footers, footnotes, endnotes): the parts the editor never loads as nodes.
 * Word's Accept All semantics on the markup itself: deleted runs leave,
 * inserted runs stay unwrapped, moved text stays only at its destination,
 * property-change records drop, a deleted paragraph mark joins the paragraph
 * into the next one, a deleted row goes.
 */

import { balanceFieldChars } from './field-balance'

export type RevisionXmlMode = 'accept' | 'reject'

export type RevisionXmlType = 'insertion' | 'deletion' | 'formatting' | 'move'

export interface RevisionXmlFilter {
  /** case-insensitive w:author match */
  author?: string
  type?: RevisionXmlType
  /** ISO date: only changes recorded strictly before it */
  before?: string
  /** exact w:date match */
  date?: string
  /** w:id of the wrapper / record */
  ids?: string[]
}

/** one accept / reject the editor applied to a part it holds as a display model */
export interface RevisionResolution {
  mode: RevisionXmlMode
  /** absent = every tracked change in the part */
  filter?: RevisionXmlFilter
}

export interface RevisionXmlResult {
  xml: string
  /** revisions the mode was applied to */
  applied: number
  /** revisions still in the part afterwards */
  remaining: number
}

interface El {
  index: number
  name: string
  attrs: string
  start: number
  end: number
  innerStart: number
  innerEnd: number
  selfClosing: boolean
  parent: number
}

function scan(xml: string): El[] {
  const out: El[] = []
  const stack: number[] = []
  const tags = /<(\/?)([A-Za-z][\w.:-]*)(?=[\s/>])|<[!?]/g
  for (let m = tags.exec(xml); m; m = tags.exec(xml)) {
    const start = m.index
    if (!m[2]) {
      tags.lastIndex = opaqueMarkupEnd(xml, start) ?? tags.lastIndex
      continue
    }
    const [, close, name] = m
    const attrStart = tags.lastIndex
    const end = xmlTagEnd(xml, start)
    tags.lastIndex = end
    const self = xml[end - 2] === '/'
    const attrs = xml.slice(attrStart, end - (self ? 2 : 1))
    if (close) {
      for (let i = stack.length - 1; i >= 0; i--) {
        const el = out[stack[i]!]!
        if (el.name === name) {
          el.innerEnd = start
          el.end = end
          stack.length = i
          break
        }
      }
      continue
    }
    const el: El = {
      index: out.length,
      name: name!,
      attrs,
      start,
      end,
      innerStart: end,
      innerEnd: end,
      selfClosing: !!self,
      parent: stack.length ? stack[stack.length - 1]! : -1,
    }
    out.push(el)
    if (!self) stack.push(out.length - 1)
  }
  return out
}

const attrOf = (el: El, name: string) => readXmlAttribute(el.attrs, name)

const PROP_CHANGE: Record<string, string> = {
  'w:rPrChange': 'w:rPr',
  'w:pPrChange': 'w:pPr',
  'w:sectPrChange': 'w:sectPr',
  'w:tblPrChange': 'w:tblPr',
  'w:tblPrExChange': 'w:tblPrEx',
  'w:trPrChange': 'w:trPr',
  'w:tcPrChange': 'w:tcPr',
  'w:tblGridChange': 'w:tblGrid',
}

const RANGE_MARKERS = new Set([
  'w:moveFromRangeStart',
  'w:moveFromRangeEnd',
  'w:moveToRangeStart',
  'w:moveToRangeEnd',
])

const rangeKey = (el: El) =>
  (el.name.startsWith('w:moveFrom') ? 'from:' : 'to:') + (attrOf(el, 'w:id') ?? '')

/** what a revision element records; undefined = not a revision */
function typeOf(el: El): RevisionXmlType | undefined {
  switch (el.name) {
    case 'w:ins':
    case 'w:cellIns':
      return 'insertion'
    case 'w:del':
    case 'w:cellDel':
      return 'deletion'
    case 'w:moveFrom':
    case 'w:moveTo':
      return 'move'
    case 'w:numberingChange':
    case 'w:cellMerge':
      return 'formatting'
    default:
      if (PROP_CHANGE[el.name]) return 'formatting'
      return undefined
  }
}

function matches(el: El, filter: RevisionXmlFilter | undefined, type: RevisionXmlType): boolean {
  if (!filter) return true
  if (filter.type !== undefined && filter.type !== type) return false
  if (filter.author !== undefined) {
    const author = attrOf(el, 'w:author') ?? ''
    if (author.toLowerCase() !== filter.author.toLowerCase()) return false
  }
  if (filter.before !== undefined) {
    const date = attrOf(el, 'w:date')
    if (!date || !(Date.parse(date) < Date.parse(filter.before))) return false
  }
  if (filter.date !== undefined && (attrOf(el, 'w:date') ?? '') !== filter.date) return false
  if (filter.ids !== undefined && !filter.ids.includes(attrOf(el, 'w:id') ?? '')) return false
  return true
}

interface Edit {
  start: number
  end: number
  text: string
}

const parentOf = (els: El[], el: El): El | undefined =>
  el.parent >= 0 ? els[el.parent] : undefined

/** `w:ins` / `w:del` carry the paragraph-mark and row-level records as empty elements */
function markerSlot(els: El[], el: El): 'paraMark' | 'row' | 'other' | null {
  const parent = parentOf(els, el)
  if (parent?.name === 'w:trPr') return 'row'
  if (parent?.name === 'w:rPr' && parentOf(els, parent)?.name === 'w:pPr') return 'paraMark'
  return el.selfClosing ? 'other' : null
}

const ancestor = (els: El[], el: El, name: string): El | undefined => {
  for (let p = parentOf(els, el); p; p = parentOf(els, p)) if (p.name === name) return p
  return undefined
}

function children(els: El[], el: El): El[] {
  const out: El[] = []
  // Nodes are in preorder. Even for unclosed tags, the next sibling (or
  // ancestor's sibling) has a parent index strictly before this node.
  for (let i = el.index + 1; i < els.length && els[i].parent >= el.index; i++) {
    if (els[i].parent === el.index) out.push(els[i])
  }
  return out
}

const BLOCK = /^w:(?:p|tbl|sdt|ins|del)$/

/**
 * A body block apart from what rides on its bytes. A content control around
 * several blocks opens on the first of them and closes on the last, and a
 * control nested between them leaves its halves on a middle one, so a record
 * around the whole slice would cross those tags. A control around this block
 * alone stays outside the record too, as Word writes it. `body` is the block
 * element.
 */
export function splitBlockShell(xml: string): { head: string; body: string; tail: string } {
  const els = scan(xml)
  let block = els.find((el) => el.parent < 0 && BLOCK.test(el.name))
  while (block?.name === 'w:sdt') {
    const content = children(els, block).find((el) => el.name === 'w:sdtContent')
    const inside = content ? children(els, content).filter((el) => BLOCK.test(el.name)) : []
    // `end` stays at the opening tag of a control that closes on a later block
    const closed: boolean = block.selfClosing || block.end > block.innerStart
    if (!inside.length || (closed && inside.length > 1)) break
    block = inside[0]!
  }
  if (!block) return { head: '', body: xml, tail: '' }
  return {
    head: xml.slice(0, block.start),
    body: xml.slice(block.start, block.end),
    tail: xml.slice(block.end),
  }
}

/** a run of the block (not of a text box in it) that no `kind` change covers */
export function hasRunOutsideChange(blockXml: string, kind: 'ins' | 'del'): boolean {
  const els = scan(blockXml)
  return els.some(
    (el) =>
      el.name === 'w:r' &&
      !ancestor(els, el, 'w:txbxContent') &&
      !ancestor(els, el, `w:${kind}`) &&
      !(kind === 'del' && ancestor(els, el, 'w:moveFrom')),
  )
}

/**
 * The bytes of a block that was deleted whole, as live text: `w:delText` and
 * `w:delInstrText` become `w:t` and `w:instrText`. A deletion recorded inside
 * the block keeps its own.
 */
export function liveTextOfDeletedBlock(xml: string): string {
  let depth = 0
  return xml.replace(
    /<w:del\b[^>]*>|<\/w:del>|<(\/?)w:del(Text|InstrText)(?=[\s>/])/g,
    (tag, slash: string | undefined, name: string | undefined) => {
      if (name === undefined) {
        if (tag === '</w:del>') depth--
        else if (!tag.endsWith('/>')) depth++
        return tag
      }
      if (depth > 0) return tag
      return name === 'Text' ? `<${slash}w:t` : `<${slash}w:instrText`
    },
  )
}

/**
 * The text of a block as deleted text: Word does not open a file with live text
 * inside a deletion, nor one with deleted text in a text box of its own.
 */
export function deletedTextXml(blockXml: string): string {
  const els = scan(blockXml)
  const edits: Edit[] = []
  for (const el of els)
    if ((el.name === 'w:t' || el.name === 'w:instrText') && !ancestor(els, el, 'w:txbxContent'))
      edits.push(...renameEdits(el, el.name === 'w:t' ? 'w:delText' : 'w:delInstrText'))
  return applyEdits(blockXml, edits)
}

/**
 * The block without the w:ins / w:del around it as a whole; null when nothing
 * wraps it. Its deleted text is live again, except where a deletion inside the
 * block or a text box still holds it.
 */
export function unwrapBlockRevision(xml: string): string | null {
  const { head, body, tail } = splitBlockShell(xml)
  const els = scan(body)
  const wrapper = els[0]
  if (wrapper?.name !== 'w:ins' && wrapper?.name !== 'w:del') return null
  const edits = unwrap(wrapper)
  if (wrapper.name === 'w:del')
    for (const el of els) {
      if (el.name !== 'w:delText' && el.name !== 'w:delInstrText') continue
      if (ancestor(els, el, 'w:del') !== wrapper || ancestor(els, el, 'w:txbxContent')) continue
      edits.push(...renameEdits(el, el.name === 'w:delText' ? 'w:t' : 'w:instrText'))
    }
  return head + applyEdits(body, edits) + tail
}

const renameEdits = (el: El, name: string): Edit[] => {
  const open = el.start + 1
  const edits: Edit[] = [{ start: open, end: open + el.name.length, text: name }]
  if (!el.selfClosing && el.end > el.innerEnd)
    edits.push({ start: el.innerEnd + 2, end: el.innerEnd + 2 + el.name.length, text: name })
  return edits
}

/** The paragraph mark and its content were deleted, including any field closed on save. */
export function isWhollyDeletedParagraph(xml: string): boolean {
  const els = scan(xml)
  const paragraph = els[0]
  if (
    paragraph?.name !== 'w:p' ||
    els.some((el) => el.name === 'w:sectPr') ||
    !els.some(
      (el) =>
        el.name === 'w:del' &&
        markerSlot(els, el) === 'paraMark' &&
        ancestor(els, el, 'w:p') === paragraph,
    )
  )
    return false
  const content = children(els, paragraph).filter((el) => el.name !== 'w:pPr')
  if (!content.some((el) => el.name === 'w:del')) return false
  const live = content.find((el) => el.name !== 'w:del')
  if (!live) return true
  // A previous partial acceptance may have closed the surviving deleted field.
  // Only discard the suffix if balancing those deleted runs recreates it exactly.
  return (
    live.name === 'w:r' &&
    balanceFieldChars(xml.slice(0, live.start) + xml.slice(paragraph.innerEnd)) === xml
  )
}

/** The paragraph mark and its content were deleted, including any field closed on save. */
export function isWhollyDeletedParagraph(xml: string): boolean {
  const els = scan(xml)
  const paragraph = els[0]
  if (
    paragraph?.name !== 'w:p' ||
    els.some((el) => el.name === 'w:sectPr') ||
    !els.some(
      (el) =>
        el.name === 'w:del' &&
        markerSlot(els, el) === 'paraMark' &&
        ancestor(els, el, 'w:p') === paragraph,
    )
  )
    return false
  const content = children(els, paragraph).filter((el) => el.name !== 'w:pPr')
  if (!content.some((el) => el.name === 'w:del')) return false
  const live = content.find((el) => el.name !== 'w:del')
  if (!live) return true
  // A previous partial acceptance may have closed the surviving deleted field.
  // Only discard the suffix if balancing those deleted runs recreates it exactly.
  return (
    live.name === 'w:r' &&
    balanceFieldChars(xml.slice(0, live.start) + xml.slice(paragraph.innerEnd)) === xml
  )
}

/** the paragraph right after `p` in the same parent (markers like bookmarkEnd may sit between) */
function nextParagraph(els: El[], p: El): El | undefined {
  for (let i = p.index + 1; i < els.length; i++) {
    const c = els[i]!
    if (c.start < p.end) continue
    if (c.parent !== p.parent) return undefined
    if (c.name === 'w:p') return c
    if (!/^w:(bookmark|commentRange|permStart|permEnd|proofErr)/.test(c.name)) return undefined
  }
  return undefined
}

/** join `p` into the following paragraph: `p` keeps its properties, the next paragraph's open tag and pPr go */
function mergeEdits(els: El[], p: El): Edit[] | null {
  const next = nextParagraph(els, p)
  if (!next) return null
  if (next.selfClosing)
    return [
      { start: p.innerEnd, end: p.end, text: '' },
      { start: next.start, end: next.end, text: '</w:p>' },
    ]
  const nextPPr = children(els, next).find((c) => c.name === 'w:pPr')
  const closeStart = p.innerEnd
  return [
    { start: closeStart, end: p.end, text: '' },
    { start: next.start, end: nextPPr ? nextPPr.end : next.innerStart, text: '' },
  ]
}

function unwrap(el: El): Edit[] {
  return [
    { start: el.start, end: el.innerStart, text: '' },
    { start: el.innerEnd, end: el.end, text: '' },
  ]
}

const remove = (el: El): Edit => ({ start: el.start, end: el.end, text: '' })

/** drop an empty marker element; an rPr / trPr / pPr it leaves empty goes with it */
function removeMarker(els: El[], el: El): Edit {
  let target = el
  for (let parent = parentOf(els, target); parent; parent = parentOf(els, target)) {
    if (!/^w:(?:rPr|trPr|pPr)$/.test(parent.name) || children(els, parent).length > 1) break
    target = parent
  }
  return remove(target)
}

/** restore the pre-change properties recorded in a *Change element */
function revertPropChange(els: El[], xml: string, change: El): Edit[] {
  const holderName = PROP_CHANGE[change.name]!
  const holder = parentOf(els, change)
  if (!holder || holder.name !== holderName) return [remove(change)]
  const old = children(els, change).find((c) => c.name === holderName)
  const oldInner = old ? xml.slice(old.innerStart, old.innerEnd) : ''
  if (holderName === 'w:pPr') {
    // the paragraph mark's rPr and the sectPr are not part of the record: keep them in place
    const keepFrom = children(els, holder).find(
      (c) => c.name === 'w:rPr' || c.name === 'w:sectPr' || c === change,
    )!
    // nothing but the record: one edit, or the removal would swallow the insertion at its start
    if (keepFrom === change) return [{ start: holder.innerStart, end: change.end, text: oldInner }]
    return [
      { start: holder.innerStart, end: keepFrom.start, text: oldInner },
      { start: change.start, end: change.end, text: '' },
    ]
  }
  if (holderName === 'w:sectPr') {
    const refs = children(els, holder)
      .filter((c) => c.name === 'w:headerReference' || c.name === 'w:footerReference')
      .map((c) => xml.slice(c.start, c.end))
      .join('')
    return [{ start: holder.innerStart, end: holder.innerEnd, text: refs + oldInner }]
  }
  // the holder's own tracked markers (paragraph-mark / row ins, del, move) are
  // separate revisions: edit around them so their own removal in the same pass
  // is not swallowed by a whole-holder replacement
  const isMarker = (c: El) =>
    c.selfClosing && /^w:(?:ins|del|moveFrom|moveTo|cellIns|cellDel|cellMerge)$/.test(c.name)
  const kids = children(els, holder)
  if (kids.some(isMarker)) {
    return [
      ...kids.filter((c) => !isMarker(c)).map(remove),
      { start: holder.innerEnd, end: holder.innerEnd, text: oldInner },
    ]
  }
  if (!oldInner.trim() && holderName !== 'w:tblPr' && holderName !== 'w:tblGrid')
    return [remove(holder)]
  return [{ start: holder.innerStart, end: holder.innerEnd, text: oldInner }]
}

function planEdits(
  els: El[],
  xml: string,
  mode: RevisionXmlMode,
  filter: RevisionXmlFilter | undefined,
): { edits: Edit[]; applied: number } {
  const edits: Edit[] = []
  let applied = 0
  const act = (el: El, drop: boolean): void => {
    const slot = markerSlot(els, el)
    if (slot === 'paraMark') {
      const p = drop ? ancestor(els, el, 'w:p') : undefined
      const merged = p ? mergeEdits(els, p) : null
      edits.push(removeMarker(els, el), ...(merged ?? []))
      return
    }
    if (slot === 'row') {
      const row = ancestor(els, el, 'w:tr')
      edits.push(drop && row ? remove(row) : removeMarker(els, el))
      return
    }
    if (slot === 'other') {
      edits.push(removeMarker(els, el))
      return
    }
    if (drop) {
      edits.push(remove(el))
      return
    }
    edits.push(...unwrap(el))
    if (mode === 'reject') {
      // the deleted runs come back as live text
      for (let i = el.index + 1; i < els.length && els[i]!.start < el.innerEnd; i++) {
        const c = els[i]!
        if (c.name !== 'w:delText' && c.name !== 'w:delInstrText') continue
        const live = c.name === 'w:delText' ? 'w:t' : 'w:instrText'
        edits.push({ start: c.start + 1, end: c.start + 1 + c.name.length, text: live })
        if (!c.selfClosing)
          edits.push({ start: c.innerEnd + 2, end: c.innerEnd + 2 + c.name.length, text: live })
      }
    }
  }
  // Range ends have no reviewer metadata; pop the matching start of the same side and id.
  const rangeStarts = new Map<string, boolean[]>()
  for (const el of els) {
    if (!RANGE_MARKERS.has(el.name)) continue
    const key = rangeKey(el)
    if (el.name.endsWith('Start')) {
      const selected = matches(el, filter, 'move')
      const starts = rangeStarts.get(key)
      if (starts) starts.push(selected)
      else rangeStarts.set(key, [selected])
      if (selected) edits.push(remove(el))
    } else if (rangeStarts.get(key)?.pop() ?? matches(el, filter, 'move')) edits.push(remove(el))
  }
  const goneCells = new Set<El>()
  for (const el of els) {
    if (RANGE_MARKERS.has(el.name)) continue
    const type = typeOf(el)
    if (!type || !matches(el, filter, type)) continue
    applied++
    switch (el.name) {
      case 'w:ins':
      case 'w:moveTo':
        act(el, mode === 'reject')
        break
      case 'w:del':
      case 'w:moveFrom':
        act(el, mode === 'accept')
        break
      case 'w:cellIns':
      case 'w:cellDel': {
        // a cell whose insertion is rejected, or whose deletion is accepted, leaves its row
        const gone = (el.name === 'w:cellIns') === (mode === 'reject')
        const cell = gone ? ancestor(els, el, 'w:tc') : undefined
        if (cell) goneCells.add(cell)
        else edits.push(remove(el))
        break
      }
      case 'w:numberingChange':
      case 'w:cellMerge':
        edits.push(remove(el))
        break
      default:
        edits.push(...(mode === 'accept' ? [remove(el)] : revertPropChange(els, xml, el)))
    }
  }
  // a row left without a cell goes whole: a w:tr holds at least one w:tc
  const emptied = new Set<El>()
  for (const cell of goneCells) {
    const row = parentOf(els, cell)
    const cells = row ? children(els, row).filter((c) => c.name === 'w:tc') : []
    if (row?.name === 'w:tr' && cells.every((c) => goneCells.has(c))) emptied.add(row)
    else edits.push(remove(cell))
  }
  for (const row of emptied) edits.push(remove(row))
  return { edits, applied }
}

const UNEVEN_CELL = /<w:(?:gridSpan|vMerge|hMerge)\b/
const UNEVEN_ROW = /<w:(?:gridBefore|gridAfter)\b/

/**
 * Which way inserted cells pushed the others is not in the file, but Shift
 * cells down leaves a shape of its own in a plain grid: rows added at the
 * bottom whose cells are all inserted except in the columns that moved, and
 * as many inserted cells higher up in exactly those columns, all one author's
 * at one time. The edits that move those columns back up and drop the added
 * rows, or null when the table is not that or `filter` leaves one of its
 * inserted cells pending.
 */
function downShiftEdits(
  els: El[],
  xml: string,
  at: number,
  filter: RevisionXmlFilter | undefined,
): { edits: Edit[]; applied: number; nested: boolean } | null {
  const table = els[at]!
  if (!xml.slice(table.start, table.end).includes('<w:cellIns')) return null
  const kids = new Map<number, El[]>()
  let nested = false
  for (let i = at + 1; i < els.length && els[i]!.start < table.end; i++) {
    if (els[i]!.name === 'w:tbl') nested = true
    const list = kids.get(els[i]!.parent)
    if (list) list.push(els[i]!)
    else kids.set(els[i]!.parent, [els[i]!])
  }
  const under = (el: El) => kids.get(el.index) ?? []
  const own = under(table)
  if (own.some((c) => c.name !== 'w:tr' && c.name !== 'w:tblPr' && c.name !== 'w:tblGrid'))
    return null
  const rows = own.filter((c) => c.name === 'w:tr')
  const grid: El[][] = []
  const records: Array<Array<El | undefined>> = []
  for (const row of rows) {
    const cells: El[] = []
    const marks: Array<El | undefined> = []
    for (const child of under(row)) {
      if (child.name === 'w:trPr') {
        if (UNEVEN_ROW.test(xml.slice(child.start, child.end))) return null
      } else if (child.name === 'w:tc') {
        const tcPr = under(child).find((c) => c.name === 'w:tcPr')
        if (tcPr && UNEVEN_CELL.test(xml.slice(tcPr.start, tcPr.end))) return null
        cells.push(child)
        marks.push(tcPr ? under(tcPr).find((c) => c.name === 'w:cellIns') : undefined)
      } else if (child.name !== 'w:tblPrEx') return null
    }
    grid.push(cells)
    records.push(marks)
  }
  const width = grid[0]?.length ?? 0
  if (grid.length < 2 || width < 2 || grid.some((row) => row.length !== width)) return null
  const pending = records.flat().filter((mark): mark is El => !!mark)
  const first = pending[0]
  if (!first) return null
  const by = (el: El) => `${attrOf(el, 'w:author') ?? ''}\n${attrOf(el, 'w:date') ?? ''}`
  if (pending.some((mark) => by(mark) !== by(first) || !matches(mark, filter, 'insertion')))
    return null
  const bottom = grid.length - 1
  const moved = records[bottom]!.flatMap((mark, col) => (mark ? [] : [col]))
  if (moved.length === 0 || moved.length === width) return null
  if (moved.some((col, i) => i > 0 && col !== moved[i - 1]! + 1)) return null
  const left = moved[0]!
  const right = left + moved.length
  const added = (row: number) =>
    records[row]!.every((mark, col) => (col >= left && col < right ? !mark : !!mark))
  let height = 0
  while (height < bottom && added(bottom - height)) height++
  if (height === 0) return null
  const kept = bottom - height
  let top = -1
  for (let col = 0; col < width; col++) {
    const own: number[] = []
    for (let row = 0; row <= kept; row++) if (records[row]![col]) own.push(row)
    if (col < left || col >= right) {
      if (own.length > 0) return null
      continue
    }
    if (own.length !== height || own.some((row, i) => row !== own[0]! + i)) return null
    if (top !== -1 && top !== own[0]) return null
    top = own[0]!
  }
  const edits: Edit[] = []
  for (let row = top; row <= kept; row++)
    for (let col = left; col < right; col++) {
      const from = grid[row + height]![col]!
      const to = grid[row]![col]!
      edits.push({ start: to.start, end: to.end, text: xml.slice(from.start, from.end) })
    }
  for (let row = kept + 1; row <= bottom; row++) edits.push(remove(rows[row]!))
  return { edits, applied: pending.length, nested }
}

/** Independent tables share one edit pass. A shifted parent can move or drop a
 * nested table, so visit its children only after their new offsets are known. */
function undoDownShifts(
  xml: string,
  filter: RevisionXmlFilter | undefined,
  els: El[],
): { xml: string; applied: number; els: El[] } {
  let applied = 0
  for (let start = 0; start < els.length;) {
    const edits: Edit[] = []
    let delta = 0
    let parentStart: number | undefined
    for (let i = start; i < els.length; i++) {
      if (els[i]!.name !== 'w:tbl') continue
      const shift = downShiftEdits(els, xml, i, filter)
      if (!shift) continue
      if (shift.nested) parentStart = els[i]!.start + delta
      applied += shift.applied
      for (const edit of shift.edits) {
        edits.push(edit)
        delta += edit.text.length - (edit.end - edit.start)
      }
      if (shift.nested) break
    }
    if (!edits.length) break
    xml = applyEdits(xml, edits)
    els = scan(xml)
    if (parentStart === undefined) break
    start = els.findIndex((el) => el.start === parentStart) + 1
  }
  return { xml, applied, els }
}

function applyEdits(xml: string, edits: Edit[]): string {
  const sorted = [...edits].sort((a, b) => a.start - b.start || b.end - a.end)
  // an edit inside a region another edit replaces is moot
  const pieces: string[] = []
  let cursor = 0
  for (const e of sorted) {
    if (e.start < cursor) continue
    pieces.push(xml.slice(cursor, e.start), e.text)
    cursor = e.end
  }
  pieces.push(xml.slice(cursor))
  return pieces.join('')
}

const possibleRevision =
  /<w:(?:ins|del|moveFrom|moveTo|cellIns|cellDel|cellMerge|numberingChange|\w+Change)[\s/>]/

/** pending tracked changes in a part (range markers not counted) */
export function countTrackedChangesXml(xml: string): number {
  return possibleRevision.test(xml) ? scan(xml).reduce((n, el) => n + Number(!!typeOf(el)), 0) : 0
}

export function applyTrackedChangesXml(
  xml: string,
  mode: RevisionXmlMode,
  filter?: RevisionXmlFilter,
): RevisionXmlResult {
  const original = possibleRevision.test(xml) ? scan(xml) : []
  if (!original.some(typeOf)) {
    // nothing countable is left, but a part whose move markup lost its partner
    // (the move was resolved earlier, e.g. in the body) still gets the orphan
    // markers back instead of shipping markup Word never resolves
    const cleaned = cleanMoveRangeMarkers(xml)
    return { xml: cleaned.xml, applied: 0, remaining: 0 }
  }
  const shifted =
    mode === 'reject' && xml.includes('<w:cellIns') ? undoDownShifts(xml, filter, original) : null
  const source = shifted?.xml ?? xml
  const els = shifted?.els ?? original
  const { edits, applied } = planEdits(els, source, mode, filter)
  // a property holder emptied by independent edits (markers and record both resolved) goes
  const out = edits.length
    ? applyEdits(source, edits).replace(/<w:(rPr|trPr)><\/w:\1>/g, '')
    : source
  const cleaned = cleanMoveRangeMarkers(out)
  return {
    xml: cleaned.xml,
    applied: applied + (shifted?.applied ?? 0),
    remaining: countTrackedChangesXml(cleaned.xml),
  }
}

/** the editor's accept / reject decisions replayed on the part's original bytes */
export function applyRevisionResolutions(
  xml: string,
  resolutions: readonly RevisionResolution[] | undefined,
): string {
  let out = xml
  for (const r of resolutions ?? []) out = applyTrackedChangesXml(out, r.mode, r.filter).xml
  return out
}

export interface PropChangeRecord {
  author: string
  date?: string
  dateUtc?: string
  id?: string
  /** inner XML of the recorded previous properties (empty for records without one) */
  oldXml: string
  /** w:cellMerge only: the merge state after / before the revision */
  vMerge?: string
  vMergeOrig?: string
}

/**
 * The first `changeName` record (w:tblPrChange, w:trPrChange, w:tcPrChange, w:tblGridChange,
 * w:tblPrExChange, w:sectPrChange, w:numberingChange, w:cellMerge) in a property fragment.
 */
export function readPropChangeXml(xml: string, changeName: string): PropChangeRecord | undefined {
  if (!xml.includes(`<${changeName}`)) return undefined
  const els = scan(xml)
  const change = els.find((el) => el.name === changeName)
  if (!change) return undefined
  const holderName = PROP_CHANGE[changeName]
  const old = holderName ? children(els, change).find((c) => c.name === holderName) : undefined
  const date = attrOf(change, 'w:date')
  const dateUtc = attrOf(change, 'w16du:dateUtc')
  const id = attrOf(change, 'w:id')
  const vMerge = attrOf(change, 'w:vMerge')
  const vMergeOrig = attrOf(change, 'w:vMergeOrig')
  return {
    author: attrOf(change, 'w:author') ?? '',
    ...(date ? { date } : {}),
    ...(dateUtc ? { dateUtc } : {}),
    ...(id ? { id } : {}),
    oldXml: old ? xml.slice(old.innerStart, old.innerEnd) : '',
    ...(vMerge ? { vMerge } : {}),
    ...(vMergeOrig ? { vMergeOrig } : {}),
  }
}

/**
 * Resolve one property-change record inside a property fragment (a raw tblPr / trPr /
 * tcPr / tblGrid / tblPrEx / pPr-with-sectPr slice): accept drops the record, reject
 * puts the recorded previous properties back. Records without a previous-properties
 * payload (numberingChange, cellMerge) just drop.
 */
export function resolvePropChangeXml(
  xml: string,
  changeName: string,
  mode: RevisionXmlMode,
): string {
  if (!xml.includes(`<${changeName}`)) return xml
  const els = scan(xml)
  const change = els.find((el) => el.name === changeName)
  if (!change) return xml
  const edits =
    mode === 'accept' || !PROP_CHANGE[changeName]
      ? [remove(change)]
      : revertPropChange(els, xml, change)
  const resolved = applyEdits(xml, edits)
  return changeName === 'w:pPrChange'
    ? resolved
    : resolved.replace(/<w:(rPr|trPr|tcPr|tblPrEx)><\/w:\1>/g, '')
}

export type CellParagraphPropertiesPatch =
  { source: number; mode?: RevisionXmlMode } | 'clear' | null

/** Replay decisions on raw paragraph properties, including those of moved paragraphs. */
export function patchCellParagraphPropertiesXml(
  cellXml: string,
  patches: readonly CellParagraphPropertiesPatch[],
): string {
  const els = scan(cellXml)
  const containers = new Set([0])
  const paragraphs = new Map<number, { el: El; properties?: El }>()
  els.forEach((el, index) => {
    const parent = els[el.parent]
    if (
      (el.name === 'w:customXml' && containers.has(el.parent)) ||
      (el.name === 'w:sdtContent' && parent?.name === 'w:sdt' && containers.has(parent.parent))
    ) {
      containers.add(index)
    } else if (el.name === 'w:p' && containers.has(el.parent)) {
      paragraphs.set(index, { el })
    } else if (el.name === 'w:pPr') {
      const paragraph = paragraphs.get(el.parent)
      if (paragraph) paragraph.properties = el
    }
  })
  const ordered = [...paragraphs.values()]
  const edits: Edit[] = []
  patches.forEach((patch, index) => {
    const target = ordered[index]
    if (!patch || !target) return
    const origin = patch === 'clear' ? target.properties : ordered[patch.source]?.properties
    if (!origin) return
    const properties = cellXml.slice(origin.start, origin.end)
    const mode = patch === 'clear' ? 'accept' : patch.mode
    const text = mode ? resolvePropChangeXml(properties, 'w:pPrChange', mode) : properties
    const start = target.properties?.start ?? target.el.innerStart
    const end = target.properties?.end ?? start
    if (target.el.selfClosing) {
      const open = cellXml.slice(target.el.start, target.el.end - 2)
      edits.push({ start: target.el.start, end: target.el.end, text: `${open}>${text}</w:p>` })
    } else if (text !== cellXml.slice(start, end)) {
      edits.push({ start, end, text })
    }
  })
  return applyEdits(cellXml, edits)
}

/**
 * Drop orphaned move-range markers: an end whose start is gone (the moved
 * paragraph was accepted / rejected, so the wrapper left and the untouched
 * following paragraph keeps the end), and defensively a start whose end is
 * gone. A range pairs by side and w:id (a moveFrom range and a moveTo range
 * that happen to share an id are independent), and an end closes the nearest
 * still-open start of its side, mirroring how the parser closes the ranges it
 * reads. A range with both markers (a still-pending move) is left alone. The
 * final save runs this over the body and every story part because the editor
 * rebuilds edited paragraphs from its model, which does not model the range
 * markers.
 */
export function cleanMoveRangeMarkers(xml: string): { xml: string; removed: number } {
  if (!/<w:move(?:From|To)Range(?:Start|End)[\s/>]/.test(xml)) {
    return { xml, removed: 0 }
  }
  const els = scan(xml)
  const open = new Map<string, El[]>()
  const dropped: El[] = []
  for (const el of els) {
    if (!RANGE_MARKERS.has(el.name)) continue
    const key = rangeKey(el)
    if (el.name.endsWith('Start')) {
      const stack = open.get(key)
      if (stack) stack.push(el)
      else open.set(key, [el])
    } else {
      // an end pairs with the nearest still-open start of the same side and
      // w:id; a shared id across moveFrom / moveTo is two independent ranges
      const start = open.get(key)?.pop()
      if (!start) dropped.push(el)
    }
  }
  for (const stack of open.values()) dropped.push(...stack)
  if (dropped.length === 0) return { xml, removed: 0 }
  return { xml: applyEdits(xml, dropped.map(remove)), removed: dropped.length }
}

/** who wrote one pending tracked change, as the editor's record summary carries it */
export interface TrackedChangeRecord {
  kind: 'ins' | 'del' | 'move' | 'formatting'
  author?: string
  date?: string
  /** the record's own w:id (selective accept addresses the XML record by it) */
  id?: string
}

/**
 * Author/date/id summary of every tracked-change record in a fragment. Passthrough
 * blocks keep their original bytes because their revision constructs (deleted field
 * instructions, unknown content) have no editable model — so their records surface
 * through this summary instead: the editor lists them and accept / reject replays
 * the decision on the block's original bytes with applyRevisionResolutions.
 */
/** the id / author / date tuple that identifies one record across models */
const recordSummaryKey = (
  kind: string,
  rec: { id?: string; author?: string; date?: string },
): string => `${kind}|${rec.id ?? ''}|${rec.author ?? ''}|${rec.date ?? ''}`

/** Structural view of the anchored textbox display models (TextboxDisplay
 *  without importing the types module — it imports from here). */
export interface StoryOwnedBoxLike {
  paras: readonly {
    runs: readonly {
      ins?: { id?: string; author?: string; date?: string }
      del?: { id?: string; author?: string; date?: string }
    }[]
    /** a box table cell: its paragraphs, each already a runs array (HfTableCell.paras) */
    cells?: readonly {
      paras: readonly (readonly {
        ins?: { id?: string; author?: string; date?: string }
        del?: { id?: string; author?: string; date?: string }
      }[])[]
    }[]
  }[]
}

/**
 * Drop the records a block's own textbox display models list and resolve
 * through the story path (the box's runs carry the same ins/del the block
 * XML does). If they stayed in the summary, a decision that leaves the
 * display model — a reject empties the runs' marks — would re-list them as
 * pending protected records, and Accept All could then resolve them on the
 * original bytes: saving the opposite of what the editor shows.
 */
export function dropStoryOwnedRecords(
  records: readonly TrackedChangeRecord[],
  boxes: readonly unknown[] | undefined,
): TrackedChangeRecord[] {
  const typed = boxes as readonly StoryOwnedBoxLike[] | undefined
  if (!typed || typed.length === 0) return [...records]
  const owned = new Set<string>()
  const addRuns = (
    runs: readonly {
      ins?: { id?: string; author?: string; date?: string }
      del?: { id?: string; author?: string; date?: string }
    }[],
  ): void => {
    for (const run of runs) {
      if (run.ins) owned.add(recordSummaryKey('ins', run.ins))
      if (run.del) owned.add(recordSummaryKey('del', run.del))
    }
  }
  for (const box of typed) {
    for (const para of box.paras) {
      addRuns(para.runs)
      for (const cell of para.cells ?? []) for (const runs of cell.paras) addRuns(runs)
    }
  }
  return records.filter(
    (rec) =>
      (rec.kind !== 'ins' && rec.kind !== 'del') || !owned.has(recordSummaryKey(rec.kind, rec)),
  )
}

export function readTrackedChangeRecords(xml: string): TrackedChangeRecord[] {
  if (!possibleRevision.test(xml)) return []
  const out: TrackedChangeRecord[] = []
  for (const el of scan(xml)) {
    const type = typeOf(el)
    if (!type) continue
    const author = attrOf(el, 'w:author')
    const date = attrOf(el, 'w:date')
    const id = attrOf(el, 'w:id')
    out.push({
      kind:
        type === 'insertion'
          ? 'ins'
          : type === 'deletion'
            ? 'del'
            : type === 'move'
              ? 'move'
              : 'formatting',
      ...(author ? { author } : {}),
      ...(date ? { date } : {}),
      ...(id ? { id } : {}),
    })
  }
  return out
}

/**
 * The bytes of a block that was deleted whole, as live text: `w:delText` and
 * `w:delInstrText` become `w:t` and `w:instrText`. A deletion recorded inside
 * the block keeps its own.
 */
export function liveTextOfDeletedBlock(xml: string): string {
  let depth = 0
  return xml.replace(
    /<w:del\b[^>]*>|<\/w:del>|<(\/?)w:del(Text|InstrText)(?=[\s>/])/g,
    (tag, slash: string | undefined, name: string | undefined) => {
      if (name === undefined) {
        if (tag === '</w:del>') depth--
        else if (!tag.endsWith('/>')) depth++
        return tag
      }
      if (depth > 0) return tag
      return name === 'Text' ? `<${slash}w:t` : `<${slash}w:instrText`
    },
  )
}
