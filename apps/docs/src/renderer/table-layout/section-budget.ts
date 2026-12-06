import type { SectionInfo, TableModel } from '@genoffice/docx-engine'

/** twips a body table may use: growth bound, text column and paper (resolveTableWidth input) */
export interface TableWidthBudget {
  avail: number
  fit: number
  paper: number
}

export function sectionWidthBudget(
  sections: SectionInfo[] | undefined,
  docxIndex: number | null,
): TableWidthBudget | null {
  return tableLayoutAt(sections)(docxIndex)?.budget ?? null
}

export interface SectionTableLayout {
  rowCapTwips: number | null
  budget: TableWidthBudget | null
}

/** Blocks normally arrive in section order. A rewind starts a new search; on gaps
 * or unusual section ordering keep the first-containing, final-section fallback. */
export function tableLayoutAt(sections: SectionInfo[] | undefined) {
  let first = 0
  let previous = -Infinity
  return (index: number | null): SectionTableLayout | null => {
    if (!sections?.length || index == null) return null
    if (!(previous <= index)) first = 0
    previous = index
    while (first < sections.length && sections[first].lastBlockIndex < index) first++
    let sec: SectionInfo | undefined = sections[first]
    if (sec && !(sec.firstBlockIndex <= index && index <= sec.lastBlockIndex))
      sec = sections.find((s) => s.firstBlockIndex <= index && index <= s.lastBlockIndex)
    sec ??= sections[sections.length - 1]
    const cap = sec.settings.pageHeight - sec.settings.marginTop - sec.settings.marginBottom
    return { rowCapTwips: cap > 0 ? cap : null, budget: widthBudget(sec) }
  }
}

function widthBudget(sec: SectionInfo): TableWidthBudget | null {
  const paper = sec.settings.pageWidth
  const avail = paper - sec.settings.marginLeft
  if (avail <= 0) return null
  const fit = avail - sec.settings.marginRight
  return { avail, fit: fit > 0 ? fit : avail, paper }
}

/** centered tables (w:jc or w:tblpXSpec) spill both margins, so their growth bound is the paper width */
export function budgetAvail(model: TableModel, budget: TableWidthBudget): number {
  return model.align === 'center' || model.floatPos?.xSpec === 'center'
    ? budget.paper
    : budget.avail
}
