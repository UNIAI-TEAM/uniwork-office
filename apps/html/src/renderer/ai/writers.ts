/**
 * The two long writers, each one tool-less request of its own: the whole page, streamed into the
 * preview, and the brief drafted from the conversation. The earlier panel and the Mind panel run
 * the same two. A Mind turn's writer names its turn and is never sent twice: the server counts it.
 */
import type { AgentMessage, AgentTransport, WriterCall } from '@genoffice/agent-core'
import type { Lang } from '@genoffice/i18n'
import { aiLangDirective } from '../i18n/locale'
import {
  buildBriefWriterRequest,
  streamBrief,
  type BriefPlanResult,
  type BriefPlanSpec,
} from './brief-writer'
import {
  buildPageWriterRequest,
  streamPage,
  type PageWriteResult,
  type PageWriteSpec,
} from './page-writer'

/** how often the draft is redrawn while it arrives */
const DRAFT_PREVIEW_MS = 400

export interface WriterOptions {
  transport: AgentTransport
  lang: Lang
  signal?: AbortSignal | undefined
  /** the server's id of the Mind turn the writer works for */
  mindTurn?: string | undefined
}

export interface PageWriterOptions extends WriterOptions {
  /** the draft in the page view; null takes it away */
  preview(html: string | null): void
  onLines(lines: number): void
  /** a page that stopped part way: whether the person keeps it */
  askKeep(lines: number): Promise<boolean>
}

const PICTURE = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+={0,2}/gi

/**
 * A picture's bytes are no words for a writer, and a request holds only so many: they are set
 * aside under a short name, and put back wherever the writer wrote that name.
 */
function pictureNames() {
  const urls: string[] = []
  const hide = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return value.replace(PICTURE, (url) => {
        const at = urls.indexOf(url)
        return `mind-picture:${at >= 0 ? at + 1 : urls.push(url)}`
      })
    }
    if (Array.isArray(value)) return value.map(hide)
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, hide(v)]))
  }
  const show = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return value.replace(/mind-picture:(\d+)/g, (name, n) => urls[Number(n) - 1] ?? name)
    }
    if (Array.isArray(value)) return value.map(show)
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, show(v)]))
  }
  return {
    hide: <T>(value: T): T => hide(value) as T,
    show: <T>(value: T): T => show(value) as T,
  }
}

const ofTurn = (writer: WriterCall, mindTurn: string | undefined): WriterCall =>
  mindTurn ? { ...writer, mindTurn } : writer

/**
 * Whole-page generation. A stream that stops early leaves the person a keep-or-discard choice; one
 * that produced nothing is tried once more, outside a Mind turn.
 */
export async function writePage(
  spec: PageWriteSpec,
  options: PageWriterOptions,
): Promise<PageWriteResult> {
  const { transport, signal, mindTurn, preview } = options
  const pictures = pictureNames()
  const { system, user, writer } = buildPageWriterRequest(
    pictures.hide(spec),
    aiLangDirective(options.lang),
  )
  let draft = ''
  let timer: ReturnType<typeof setTimeout> | null = null
  let closed = false
  const flush = (): void => {
    timer = null
    if (closed) return
    preview(pictures.show(draft))
    options.onLines(draft.split('\n').length)
  }
  const attempt = () =>
    streamPage({
      transport,
      system,
      user,
      signal,
      writer: ofTurn(writer, mindTurn),
      onProgress: (html) => {
        if (closed) return
        draft = html
        timer ??= setTimeout(flush, DRAFT_PREVIEW_MS)
      },
    })
  let outcome = await attempt()
  if (outcome.status === 'empty' && !mindTurn && !signal?.aborted) outcome = await attempt()
  // nothing may touch the page view after this point, or the draft would outlive the landed page
  closed = true
  if (timer !== null) clearTimeout(timer)
  if (outcome.status === 'empty') {
    preview(null)
    return { ok: false, error: outcome.error }
  }
  const html = pictures.show(outcome.html)
  if (outcome.status === 'complete') {
    preview(null)
    return { ok: true, html }
  }
  // the draft stays visible while the person decides what to do with it
  preview(html)
  const keep = await options.askKeep(html.split('\n').length)
  preview(null)
  return keep
    ? { ok: true, html, truncated: true }
    : {
        ok: false,
        error: `${outcome.reason}${outcome.error ? `: ${outcome.error}` : ''}; the user discarded the partial page`,
      }
}

/** Brief drafting over the conversation; an empty reply is tried once more, outside a Mind turn. */
export async function writeBrief(
  spec: BriefPlanSpec,
  messages: readonly AgentMessage[],
  options: WriterOptions,
): Promise<BriefPlanResult> {
  const { transport, signal, mindTurn } = options
  const pictures = pictureNames()
  const { system, user, writer } = buildBriefWriterRequest(
    pictures.hide(spec),
    pictures.hide([...messages]),
    aiLangDirective(options.lang),
  )
  const attempt = () =>
    streamBrief({ transport, system, user, signal, writer: ofTurn(writer, mindTurn) })
  let result = await attempt()
  if (!result.ok && !mindTurn && !signal?.aborted) result = await attempt()
  return result.ok ? { ok: true, raw: pictures.show(result.raw) } : result
}
