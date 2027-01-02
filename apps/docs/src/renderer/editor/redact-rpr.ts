/** the element this editor writes into a run's rPr to carry the label */
export const REDACT_RPR_RE = /<go:redact\b/
const REDACT_LABEL_RE = /<go:redact\b[^>]*\bw:label="([^"]*)"/

/** The text of runs as the model may read it: one `{{label}}` for neighbours under one label. */
export function shownRunsText(
  runs: readonly { text: string; rawRPr?: string | undefined }[],
): string {
  let last: string | null = null
  return runs
    .map(({ text, rawRPr }) => {
      const label = rawRPr && REDACT_RPR_RE.test(rawRPr) ? redactLabelIn(rawRPr) : null
      const again = label !== null && label === last
      last = label
      return label === null ? text : again ? '' : `{{${label}}}`
    })
    .join('')
}

export function redactLabelIn(rawRPr: string): string {
  const found = REDACT_LABEL_RE.exec(rawRPr)
  const label = found?.[1] ?? 'private'
  return label
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}
