/** Read-only reference context shared by F9 and page-specific header/footer display. */
import type { Editor } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import {
  computeListNumberSites,
  paragraphNumberText,
  fieldBookmarksOfXml,
  rewriteSeqResultsXml,
  parseStyleRefInstruction,
  styleRefResult,
  isFieldNumberFormat,
  type Block,
  type HeaderFooter,
  type Run,
  type StyledParagraph,
  type ListItemRef,
} from '@genoffice/docx-engine'
import type { PageLayout } from './goto'
import { pageOfY } from '../pagination-slices'
import { pageFramesFromGaps } from './pagination-gaps'
import {
  formatFieldNumber,
  formatFieldText,
  formatSwitchOf,
  TEXT_FORMAT_SWITCHES,
} from './field-switches'
import { noteMarkText } from '../note-format'

export interface FieldPages {
  at(pos: number, edge?: 'top' | 'bottom'): number | null
  display(index: number): { number: number; text: string } | null
}
export interface ReferenceWords {
  above: string
  below: string
  onPage: (page: string) => string
}
interface Paragraph extends StyledParagraph {
  pos: number
  end: number
  list?: number
}
interface Bookmark {
  pos: number
  end: number
  text: string
  paragraph: Paragraph
  note?: string
}
export interface FieldPlace {
  pos?: number
  page?: number
  story?: 'header' | 'footer'
}

/** Uses the existing measured flow and gap/page geometry; ambiguous column fragments stay unknown. */
export function fieldPagesOf(
  editor: Editor,
  layout: PageLayout | null,
  zoom: number,
): FieldPages | undefined {
  if (!layout?.cuts.length || layout.bodyDoc !== editor.state.doc) return undefined
  const view = editor.view
  const wrap = view.dom.closest<HTMLElement>('.page-wrap')
  const frames = wrap ? pageFramesFromGaps(wrap, zoom, undefined, layout.cuts) : []
  return {
    display: (index) =>
      layout.cuts[index]
        ? { number: layout.cuts[index].pageNo, text: layout.cuts[index].display }
        : null,
    at: (pos, edge) => {
      if (editor.state.doc !== layout.bodyDoc) return null
      try {
        const $pos = view.state.doc.resolve(pos)
        const top = $pos.depth ? $pos.before(1) : pos
        const el = view.nodeDOM(top)
        const block = layout.blocks.find((b) => b.el === el)
        if (!block || block.height <= 0) return null
        const first = pageOfY(layout.slices, block.top)
        // A block ends just before its bottom edge. The positive tolerance for
        // block tops would otherwise count a heading ending at a page break twice.
        const last = Math.max(first, pageOfY(layout.slices, block.top + block.height, -0.5))
        if (layout.cuts[first]?.blank || layout.cuts[last]?.blank) return null
        if (first === last) return first
        if (edge) return edge === 'top' ? first : last
        if (
          !wrap ||
          !frames.length ||
          layout.slices[first].regions?.some((r) => r.columns.length > 1)
        )
          return null
        const rect = view.coordsAtPos(pos)
        const y = ((rect.top + rect.bottom) / 2 - wrap.getBoundingClientRect().top) / zoom
        let page = 0
        for (let i = 1; i < frames.length; i++) if (frames[i].top <= y) page = i
        return page >= first && page <= last ? page : null
      } catch {
        return null
      }
    },
  }
}

const textOf = (node: PmNode, excludeRef?: string): string => {
  let text = ''
  node.descendants((child) => {
    if (
      child.isText &&
      !child.marks.some(
        (m) => m.type.name === 'del' || (m.type.name === 'refField' && m.attrs.name === excludeRef),
      )
    )
      text += child.text
    else if (child.type.name === 'hardBreak') text += '\n'
    return true
  })
  return text
}
const same = (a: string | null | undefined, b: string | null) =>
  !!a && a.toLowerCase() === b?.toLowerCase()
const namesOf = (node: PmNode) =>
  [...(node.attrs.bookmarks ?? []), ...(node.attrs.hiddenBookmarks ?? [])] as string[]

export function fieldContextOf(
  editor: Editor,
  blocks: readonly Block[] = [],
  pages?: FieldPages,
  words?: ReferenceWords,
) {
  const doc = editor.state.doc
  const storage = editor.storage.listNumbering
  const refs: ListItemRef[] = []
  const listIndexByPos = new Map<number, number>()
  doc.descendants((node, pos) => {
    if (node.type.name !== 'docListItem') return true
    refs.push({
      numId: node.attrs.numId,
      ilvl: Number(node.attrs.ilvl) || 0,
      ...(node.attrs.paraMarkDel || node.attrs.blockRevision?.kind === 'del'
        ? { deleted: true }
        : {}),
    })
    listIndexByPos.set(pos, refs.length - 1)
    return false
  })
  const sites = computeListNumberSites(refs, storage?.defs ?? new Map())
  const byIndex = new Map(blocks.map((b) => [b.docxIndex, b]))
  const paragraphs: Paragraph[] = []
  const bookmarks = new Map<string, Bookmark>()
  const notes = new Map<string, { text: string; pos: number }>()
  doc.descendants((node, pos) => {
    if (node.type.name === 'docNoteRef')
      notes.set(`${node.attrs.kind}:${node.attrs.id}`, {
        pos,
        text:
          node.attrs.mark ?? noteMarkText(node.attrs.kind, Number(node.attrs.num), node.attrs.fmt),
      })
  })
  const record = (node: PmNode, pos: number, xml?: string, unmappedBookmarks = false) => {
    const styleId = node.attrs.styleId as string | null
    const style = styleId ? storage?.styles?.get(styleId) : undefined
    const list = listIndexByPos.get(pos)
    const site = list === undefined ? undefined : sites[list]
    const opaque = node.type.name === 'docProtected'
    const source =
      xml && (opaque || xml.includes('<w:bookmarkStart')) ? fieldBookmarksOfXml(xml) : null
    const paragraph: Paragraph = {
      pos,
      end: pos + node.nodeSize - 1,
      styleId,
      styleName: style?.name,
      headingLevel:
        style?.headingLevel ??
        (node.type.name === 'docHeading' && !node.attrs.outlineOnly
          ? Number(node.attrs.level)
          : null),
      text: opaque ? (source?.text ?? '') : textOf(node),
      marker: site?.text,
      number: site?.number,
      ...(list !== undefined ? { list } : {}),
      unknown: opaque || !!node.attrs.paraMarkDel || node.attrs.blockRevision?.kind === 'del',
    }
    paragraphs.push(paragraph)
    const fileMarks = new Map(source?.bookmarks.map((m) => [m.name, m]) ?? [])
    const names = new Set(unmappedBookmarks ? [] : [...namesOf(node), ...fileMarks.keys()])
    for (const name of names) {
      const saved = fileMarks.get(name)
      if (saved?.note) {
        const note = notes.get(`${saved.note.kind}:${saved.note.id}`)
        if (note)
          bookmarks.set(name.toLowerCase(), {
            pos: note.pos,
            end: note.pos + 1,
            text: note.text,
            note: note.text,
            paragraph,
          })
        continue
      }
      if (opaque && (!source || /<w:(?:sdt|drawing|pict|object|del|moveFrom)\b/.test(xml!)))
        continue
      // A partial original range is reliable while its visible text still matches.
      // An edited paragraph-level bookmark still names its live paragraph.
      const whole = saved && saved.from === 0 && saved.to === source!.text.length
      if (saved && !whole && !opaque && source!.text !== paragraph.text) continue
      if (!saved && xml?.includes('<w:bookmarkStart')) continue // an unclosed/cross-block range
      const offset = saved && !whole ? saved.from : 0
      const value = saved && (!whole || opaque) ? saved.text : textOf(node, name)
      const from = pos + (opaque ? 0 : 1 + offset)
      bookmarks.set(name.toLowerCase(), {
        pos: from,
        end: whole || !saved ? paragraph.end : from + value.length,
        text: value,
        paragraph,
      })
    }
  }
  doc.forEach((top, pos) => {
    const source = byIndex.get(top.attrs.docxIndex)
    let xml = (top.attrs.genXml as string | undefined) ?? source?.originalXml
    if (xml && top.attrs.seqRenumber) xml = rewriteSeqResultsXml(xml, top.attrs.seqRenumber.results)
    if (top.isTextblock || top.type.name === 'docProtected') record(top, pos, xml ?? undefined)
    else
      top.descendants((node, offset) => {
        // Imported tables expose bookmark names but do not map their original
        // character ranges to live cell paragraphs. Do not invent a whole-cell target.
        if (node.isTextblock) record(node, pos + 1 + offset, undefined, !!source?.originalXml)
        return !node.isTextblock
      })
  })
  const containing = (pos: number | undefined) =>
    pos === undefined ? undefined : paragraphs.find((p) => p.pos <= pos && pos <= p.end)
  const location = (target: Bookmark | Paragraph, place: FieldPlace): string | null => {
    if (!words) return null
    if (place.pos !== undefined) return target.pos < place.pos ? words.above : words.below
    if (place.page === undefined || !pages) return null
    const targetPage = pages.at(target.pos)
    return targetPage === null
      ? null
      : targetPage < place.page || (targetPage === place.page && place.story === 'footer')
        ? words.above
        : words.below
  }
  const paragraphsByStyle = new Map<number | string, Paragraph[]>()
  const value = (instr: string, place: FieldPlace = {}): string | null => {
    const style = parseStyleRefInstruction(instr)
    if (style) {
      const matches = (p: Paragraph) =>
        style.level !== null
          ? p.headingLevel === style.level
          : same(p.styleId, style.style) || same(p.styleName, style.style)
      const key = style.level ?? (style.style ?? '').toLowerCase()
      let choices = paragraphsByStyle.get(key)
      if (!choices) {
        choices = paragraphs.filter(matches)
        // Only styles actually present in this document occupy a cache entry.
        if (choices.length) paragraphsByStyle.set(key, choices)
      }
      let found: Paragraph | undefined
      if (place.story) {
        if (!pages || place.page === undefined) return null
        const ranges = choices.map((p) => ({
          p,
          first: pages.at(p.pos, 'top'),
          last: pages.at(p.pos, 'bottom'),
        }))
        // An unlocated matching paragraph could be the page's real first/last match.
        if (ranges.some((r) => r.first === null || r.last === null)) return null
        const own = ranges.filter((r) => r.first! <= place.page! && r.last! >= place.page!)
        found =
          (style.lastOnPage ? own.at(-1) : own[0])?.p ??
          ranges.filter((r) => r.last! < place.page!).at(-1)?.p ??
          ranges.find((r) => r.first! > place.page!)?.p
      } else {
        if (place.pos === undefined || Number.isNaN(place.pos)) return null
        // Field at a heading's own start still sees the preceding match.
        let lo = 0
        let hi = choices.length
        while (lo < hi) {
          const mid = lo + Math.floor((hi - lo) / 2)
          if (choices[mid].pos < place.pos) lo = mid + 1
          else hi = mid
        }
        found = choices[Math.max(0, lo - 1)]
      }
      if (!found || found.unknown) return null
      const where = location(found, place)
      const result = styleRefResult(style, [found], where === words?.above ? 1 : 0, {
        words,
        numberOf: (p, context, bare) => {
          const item = p as Paragraph
          if (item.list === undefined || (context === 'relative' && place.pos === undefined))
            return null
          return paragraphNumberText(sites, item.list, context, {
            from: containing(place.pos)?.list,
            bare,
          })
        },
      })
      return result === null ? null : formatFieldText(instr, result)
    }
    const head = /^\s*(REF|PAGEREF|NOTEREF)\s+(?:"([^"]+)"|([^\s\\]+))/i.exec(instr)
    if (!head) return null
    const target = bookmarks.get((head[2] ?? head[3]).toLowerCase())
    if (!target) return null
    const kind = head[1].toUpperCase()
    const switches = instr.slice(head[0].length)
    // Only switches with an implemented meaning are consumed; unknown values keep their cache.
    const rest = switches
      .replace(/\\[hpnrw]\b|\\d\s+(?:"[^"]*"|[^\s\\]+)|\\\*\s+(?:"[^"]*"|[^\s\\]+)/gi, '')
      .trim()
    if (rest) return null
    const format = formatSwitchOf(instr)
    const textFormat = !format || TEXT_FORMAT_SWITCHES.some((s) => same(s, format))
    if (kind === 'PAGEREF') {
      if (!pages || /\\[nrwd]\b/i.test(switches)) return null
      const page = pages.at(target.pos)
      const shown = page === null ? null : pages.display(page)
      if (!shown) return null
      if (/\\p\b/i.test(switches)) {
        const here = place.page ?? (place.pos === undefined ? null : pages.at(place.pos))
        if (!words || here === null || !textFormat) return null
        return (
          formatFieldText(
            instr,
            here === page ? (location(target, place) ?? '') : words.onPage(shown.text),
          ) || null
        )
      }
      if (!textFormat && !isFieldNumberFormat(format!)) return null
      return format && isFieldNumberFormat(format)
        ? formatFieldNumber(instr, shown.number)
        : formatFieldText(instr, shown.text)
    }
    if (!textFormat) return null
    if (kind === 'NOTEREF') {
      if (!target.note || /\\[nrwd]\b/i.test(switches)) return null
      const suffix = /\\p\b/i.test(switches) ? location(target, place) : ''
      return suffix === null
        ? null
        : formatFieldText(instr, target.note + (suffix ? ` ${suffix}` : ''))
    }
    const context = /\\w\b/i.test(switches)
      ? 'full'
      : /\\r\b/i.test(switches)
        ? 'relative'
        : /\\n\b/i.test(switches)
          ? 'none'
          : null
    let result = target.text
    if (context) {
      if (
        target.paragraph.list === undefined ||
        (context === 'relative' && place.pos === undefined)
      )
        return null
      const sep = /\\d\s+(?:"([^"]*)"|([^\s\\]+))/i.exec(switches)
      const number = paragraphNumberText(sites, target.paragraph.list, context, {
        from: containing(place.pos)?.list,
        separator: sep ? (sep[1] ?? sep[2]) : undefined,
      })
      if (number === null) return null
      result = number
    } else if (/\\d\b/i.test(switches)) return null
    if (/\\p\b/i.test(switches)) {
      const where = location(target, place)
      if (!where) return null
      result = context ? `${result} ${where}` : where
    }
    return formatFieldText(instr, result)
  }
  return { value, paragraphs }
}

const hfReferenceInstruction = (run: Run): string | undefined =>
  run.instrField ?? run.refInstr ?? (run.refField ? `REF ${run.refField}` : undefined)
const hfReferencePara = (p: NonNullable<HeaderFooter['paras']>[number]) =>
  !p.preserveXml && !p.box && !p.boxAnchored && !p.cells?.some((c) => c.locked)
/** Plain strips never need a body-wide reference context. */
export function hasHfReferences(value: HeaderFooter | null): boolean {
  return !!value?.paras?.some(
    (p) =>
      hfReferencePara(p) &&
      [p.runs, ...(p.cells?.flatMap((c) => c.paras) ?? [])].some((runs) =>
        runs.some(
          (run) =>
            !run.fldLock &&
            !run.fldBeginXml &&
            !run.zoteroFieldPart &&
            !run.del &&
            /^\s*(STYLEREF|REF|PAGEREF|NOTEREF)\b/i.test(hfReferenceInstruction(run) ?? ''),
        ),
      ),
  )
}

/** Page paint uses a copy; authored header/footer caches and ownership are not mutated. */
export function displayHfReferences(
  value: HeaderFooter | null,
  context: ReturnType<typeof fieldContextOf>,
  place: FieldPlace,
): HeaderFooter | null {
  if (!value?.paras) return value
  const rewrite = (runs: Run[]): Run[] => {
    const out: Run[] = []
    for (let i = 0; i < runs.length;) {
      const first = runs[i]
      const instr = hfReferenceInstruction(first)
      let end = i + 1
      if (instr && !first.fldBeginXml && !first.zoteroFieldPart && !first.del)
        while (
          end < runs.length &&
          hfReferenceInstruction(runs[end]) === instr &&
          runs[end].fldLock === first.fldLock &&
          !runs[end].fldBeginXml &&
          !runs[end].zoteroFieldPart &&
          !runs[end].del
        )
          end++
      const next =
        instr && !first.fldLock && !first.fldBeginXml && !first.zoteroFieldPart && !first.del
          ? context.value(instr, place)
          : null
      if (
        next === null ||
        next ===
          runs
            .slice(i, end)
            .map((r) => r.text)
            .join('')
      )
        out.push(...runs.slice(i, end))
      else
        out.push(
          { ...first, text: next },
          ...runs.slice(i + 1, end).map((r) => ({ ...r, text: '' })),
        )
      i = end
    }
    return out
  }
  return {
    ...value,
    paras: value.paras.map((p) =>
      !hfReferencePara(p)
        ? p
        : {
            ...p,
            runs: rewrite(p.runs),
            ...(p.cells
              ? { cells: p.cells.map((c) => ({ ...c, paras: c.paras.map(rewrite) })) }
              : {}),
          },
    ),
  }
}
