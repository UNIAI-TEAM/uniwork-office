// A question handed to an editor (the Mind page, a web host's job, a ribbon run), one rule for the
// six. One that comes while the Mind notice does not know yet who is asking or whether the file is
// UniWork's is held with the document and the person of that moment. What was not known may become
// known; anything that becomes something else discards it, so it never reaches another file or
// another person.
import { useEffect, useRef, useState } from 'react'
import type { UniworkNotice } from './ai-uniwork-composer/notice'

/** the document the window shows; a field is absent while it is not known */
export interface HandedDocument {
  readonly path?: string | null | undefined
  /** changes when the window shows another document */
  readonly instance?: string | number | null | undefined
}

/** what a held question was handed over for */
interface HandedFor {
  readonly path?: string | undefined
  readonly instance?: string | number | undefined
  readonly signedIn?: boolean | undefined
  readonly account?: string | undefined
  readonly org?: string | undefined
}

/** kept by the component that owns the preset, so a panel mounted again starts from it */
export interface HandedQuestions<Q> {
  /** the last preset taken: the same one is never taken twice */
  taken: number | null
  queue: Array<{ question: Q; held: boolean; for: HandedFor }>
}

export const handedQuestions = <Q>(): HandedQuestions<Q> => ({ taken: null, queue: [] })

/** a held question that ends in the box goes below what was written there meanwhile */
export const belowDraft = (draft: string, text: string): string =>
  draft.trim() ? `${draft}\n\n${text}` : text

const FIELDS = ['path', 'instance', 'signedIn', 'account', 'org'] as const

/** something the question was handed over for is now something else */
const moved = (was: HandedFor, now: HandedFor): boolean =>
  FIELDS.some((field) => {
    if (was[field] === undefined) return false
    // the document the window shows is always its own; who is signed in may be unread for a while
    const isDocument = field === 'path' || field === 'instance'
    return (isDocument || now[field] !== undefined) && now[field] !== was[field]
  })

const learnt = (was: HandedFor, now: HandedFor): HandedFor => ({
  path: was.path ?? now.path,
  instance: was.instance ?? now.instance,
  signedIn: was.signedIn ?? now.signedIn,
  account: was.account ?? now.account,
  org: was.org ?? now.org,
})

export interface HandedTake {
  /** it waited: in the box it goes below a draft */
  readonly held: boolean
  /** false: something never became known, so it may only go into the box */
  readonly mayRun: boolean
}

export function useHandedQuestion<Q extends { readonly nonce: number }>({
  question,
  store,
  notice,
  document,
  ready = true,
  delayMs = 0,
  arrived,
  take,
}: {
  readonly question: Q | null | undefined
  /** the owner's; without one the questions live as long as this component */
  readonly store?: { current: HandedQuestions<Q> } | undefined
  readonly notice: Pick<UniworkNotice, 'disclosure' | 'known' | 'who'>
  readonly document: HandedDocument
  /** false while the editor cannot take a question (a file is opening) */
  readonly ready?: boolean
  /** let the panel open first */
  readonly delayMs?: number
  /** a preset was just taken in, run or not */
  readonly arrived?: () => void
  /** run it, or put it into the box */
  readonly take: (question: Q, how: HandedTake) => void
}): void {
  const own = useRef(handedQuestions<Q>())
  // one question per pass, so the second one sees what the first one started
  const [turn, setTurn] = useState(0)
  const takeRef = useRef(take)
  takeRef.current = take
  const waiting = !ready || notice.disclosure.waiting
  const { known } = notice
  const path = document.path || undefined
  const instance = document.instance ?? undefined
  const { signedIn, account, org } = notice.who
  useEffect(() => {
    const questions = (store ?? own).current
    const now: HandedFor = { path, instance, signedIn, account, org }
    if (question && question.nonce !== questions.taken) {
      questions.taken = question.nonce
      // one behind a held one keeps its place in the line
      const held = waiting || questions.queue.length > 0
      questions.queue.push({ question, held, for: {} })
      arrived?.()
    }
    questions.queue = questions.queue.filter((entry) => !moved(entry.for, now))
    for (const entry of questions.queue) entry.for = learnt(entry.for, now)
    if (waiting || questions.queue.length === 0) return undefined
    const run = (): void => {
      const next = questions.queue.shift()
      if (!next) return
      takeRef.current(next.question, { held: next.held, mayRun: !next.held || known })
      if (questions.queue.length > 0) setTurn((n) => n + 1)
    }
    if (!delayMs) {
      run()
      return undefined
    }
    const timer = setTimeout(run, delayMs)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per preset, then per change
  }, [question?.nonce, waiting, known, path, instance, signedIn, account, org, turn])
}
