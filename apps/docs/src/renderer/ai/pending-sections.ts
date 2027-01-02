import type { Editor } from '@tiptap/core'
import type { Node as PmDocNode } from '@tiptap/pm/model'
import type { SectionInfo } from '@genoffice/docx-engine'
import { markDocSeen } from './tools'
import { indexSectionEnds } from '../section-boundaries'

/** An unsaved break belongs to the section it ends. Advance only after visiting its block. */
function afterGeneratedBlock(sections: SectionInfo[], owner: number, node: PmDocNode): number {
  const xml = node.attrs.genXml
  const section = sections[owner]
  return section?.pendingBreak &&
    typeof xml === 'string' &&
    xml.includes('<w:sectPr') &&
    xml.includes(section.sectPrXml)
    ? Math.min(owner + 1, sections.length - 1)
    : owner
}

/**
 * The section of top-level block `upto` (the child count: of the last one), walked
 * from the top. Reports every block passed.
 */
function walkSections(
  pmDoc: PmDocNode,
  sections: SectionInfo[],
  upto: number,
  visit?: (index: number, owner: number) => void,
): number {
  const ownerOf = indexSectionEnds(sections)
  let owner = 0
  // the halves of a split paragraph share its docxIndex: past an unsaved break they are the next section's
  let floor = 0
  for (let i = 0; i < pmDoc.childCount && i <= upto; i++) {
    const node = pmDoc.child(i)
    const index = node.attrs.docxIndex
    if (index != null) {
      const found = ownerOf(index)
      owner = Math.max(found < 0 ? sections.length - 1 : found, floor)
    }
    visit?.(i, owner)
    if (index != null || i === upto) continue
    const next = afterGeneratedBlock(sections, owner, node)
    if (next !== owner) floor = owner = next
  }
  return owner
}

/** Locate one block by its closest original predecessor and the unsaved breaks in between. */
export function sectionIndexAtBlock(
  pmDoc: PmDocNode,
  sections: SectionInfo[],
  topIndex: number,
): number {
  if (sections.length <= 1) return 0
  // where a break sits among blocks of one docxIndex only the walk from the top tells
  if (sections.some((s) => s.pendingBreak)) return walkSections(pmDoc, sections, topIndex)
  let i = Math.min(topIndex, pmDoc.childCount - 1)
  while (i >= 0 && pmDoc.child(i).attrs.docxIndex == null) i--
  if (i < 0) return 0
  const found = indexSectionEnds(sections)(pmDoc.child(i).attrs.docxIndex)
  return found < 0 ? sections.length - 1 : found
}

/** Enumerate all ranges on one forward walk. Newly typed/pasted blocks have no saved index. */
export function sectionBlockRanges(pmDoc: PmDocNode, sections: SectionInfo[]) {
  const ranges = sections.map(() => ({ first: -1, last: -1 }))
  if (!ranges.length) return ranges
  if (ranges.length === 1) return [{ first: pmDoc.childCount ? 0 : -1, last: pmDoc.childCount - 1 }]
  walkSections(pmDoc, sections, pmDoc.childCount, (i, owner) => {
    const range = ranges[owner]!
    if (range.first < 0) range.first = i
    range.last = i
  })
  return ranges
}

/**
 * Rewrite the sectPr of an unsaved section break in place (the generated
 * paragraph's genXml). Copies of one sectPr can sit in several break
 * paragraphs, so the paragraph is matched by the section it closes, not by
 * its XML alone. False when the paragraph is gone.
 */
export function patchPendingSectPr(
  editor: Editor,
  sections: SectionInfo[],
  index: number,
  nextXml: string,
): boolean {
  if (!rewritePendingGenXml(editor, sections, index, nextXml)) return false
  markDocSeen(editor)
  return true
}

function rewritePendingGenXml(
  editor: Editor,
  sections: SectionInfo[],
  index: number,
  nextXml: string,
): boolean {
  const sec = sections[index]
  if (!sec?.pendingBreak) return false
  const pmDoc = editor.state.doc
  let pos = 0
  for (let i = 0; i < pmDoc.childCount; i++) {
    const node = pmDoc.child(i)
    const genXml = node.attrs.genXml
    if (
      node.type.name === 'docProtected' &&
      typeof genXml === 'string' &&
      genXml.includes(sec.sectPrXml) &&
      sectionIndexAtBlock(pmDoc, sections, i) === index
    ) {
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          genXml: genXml.replace(sec.sectPrXml, nextXml),
        }),
      )
      return true
    }
    pos += node.nodeSize
  }
  return false
}

/**
 * The section a break inserted after top-level block `afterBlock` closes: it
 * owns the owner's blocks up to the break (by docxIndex), the owner keeps the
 * rest. Modelled until a save re-reads the file.
 */
export function pendingSectionAt(
  pmDoc: PmDocNode,
  owner: SectionInfo,
  afterBlock: number,
  sectPrXml: string,
): SectionInfo {
  let lastDocx: number | null = null
  for (let i = Math.min(afterBlock, pmDoc.childCount - 1); i >= 0; i--) {
    const di = pmDoc.child(i).attrs?.docxIndex as number | null | undefined
    if (di !== null && di !== undefined) {
      lastDocx = di
      break
    }
  }
  return {
    ...owner,
    pendingBreak: true,
    sectPrXml,
    lastBlockIndex: lastDocx ?? owner.firstBlockIndex - 1,
  }
}

/**
 * A Layout-tab edit on sections behind unsaved breaks: the save's dirty list
 * rewrites parsed break paragraphs only, so these are written into the
 * generated paragraph now. Returns the list with the sectPr each now holds.
 */
export function rewritePendingSectPrs(
  editor: Editor,
  sections: SectionInfo[],
  xmlOf: (sec: SectionInfo, index: number) => string | null,
): SectionInfo[] {
  const next = [...sections]
  sections.forEach((sec, i) => {
    if (!sec.pendingBreak) return
    const xml = xmlOf(sec, i)
    if (xml && xml !== sec.sectPrXml && rewritePendingGenXml(editor, next, i, xml))
      next[i] = { ...sec, sectPrXml: xml }
  })
  return next
}

/** an unsaved break in the document: the original blocks around it and its paragraph */
interface PageBreakPlace {
  after: number
  before: number
  xml: string
}

/**
 * The pending sections whose break is still in the document. Breaks and sections both
 * run in document order, so each break takes one section without crossing another:
 * as many as can be, then as many as can by their own sectPr (the model can trail a
 * patch), then the earliest.
 */
function standingBreaks(sections: SectionInfo[], breaks: PageBreakPlace[]): Set<number> {
  const pending = sections.flatMap((s, i) => (s.pendingBreak ? [i] : []))
  // one matched break outweighs every sectPr match together
  const one = breaks.length + 1
  const score = Array.from({ length: breaks.length + 1 }, () =>
    new Array<number>(pending.length + 1).fill(0),
  )
  const matched = (b: number, p: number): number => {
    const { after, before, xml } = breaks[b]!
    const { lastBlockIndex: end, sectPrXml } = sections[pending[p]!]!
    // a break between the halves of a split paragraph has one docxIndex on both sides
    const closes = before > after ? after <= end && before > end : after === end
    if (!closes) return -1
    return score[b + 1]![p + 1]! + one + (xml.includes(sectPrXml) ? 1 : 0)
  }
  for (let b = breaks.length - 1; b >= 0; b--)
    for (let p = pending.length - 1; p >= 0; p--)
      score[b]![p] = Math.max(matched(b, p), score[b + 1]![p]!, score[b]![p + 1]!)
  const standing = new Set<number>()
  for (let b = 0, p = 0; b < breaks.length && p < pending.length;) {
    if (matched(b, p) === score[b]![p]) {
      standing.add(pending[p]!)
      b++
      p++
    } else if (score[b]![p + 1] === score[b]![p]) p++
    else b++
  }
  return standing
}

/**
 * The model without the unsaved sections whose break paragraph left the
 * document (undo, deletion); the next section takes their blocks back. Breaks
 * are counted by position, not by sectPr text: the model can trail a patch.
 * Null when every modelled break is still there.
 */
export function dropRemovedPendingSections(
  pmDoc: PmDocNode,
  sections: SectionInfo[],
): { sections: SectionInfo[]; dropped: number[] } | null {
  if (!sections.some((s) => s.pendingBreak)) return null
  const breaks: PageBreakPlace[] = []
  let lastDocx = -1
  pmDoc.forEach((node) => {
    const di = node.attrs?.docxIndex as number | null | undefined
    if (di !== null && di !== undefined) {
      for (const b of breaks) if (b.before === Infinity) b.before = di
      lastDocx = di
      return
    }
    const genXml = node.attrs?.genXml
    if (typeof genXml === 'string' && genXml.includes('<w:sectPr'))
      breaks.push({ after: lastDocx, before: Infinity, xml: genXml })
  })
  const standing = standingBreaks(sections, breaks)
  const out: SectionInfo[] = []
  const dropped: number[] = []
  let carry: Pick<SectionInfo, 'firstBlockIndex' | 'startType'> | null = null
  sections.forEach((s, i) => {
    if (s.pendingBreak && !standing.has(i)) {
      dropped.push(i)
      carry ??= { firstBlockIndex: s.firstBlockIndex, startType: s.startType }
      return
    }
    out.push(carry ? { ...s, ...carry } : s)
    carry = null
  })
  return dropped.length > 0 ? { sections: out, dropped } : null
}
