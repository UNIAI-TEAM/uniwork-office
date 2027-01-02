import { REDACT_EL } from '@genoffice/docx-engine'

/** the element this editor writes into a run's rPr to carry the label */
export const REDACT_RPR_RE = /<go:redact\b/
const REDACT_LABEL_RE = /<go:redact\b[^>]*\bw:label="([^"]*)"/

export function redactLabelIn(rawRPr: string): string {
  const found = REDACT_LABEL_RE.exec(rawRPr)
  const label = found?.[1] ?? 'private'
  return label
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** 0.75pt solid line, the same weight the docs border UI offers */
export const REDACT_BDR = { val: 'single', sz: 6, color: '6B4FC0' } as const

/** the run properties that carry the mark in the file */
export function redactRPrOf(label: string): string {
  const { val, sz, color } = REDACT_BDR
  const name = label
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
  return `<w:rPr><w:bdr w:val="${val}" w:sz="${sz}" w:color="${color}"/><${REDACT_EL} w:label="${name}"/></w:rPr>`
}
