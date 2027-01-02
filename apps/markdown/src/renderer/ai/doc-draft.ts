/**
 * The long-form writer both AI panels run behind `write_document`: one tool-less request whose
 * reply is the markdown, streamed into the document as a draft by the tool. A stream that stops
 * early leaves the person a keep-or-discard choice; one that produced nothing is retried once.
 */
import { streamText, type AgentTransport } from '@genoffice/agent-core'

import {
  buildDocWriterRequest,
  countMarkdownBlocks,
  DOC_MAX_CHARS,
  extractMarkdown,
  type DocWriteResult,
  type DocWriteSpec,
} from './doc-writer'
import { MARKDOWN_RULES } from './markdown-skill'

/** how often the progress line is refreshed while a write streams */
const PROGRESS_MS = 400

export interface DocDraftPanel {
  /** how many blocks have arrived */
  onBlocks(blocks: number): void
  /** the stream stopped early with a draft in the document: keep it? */
  askKeep(blocks: number): Promise<boolean>
  /** the chat the write belongs to is gone: nothing is asked */
  isStale(): boolean
}

export async function streamDocDraft(
  transport: AgentTransport,
  spec: DocWriteSpec,
  langDirective: string,
  onProgress: (markdown: string) => void,
  signal: AbortSignal | undefined,
  panel: DocDraftPanel,
): Promise<DocWriteResult> {
  const { system, user, writer } = buildDocWriterRequest(spec, MARKDOWN_RULES, langDirective)
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let latest = ''
  const report = () => {
    timer = undefined
    if (!closed) panel.onBlocks(countMarkdownBlocks(latest))
  }
  const attempt = () =>
    streamText({
      transport,
      system,
      user,
      signal,
      maxChars: DOC_MAX_CHARS,
      writer,
      extract: (raw) => ({ text: extractMarkdown(raw) }),
      onProgress: (markdown) => {
        if (closed) return
        latest = markdown
        onProgress(markdown)
        timer ??= setTimeout(report, PROGRESS_MS)
      },
    })
  let outcome = await attempt()
  // a Mind turn's writer call is counted and may be refused for good: it is never sent again
  if (outcome.status === 'empty' && !signal?.aborted && !spec.mindTurn) outcome = await attempt()
  closed = true
  clearTimeout(timer)
  if (outcome.status === 'complete') return { ok: true, markdown: outcome.text }
  if (outcome.status === 'empty') {
    // an older server does not take the turn's name, and a turn may be over: no failed write shows
    const unavailable = spec.mindTurn !== undefined && !signal?.aborted
    return { ok: false, error: outcome.error, ...(unavailable ? { unavailable } : {}) }
  }
  if (panel.isStale()) return { ok: false, error: 'the chat was reset' }
  // the draft stays in the document while the person decides
  return (await panel.askKeep(countMarkdownBlocks(outcome.text)))
    ? { ok: true, markdown: outcome.text, truncated: true }
    : {
        ok: false,
        error: `${outcome.reason}${outcome.error ? `: ${outcome.error}` : ''}; the user discarded the partial content`,
      }
}
