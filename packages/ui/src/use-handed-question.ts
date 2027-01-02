// A question handed to an editor (the Mind page, a web host's job, a ribbon run), one rule for the
// six. The window puts it into a line the moment it gets it, with the file and the person of that
// moment. Another file or another account discards it. Anything else that changed, or is not known
// (signed out, another organization), only keeps it from running by itself: it ends in the box.
// The Mind panel only says when it is run.
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import {
  UNIWORK_NOTICE_WAIT_MS,
  type UniworkNotice,
  type UniworkNoticeStatus,
} from './ai-uniwork-composer/notice'
import { useUniworkCloudStatus } from './use-uniwork-cloud-status'

/** the document the window shows; a field is absent while it is not known */
export interface HandedDocument {
  readonly path?: string | null | undefined
  /** changes when the window shows another document */
  readonly instance?: string | number | null | undefined
}

/** what a question was handed over for; a field is absent while it is not read yet */
interface HandedFor {
  readonly path?: string | undefined
  readonly instance?: string | number | undefined
  /** the last one known; '' when there was none */
  readonly account?: string | undefined
  readonly org?: string | undefined
}

/** kept by the window, so a panel mounted later finds what came before it */
export interface HandedQuestions<Q> {
  /** the file and the person the window shows */
  now: HandedFor
  /** the account or its organization is not known at the moment */
  away: boolean
  /** the same question is never put in twice; its number may start again */
  seen: WeakSet<object>
  queue: Array<{
    question: Q
    held: boolean
    for: HandedFor
    /** another organization was shown meanwhile: coming back does not let it run by itself */
    moved?: boolean
  }>
}

export const handedQuestions = <Q>(): HandedQuestions<Q> => ({
  now: {},
  away: false,
  seen: new WeakSet(),
  queue: [],
})

function put<Q extends object>(line: HandedQuestions<Q>, question: Q): void {
  if (line.seen.has(question)) return
  line.seen.add(question)
  // one behind another keeps its place, and goes below a draft if it ends in the box
  line.queue.push({ question, held: line.queue.length > 0, for: line.now })
}

/** it has not been taken, nor discarded */
export const stillHanded = <Q>(line: HandedQuestions<Q>, question: Q): boolean =>
  line.queue.some((entry) => entry.question === question)

/** discards this one; what came before and behind it stays */
export function discardHanded<Q>(line: HandedQuestions<Q>, question: Q): void {
  line.queue = line.queue.filter((entry) => entry.question !== question)
}

/** the conversation goes, with what still waits in it; `others`: only what was for another organization */
export function leaveHanded<Q>(line: HandedQuestions<Q>, others = false): void {
  line.queue = others ? line.queue.filter((entry) => !entry.moved) : []
}

/** this one is for the file at `path`, which the window does not show yet (a password is asked) */
export function handedForPath<Q>(line: HandedQuestions<Q>, question: Q, path: string): void {
  for (const entry of line.queue)
    if (entry.question === question) entry.for = { ...entry.for, path }
}

/** a held question that ends in the box goes below what was written there meanwhile */
export const belowDraft = (draft: string, text: string): string =>
  draft.trim() ? `${draft}\n\n${text}` : text

/** the window shows another file; its number counts only where a path is missing */
const otherFile = (was: HandedFor, now: HandedFor): boolean => {
  if (was.path && now.path) return was.path !== now.path
  const shows = now.path !== undefined || now.instance !== undefined
  const had = was.path !== undefined || was.instance !== undefined
  return shows && had && was.instance !== now.instance
}

/**
 * The window's preset and the line behind it: `hand` takes the place of the state's setter.
 * `hand(null)` (another account signed in) empties the line.
 */
export function useHandedLine<Q extends object>(): [
  Q | null,
  (question: Q | null) => void,
  MutableRefObject<HandedQuestions<Q>>,
] {
  const [question, setQuestion] = useState<Q | null>(null)
  const line = useRef(handedQuestions<Q>())
  const hand = useCallback((next: Q | null) => {
    if (next) put(line.current, next)
    else line.current.queue = []
    setQuestion(() => next)
  }, [])
  return [question, hand, line]
}

/**
 * Where the window says which file it shows: what was handed over for another file or account goes.
 * Called while rendering, so that no panel takes from a line that is behind what the window shows.
 */
export function useHandedFor<Q>(
  line: MutableRefObject<HandedQuestions<Q>>,
  document: HandedDocument,
): void {
  const status = useUniworkCloudStatus<UniworkNoticeStatus>()
  const held = line.current
  const last = held.now
  const account = status ? status.accountId || last.account || '' : last.account
  const now: HandedFor = {
    path: document.path || undefined,
    instance: document.instance ?? undefined,
    account,
    org: status ? status.orgId || (account === last.account && last.org) || '' : last.org,
  }
  held.now = now
  held.away = !!status && !status.identityUnavailable && !(status.accountId && status.orgId)
  held.queue = held.queue.filter(
    ({ for: was }) => !otherFile(was, now) && !(was.account && was.account !== account),
  )
  for (const entry of held.queue) {
    entry.moved ||= !!entry.for.org && !!now.org && entry.for.org !== now.org
    entry.for = {
      path: now.path ?? entry.for.path,
      instance: now.instance ?? entry.for.instance,
      account: entry.for.account ?? now.account,
      org: entry.for.org ?? now.org,
    }
  }
}

export interface HandedTake {
  /** it waited: in the box it goes below a draft */
  readonly held: boolean
  /** false: who or where is not known, or not what it was handed over for: only into the box */
  readonly mayRun: boolean
}

export function useHandedQuestion<Q extends object>({
  question,
  store,
  notice,
  ready = true,
  delayMs,
  arrived,
  take,
}: {
  readonly question: Q | null | undefined
  /** the window's line; without one the questions live as long as this component */
  readonly store?: MutableRefObject<HandedQuestions<Q>> | undefined
  readonly notice: Pick<UniworkNotice, 'disclosure' | 'known' | 'subject'>
  /** false while the editor cannot take the first in line (a file is opening) */
  readonly ready?: boolean | ((first: Q) => boolean)
  /** how long the first in line lets the panel open; what comes behind it does not change it */
  readonly delayMs?: (first: Q) => number | undefined
  /** a preset was just seen here, run or not */
  readonly arrived?: () => void
  /** run it, or put it into the box */
  readonly take: (question: Q, how: HandedTake) => void
  /** returns `leaveHanded` of this line */
}): (others?: boolean) => void {
  const own = useRef(handedQuestions<Q>())
  const seen = useRef<Q | null>(null)
  // one question per pass, so the second one sees what the first one started
  const [turn, setTurn] = useState(0)
  const takeRef = useRef(take)
  takeRef.current = take
  const first = (store ?? own).current.queue[0]?.question ?? question
  // signed out, or no organization, where there was one: it may come back, but not for good
  const { away } = (store ?? own).current
  const [gaveUp, setGaveUp] = useState(false)
  useEffect(() => {
    setGaveUp(false)
    if (!away) return undefined
    const timer = setTimeout(() => setGaveUp(true), UNIWORK_NOTICE_WAIT_MS)
    return () => clearTimeout(timer)
  }, [away])
  const waiting =
    !(typeof ready === 'function' ? !first || ready(first) : ready) ||
    notice.disclosure.waiting ||
    (away && !gaveUp && !!(store ?? own).current.queue[0]?.for.account)
  const known = useRef(notice.known)
  known.current = notice.known
  /** the first in line, and its time */
  const due = useRef<{ entry: object; timer: ReturnType<typeof setTimeout> } | null>(null)
  const stopTime = (): void => {
    if (due.current) clearTimeout(due.current.timer)
    due.current = null
  }
  useEffect(() => {
    const line = (store ?? own).current
    if (question && question !== seen.current) {
      seen.current = question
      put(line, question)
      arrived?.()
    }
    if (waiting) for (const entry of line.queue) entry.held = true
    const next = line.queue[0]
    if (due.current && due.current.entry === next && !waiting) return
    stopTime()
    // a panel that was handed nothing takes nothing (the editor is not ready for it)
    if (waiting || !question || !next) return
    const run = (): void => {
      due.current = null
      // discarded meanwhile: the next one has its own time
      if (line.queue[0] === next) {
        line.queue.shift()
        const { account, org } = next.for
        const mayRun =
          (!next.held || known.current) &&
          !line.away &&
          !next.moved &&
          account === line.now.account &&
          org === line.now.org
        takeRef.current(next.question, { held: next.held || !mayRun, mayRun })
      }
      if (line.queue.length > 0) setTurn((n) => n + 1)
    }
    const wait = delayMs?.(next.question)
    if (wait) due.current = { entry: next, timer: setTimeout(run, wait) }
    else run()
    // once per preset, then per change: the line and `take` are read as they are then
  }, [question, waiting, turn])
  useEffect(() => stopTime, [])
  return useCallback((others?: boolean) => leaveHanded((store ?? own).current, others), [store])
}
