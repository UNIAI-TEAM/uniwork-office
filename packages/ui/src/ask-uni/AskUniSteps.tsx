import { useState } from 'react'
import type { ReactElement } from 'react'
import type { Lang } from '@genoffice/i18n'
import type { AskUniStep } from '@genoffice/ai-provider/askuni'
import { Markdown } from '../Markdown'
import '../markdown.css'
import { askUniProposalText } from '../strings-ask-uni-proposals'
import { useAskUniAdapter } from './adapter'
import { Icon } from './proposals/icons'
import { plural, proposalText, type ProposalText } from './proposals/values'
import './ask-uni.css'

/**
 * How Mind got to an answer, as the web draws it (ask-uni-steps.tsx): while the turn runs, one line
 * that says what it does now; once done, "Xong sau n bước", which opens to the steps in order with
 * the thinking and the sentence written before each.
 */

/** tools whose step lists by itself while it runs, with the pages it found or read */
const FILE_STEPS: Record<string, true> = {
  outline: true,
  search_file: true,
  read_file: true,
  read: true,
}
/** of those, the lookups a finished turn counts with their pages */
const isLookup = (s: AskUniStep): boolean => s.tool !== 'read' && FILE_STEPS[s.tool] === true

/** a `read` step's sentence by what it read: the range first, else the kind of object */
const READ_RANGES: Record<string, string> = {
  transcript: 'read_transcript',
  documents: 'read_documents',
  comments: 'read_comments',
  pages: 'read_pages',
  days: 'read_chat',
  find: 'read_find',
}
const READ_REFS: Record<string, string> = {
  task: 'read_task',
  meeting: 'read_meeting',
  document: 'read_document',
  upload: 'read_document',
  project: 'read_project',
  chat: 'read_chat',
  source: 'read_source',
  app_object: 'read_app_object',
}
/** what a `read` step read, by kind, in the order the summary names them */
const READ_KINDS = ['meeting', 'minutes', 'task', 'document', 'chat', 'project', 'record'] as const
type ReadKind = (typeof READ_KINDS)[number]
const KIND_OF_REF: Record<string, ReadKind> = {
  meeting: 'meeting',
  task: 'task',
  document: 'document',
  upload: 'document',
  source: 'document',
  chat: 'chat',
  project: 'project',
  app_object: 'record',
}

/** one step in words, running ("Đang tìm…") or done; an unknown tool gets the generic sentence */
function stepWords(t: ProposalText, lang: Lang, s: AskUniStep, running: boolean): string {
  const read =
    s.tool === 'read' && READ_REFS[s.ref] ? (READ_RANGES[s.range] ?? READ_REFS[s.ref]) : ''
  if (read) return t(`steps.${read}.${running ? 'progress' : 'done'}`, { label: s.label })
  const list = running ? 'progress' : 'steps_done'
  // the wire's word becomes a key only when the strings know it
  const sentence = (key: string): boolean =>
    askUniProposalText('en', `${list}.${key}`) !== undefined ||
    askUniProposalText('en', `${list}.${key}_other`) !== undefined
  let key = s.tool === '' ? 'retry' : 'default'
  if (s.tool && sentence(s.tool)) key = s.tool
  if (s.tool && s.label && sentence(`${s.tool}_label`)) key = `${s.tool}_label`
  if (key === 'outline') return plural(t, lang, `${list}.outline`, s.counts.page ?? 0)
  return t(`${list}.${key}`, { label: s.label })
}

/** the finished turn's folded line */
function summaryLine(t: ProposalText, lang: Lang, steps: AskUniStep[]): string {
  if (steps.length === 0) return t('steps_done.thought_only')
  if (steps.some(isLookup)) {
    const pages = new Set(steps.filter(isLookup).flatMap((s) => s.pages)).size
    const form = new Intl.PluralRules(lang).select(pages) === 'one' ? 'one' : 'other'
    const single = steps.length === 1 ? '_single' : ''
    return t(`steps_done.summary_lookup${single}_${form}`, { steps: steps.length, pages })
  }
  // a step names its object only on a whole read, its comments or its documents
  const seen = new Map<ReadKind, Set<string>>()
  const add = (kind: ReadKind, name: string) =>
    seen.set(kind, (seen.get(kind) ?? new Set<string>()).add(name))
  for (const s of steps) {
    const kind = s.tool === 'read' ? KIND_OF_REF[s.ref] : undefined
    if (!kind) continue
    const named = s.range === '' || s.range === 'comments' || s.range === 'documents'
    add(kind, named ? s.label : '')
    if (kind === 'meeting' && s.range === '') add('minutes', s.label)
  }
  const parts = READ_KINDS.flatMap((kind) => {
    const names = seen.get(kind)
    if (!names) return []
    const n = Math.max(1, names.size - (names.has('') ? 1 : 0))
    return [plural(t, lang, `steps.kind.${kind}`, n)]
  })
  if (parts.length > 0) return t('steps.summaryKinds', { parts: parts.join(', ') })
  return plural(t, lang, 'steps_done.summary', steps.length)
}

/** what a running turn is doing: writing, thinking, or the newest step by name */
export function runningLine(
  lang: Lang,
  steps: AskUniStep[],
  writing: boolean,
  thinking: string,
): string {
  const t = proposalText(lang)
  const last = steps.filter((s) => s.kind !== 'think').at(-1)
  if (writing) return t('progress.writing')
  return thinking || !last ? t('progress.thinking') : stepWords(t, lang, last, true)
}

/** the pages a file step found or read */
function Pages({ step, t }: { step: AskUniStep; t: ProposalText }): ReactElement {
  return (
    <>
      {step.pages.map((page) => (
        <span key={page} className="askuni-v2-page">
          {t('page_badge', { page })}
        </span>
      ))}
    </>
  )
}

/** each step's thinking, the step and the sentence written before it */
function Timeline({
  steps,
  t,
  lang,
  thinking = '',
  current,
}: {
  steps: AskUniStep[]
  t: ProposalText
  lang: Lang
  thinking?: string
  /** the step the line above already names: its own line is not said twice */
  current?: AskUniStep | undefined
}): ReactElement {
  return (
    <ol className="askuni-v2-steps-list">
      {steps.map((s, i) => (
        // steps only append and can repeat, so the index is the identity
        <li key={i}>
          {s.thought ? <Markdown text={s.thought} /> : null}
          {s.kind === 'think' || s === current ? null : (
            <p className="askuni-v2-step">
              {stepWords(t, lang, s, false)}
              <Pages step={s} t={t} />
            </p>
          )}
          {s.note ? <p>{s.note}</p> : null}
        </li>
      ))}
      {thinking ? (
        <li>
          <Markdown text={thinking} />
        </li>
      ) : null}
    </ol>
  )
}

export function AskUniSteps({
  steps,
  running = false,
  writing = false,
  thinking = '',
}: {
  steps: AskUniStep[]
  /** the turn is still live */
  running?: boolean
  /** the answer's text is arriving */
  writing?: boolean
  thinking?: string
}): ReactElement | null {
  const { lang } = useAskUniAdapter()
  const t = proposalText(lang)
  const [open, setOpen] = useState(false)
  const tools = steps.filter((s) => s.kind !== 'think')
  if (running) {
    const last = tools.at(-1)
    const now = runningLine(lang, steps, writing, thinking)
    const working = (
      <p className="askuni-v2-working">
        <span className="askuni-v2-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        {now}
      </p>
    )
    // a file lookup lists every step so far, the newest running until Mind thinks or writes again
    if (tools.some((s) => FILE_STEPS[s.tool])) {
      const on = writing || thinking ? -1 : tools.length - 1
      return (
        <div className="askuni-v2-steps">
          <ul className="askuni-v2-file-steps">
            {tools.map((s, i) => (
              // steps only append and can repeat, so the index is the identity
              <li key={i} data-state={i === on ? 'running' : 'done'}>
                {i === on ? (
                  <span className="askuni-v2-step-spinner" aria-hidden="true" />
                ) : (
                  <Icon name="check" size={12} />
                )}
                <span>{stepWords(t, lang, s, i === on)}</span>
                <Pages step={s} t={t} />
              </li>
            ))}
          </ul>
          {on < 0 ? working : null}
        </div>
      )
    }
    const detailed = thinking !== '' || steps.some((s) => s.thought || s.note)
    // the line names the newest step while Mind is on it
    const naming = !writing && !thinking ? last : undefined
    return (
      <div className="askuni-v2-steps">
        {working}
        {detailed && !writing ? (
          <Timeline steps={steps} t={t} lang={lang} thinking={thinking} current={naming} />
        ) : null}
      </div>
    )
  }
  if (steps.length === 0) return null
  return (
    <div className="askuni-v2-steps">
      <button
        type="button"
        className="askuni-v2-steps-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="chevronRight" size={12} className="askuni-v2-steps-chevron" />
        {summaryLine(t, lang, tools)}
      </button>
      {open ? <Timeline steps={steps} t={t} lang={lang} /> : null}
    </div>
  )
}
