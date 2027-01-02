/** Explicit field refresh in the active story, using ordinary permission-checked steps. */
import type { Editor } from '@tiptap/core'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import type { Node as PmNode } from '@tiptap/pm/model'
import {
  SeqCounter,
  parseSeqInstruction,
  parseStyleRefInstruction,
  styleRefResult,
  seqFieldsOfXml,
  numberingEventsOfXml,
  rewriteSeqResultsXml,
  computeListMarkerInfos,
  type Block,
  type FieldDisplay,
  type StyledParagraph,
  type ListItemRef,
} from '@genoffice/docx-engine'
import { collectFields, isFieldLocked, type FieldRange } from './field-codes'
import { permRegionsAllow } from './perm-regions'
import { formatFieldText, formatSwitch } from './field-switches'
import { pmDocToSavePlan, type PmNode as JsonNode } from './convert'

export interface SeqRenumber {
  results: Array<string | null>
  left: string | null
}
type Field = {
  instr: string
  result: string
  locked: boolean
  pos?: number
  write?: (value: string) => void
}
type Event = { paragraph: StyledParagraph } | { field: Field; before: number }

/** Unknown story wrappers and tracked/locked content are observed, never rewritten. */
const plainCaption = (xml: string, node: PmNode): boolean =>
  /^<w:p[\s>]/.test(xml) &&
  (node.attrs.fieldDisplay as FieldDisplay | null)?.kind === 'text' &&
  !/<w:(?:sdt|txbxContent|drawing|pict|object|ins|del|moveFrom|moveTo|pPrChange|rPrChange)\b/.test(
    xml,
  ) &&
  !node.attrs.revisionResolutions &&
  !node.attrs.blockRevision

export function planStoryNumbering(
  tr: Transaction,
  editor: Editor,
  blocks: readonly Block[] = [],
  options: {
    seqOnly?: boolean
    keepDirty?: boolean
    onComputed?: () => void
    referenceValue?: (instr: string, pos: number) => string | null
  } = {},
): number {
  if (editor.isDestroyed || !editor.isEditable) return 0
  const doc = tr.doc
  const byIndex = new Map(blocks.map((b) => [b.docxIndex, b]))
  const storage = editor.storage.listNumbering
  const refs: ListItemRef[] = []
  const listPositions: number[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'docListItem') return true
    refs.push({
      numId: node.attrs.numId,
      ilvl: Number(node.attrs.ilvl) || 0,
      ...(node.attrs.paraMarkDel || node.attrs.blockRevision?.kind === 'del'
        ? { deleted: true }
        : {}),
    })
    listPositions.push(pos)
    return false
  })
  const markers = new Map(
    computeListMarkerInfos(refs, storage?.defs ?? new Map()).map((m, i) => [listPositions[i], m]),
  )
  const paragraphs: StyledParagraph[] = []
  const events: Event[] = []
  const jobs: Array<{ pos: number; apply: (candidate: Transaction) => void; count: number }> = []
  const fields = collectFields(doc)
  const uncertain = new Set<string>()
  const levels = new Map<string, number>()
  for (const [id, style] of storage?.styles ?? [])
    if (style.headingLevel) levels.set(id, style.headingLevel)
  const addParagraph = (node: PmNode, pos: number) => {
    const styleId = node.attrs.styleId as string | null
    const style = styleId ? storage?.styles?.get(styleId) : undefined
    const headingLevel =
      style?.headingLevel ??
      (node.type.name === 'docHeading' && !node.attrs.outlineOnly ? Number(node.attrs.level) : null)
    const marker = markers.get(pos)
    const paragraph: StyledParagraph = {
      styleId,
      styleName: style?.name,
      headingLevel,
      text: node.textContent,
      marker: marker?.text,
      // Only a single-level numeric marker has an unambiguous bare number here.
      number:
        marker?.value !== undefined && !/[0-9]+[.-][0-9]+/.test(marker.text)
          ? String(marker.value)
          : null,
      unknown: !!marker && /[0-9]+[.-][0-9]+/.test(marker.text),
    }
    paragraphs.push(paragraph)
    events.push({ paragraph })
  }
  const addMark = (range: FieldRange) => {
    if (range.mark.attrs.codeEdit || range.mark.attrs.beginXml || range.mark.attrs.fieldPart) return
    const node = doc.nodeAt(range.from)
    if (!node || node.marks.some((m) => m.type.name === 'del')) return
    events.push({
      before: paragraphs.length,
      field: {
        instr: range.instr,
        pos: range.from,
        result: doc.textBetween(range.from, range.to, ''),
        locked: isFieldLocked(range.mark),
        write: (value) => {
          const result = doc.textBetween(range.from, range.to, '')
          if (value === result && (options.keepDirty || !range.mark.attrs.dirty)) return
          jobs.push({
            pos: range.from,
            count: 1,
            apply: (candidate) => {
              const mark = range.mark.type.create({
                ...range.mark.attrs,
                dirty: options.keepDirty ? true : false,
              })
              if (value === result) candidate.addMark(range.from, range.to, mark)
              else
                candidate.replaceWith(
                  range.from,
                  range.to,
                  doc.type.schema.text(
                    value || ' ',
                    node.marks.map((m) => (m.type === range.mark.type ? mark : m)),
                  ),
                )
            },
          })
        },
      },
    })
  }
  doc.forEach((top, pos) => {
    if (top.type.name === 'docProtected') {
      const source = byIndex.get(top.attrs.docxIndex)
      const base = String(top.attrs.genXml ?? source?.originalXml ?? '')
      const earlier = top.attrs.seqRenumber as SeqRenumber | null
      const xml = earlier ? rewriteSeqResultsXml(base, earlier.results) : base
      const found = seqFieldsOfXml(xml)
      const results: Array<string | null> = earlier ? [...earlier.results] : found.map(() => null)
      const writable = plainCaption(xml, top)
      let count = 0
      const job = {
        pos,
        count: 0,
        apply: (candidate: Transaction) => {
          const next = rewriteSeqResultsXml(base, results)
          const display = top.attrs.fieldDisplay as FieldDisplay | null
          // as the display has it: the hyphen of "Figure 2-1" is an element, not text
          const textOf = (part: string) =>
            [
              ...part.matchAll(
                /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(noBreakHyphen|softHyphen)\s*\/>/g,
              ),
            ]
              .map((m) => (m[2] ? (m[2] === 'noBreakHyphen' ? '\u2011' : '\u00ad') : m[1]))
              .join('')
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
              .replace(/&amp;/g, '&')
          const edits = found.flatMap((field, i) =>
            results[i] !== null && results[i] !== field.result && field.spans.length
              ? [
                  {
                    at: textOf(xml.slice(0, field.spans[0][0])).length,
                    from: field.result,
                    to: results[i]!,
                  },
                ]
              : [],
          )
          const fieldDisplay = renumberedDisplay(display, edits)
          if (!fieldDisplay) return
          candidate.setNodeMarkup(pos, undefined, {
            ...top.attrs,
            ...(source
              ? { seqRenumber: { results, left: fieldDisplay?.left ?? null } }
              : { genXml: next }),
            fieldDisplay,
          })
        },
      }
      for (const event of numberingEventsOfXml(xml, levels)) {
        if (event.kind === 'paragraph') {
          const paragraph: StyledParagraph = {
            styleId: event.styleId,
            styleName: storage?.styles?.get(event.styleId)?.name,
            headingLevel: event.level,
            text: '',
            unknown: true,
          }
          paragraphs.push(paragraph)
          events.push({ paragraph })
          continue
        }
        const field = event.field
        events.push({
          before: paragraphs.length,
          field: {
            instr: field.instr,
            pos,
            result: field.result,
            locked: field.locked,
            write: (value) => {
              if (
                !writable ||
                field.spans.length === 0 ||
                (value === field.result && !field.dirtyAttr)
              )
                return
              results[event.index] = value
              if (count++ === 0) jobs.push(job)
              job.count = count
            },
          },
        })
      }
      return
    }
    if (top.type.name === 'docTable' && byIndex.get(top.attrs.docxIndex)?.originalXml) {
      // Imported table fields may remain only in the table's original bytes. Read
      // the actual save plan, so a removed row or an edited cell is not counted from
      // a stale source snapshot. This is observation, not authority to rewrite XML.
      const plan = pmDocToSavePlan({ type: 'doc', content: [top.toJSON() as JsonNode] }, [
        ...blocks,
      ])
      const xml = plan.saveBlocks
        .map((block) =>
          block.kind === 'xml'
            ? block.xml
            : block.kind === 'original'
              ? (byIndex.get(block.docxIndex)?.originalXml ?? '')
              : '',
        )
        .join('')
      const raw = seqFieldsOfXml(xml)
      const visible = fields.filter(
        (f) => f.from > pos && f.to < pos + top.nodeSize && /^\s*(SEQ|STYLEREF)\b/i.test(f.instr),
      )
      if (raw.length && visible.length === 0) {
        for (const event of numberingEventsOfXml(xml, levels)) {
          if (event.kind === 'paragraph') {
            const paragraph: StyledParagraph = {
              styleId: event.styleId,
              headingLevel: event.level,
              text: '',
              unknown: true,
            }
            paragraphs.push(paragraph)
            events.push({ paragraph })
          } else
            events.push({
              before: paragraphs.length,
              field: {
                instr: event.field.instr,
                result: event.field.result,
                locked: true,
              },
            })
        }
        return
      }
      // A mixture of opaque and live numbering fields cannot be paired reliably.
      if (raw.length > visible.length)
        for (const f of raw) {
          const seq = parseSeqInstruction(f.instr)
          if (seq) uncertain.add(seq.id)
        }
    }
    const inner: Array<{ pos: number; run: () => void }> = []
    if (top.isTextblock) inner.push({ pos, run: () => addParagraph(top, pos) })
    else
      top.descendants((node, offset) => {
        if (node.isTextblock)
          inner.push({ pos: pos + 1 + offset, run: () => addParagraph(node, pos + 1 + offset) })
        return !node.isTextblock
      })
    for (const field of fields)
      if (field.from > pos && field.to < pos + top.nodeSize)
        inner.push({ pos: field.from, run: () => addMark(field) })
    inner.sort((a, b) => a.pos - b.pos).forEach((item) => item.run())
  })
  const unsupported = new Set<string>()
  const counter = new SeqCounter()
  for (const event of events) {
    if ('paragraph' in event) {
      if (event.paragraph.headingLevel) counter.heading(event.paragraph.headingLevel)
      continue
    }
    const { field, before } = event
    const seq = parseSeqInstruction(field.instr)
    let text: string | null = null
    if (seq) {
      if (seq.unsupported) unsupported.add(seq.id)
      else if (seq.restart !== null) unsupported.delete(seq.id)
      if (!unsupported.has(seq.id) && !uncertain.has(seq.id)) text = counter.next(seq).text
    } else if (!seq && !options.seqOnly) {
      const ref = parseStyleRefInstruction(field.instr)
      if (ref) {
        if (options.referenceValue && field.pos !== undefined)
          text = options.referenceValue(field.instr, field.pos)
        else {
          text = styleRefResult(ref, paragraphs, before)
          if (text !== null && ref.textCase)
            text = formatFieldText(formatSwitch(ref.textCase), text)
        }
      }
    }
    if (text !== null && !field.locked) {
      options.onComputed?.()
      field.write?.(text)
    }
  }
  let changed = 0
  // Work from the end: every candidate uses the current document, and denied fields do not
  // prevent a separate permitted region from refreshing. No normalization/bypass metadata.
  for (const job of jobs.sort((a, b) => b.pos - a.pos)) {
    const candidate = EditorState.create({ doc: tr.doc, schema: tr.doc.type.schema }).tr
    job.apply(candidate)
    if (!candidate.docChanged) continue
    if (editor.storage.permRegions?.enabled && !permRegionsAllow(candidate)) continue
    for (const step of candidate.steps) tr.step(step)
    changed += job.count
  }
  return changed
}

export function updateStoryNumbering(
  editor: Editor,
  blocks: readonly Block[] = [],
  options: {
    seqOnly?: boolean
    referenceValue?: (instr: string, pos: number) => string | null
  } = {},
): number {
  const before = editor.state.doc
  const tr = editor.state.tr
  const count = planStoryNumbering(tr, editor, blocks, options)
  if (tr.docChanged) editor.view.dispatch(tr)
  return editor.state.doc === before ? 0 : count
}

/** the display with the numbers replaced; null when a number is not where the XML has it */
function renumberedDisplay(
  display: FieldDisplay | null | undefined,
  edits: Array<{ at: number; from: string; to: string }>,
): FieldDisplay | null {
  if (!display || display.kind !== 'text' || typeof display.left !== 'string') return null
  let left = display.left
  let runs = display.runs
  let shift = 0
  for (const edit of edits) {
    const at = edit.at + shift
    if (left.slice(at, at + edit.from.length) !== edit.from) return null
    if (runs && runs.map((r) => r.text).join('') === left) {
      let start = 0
      const i = runs.findIndex((r) => {
        const inside = at >= start && at + edit.from.length <= start + r.text.length
        if (!inside) start += r.text.length
        return inside
      })
      runs =
        i < 0
          ? undefined
          : runs.map((r, n) =>
              n === i
                ? {
                    ...r,
                    text:
                      r.text.slice(0, at - start) +
                      edit.to +
                      r.text.slice(at - start + edit.from.length),
                  }
                : r,
            )
    } else runs = undefined
    left = left.slice(0, at) + edit.to + left.slice(at + edit.from.length)
    shift += edit.to.length - edit.from.length
  }
  const next: FieldDisplay = { ...display, left }
  if (runs) next.runs = runs
  else delete next.runs
  return next
}
