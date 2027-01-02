/**
 * Everything a document's Mind panel keeps while it is open: the conversation the document holds,
 * its place, the running turn, the queue and the typed words. The host's panel owns it, so that a
 * collapsed dock loses nothing.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  type MindMapTreeNode,
  MIND_NOT_PERMITTED,
  MindRouteError,
  type MindEditorPort,
  type MindSendOptions,
} from '@genoffice/agent-core'
import type {
  AskUniActionsState,
  AskUniMessage,
  AskUniMessagesResult,
  AskUniWriteMode,
} from '@genoffice/ai-provider/askuni'
import type { Lang } from '@genoffice/i18n'
import type { AiModelChoice } from '../AiModelPicker'
import type { UniworkNotice } from '../ai-uniwork-composer/notice'
import { useUniworkSendGate } from '../ai-uniwork-composer/send-gate'
import type { AskUniStreamHandle } from '../ask-uni/use-ask-uni-stream'
import type { ChatRunQueue } from '../chat-run-queue'
import { mindText } from '../strings-mind-document'
import {
  useSkillAttachments,
  type SkillAttachmentApi,
  type SkillAttachments,
} from '../skill-attachments'
import { keepWords, wordsOf } from './carried-words'
import { useMindStart } from './mind-start'
import { useMindQueue, type MindAttached, type MindCarriedQueue, type MindQueued } from './queue'
import type {
  MindBoxContents,
  MindBoxPort,
  MindConversation,
  MindDocumentHost,
  MindDocumentView,
} from './types'
import { REFUSALS, prepareQuestion, type MindRefusal } from './attached'
import {
  useMindStream,
  MIND_MODE_NOT_SAVED,
  type MindCardWaiting,
  type MindUsageTotals,
  type MindWork,
} from './use-mind-stream'

/** `update`: this server cannot run the document Mind; `signedout`: the app has no session */
export type MindPhase = 'loading' | 'ready' | 'failed' | 'off' | 'gone' | 'update' | 'signedout'

export interface MindSessionOptions<S> {
  /** null when the server has no document Mind (`mindPath`) */
  host: MindDocumentHost | null
  editor: MindEditorPort<S>
  lang: Lang
  /** the window's Mind notice: nothing goes to Mind while it holds */
  notice: UniworkNotice
  /** the installed skills, null where the host has none; the panel offers them under "+" */
  skills: SkillAttachmentApi | null
  /** what the editor's box holds beside the words */
  box?: MindBoxPort | undefined
  /** words queued for a chat in a panel that is gone */
  initialQueue?: MindCarriedQueue | undefined
  /**
   * The person starts another chat, or picks one: what the window still holds for this one, such
   * as a handed question, is to be dropped
   */
  onLeaveChat?: (() => void) | undefined
  onQueueChange?: ((queue: MindCarriedQueue) => void) | undefined
}

/** the most of a queue that goes to the page around the frame, as the frame protocol bounds it */
const MIND_LINKED_MAX = 20
const MIND_LINKED_TEXT_MAX = 16_000

const OFF_CODES: Record<string, true> = { mind_disabled: true, ai_disabled: true }
const GONE_CODES: Record<string, true> = { forbidden: true, not_found: true }

/** the state a refusal puts the whole panel in, or null for one that only fails a turn */
function phaseOf(code: string | null): 'off' | 'gone' | 'update' | 'signedout' | null {
  if (!code) return null
  if (code === 'update_required') return 'update'
  if (code === 'signed_out') return 'signedout'
  if (OFF_CODES[code]) return 'off'
  return GONE_CODES[code] ? 'gone' : null
}

const codeOf = (err: unknown): string | null => (err instanceof MindRouteError ? err.code : null)

interface Older {
  cursor?: string | undefined
  messages: AskUniMessage[]
}

/** what waits in the box of one chat for its next message */
interface Draft {
  words: string
  skills: readonly string[]
  box: MindBoxContents | null
}

interface NewestRead {
  answer?: { view: MindDocumentView } | { err: unknown } | undefined
}

/** what the panel draws and does; the host's panel keeps it while the dock is collapsed */
export interface MindSession {
  host: MindDocumentHost | null
  lang: Lang
  notice: UniworkNotice
  phase: MindPhase
  stream: AskUniStreamHandle
  conversationId: string | null
  /** '' until the server has named the chat */
  title: string
  /** the chat is in another panel now */
  moved: boolean
  /** a turn left from before this panel opened is still answering */
  joined: boolean
  work: MindWork
  /** what waits for the person's press before the file is changed */
  review: MindCardWaiting | null
  /** what the model picker last chose, read as each question is asked; it outlives the picker */
  modelChoice: { current: AiModelChoice }
  /** what the mode button shows; null where there is none */
  actions: AskUniActionsState | null
  /** the organization lets Mind only read and answer */
  readOnly: boolean
  modeFailed: boolean
  saveMode(mode: AskUniWriteMode): Promise<void>
  noWebSearch: boolean
  hasOlder: boolean
  openedAfter: string | null
  /** the typed words */
  value: string
  setValue(value: string): void
  queue: ChatRunQueue<MindQueued>
  /** what is typed now joins the queue instead of going out */
  queueing: boolean
  /** what came from a panel that is gone left its selection and files behind */
  leftBehind: boolean
  /** nothing can be sent: the chat is elsewhere or on its way, or Mind cannot answer here */
  locked: boolean
  /** a turn of another request keeps the chat busy; null when there is none to show */
  otherTurn: string | null
  /** stop that turn, which only the person asks for */
  stopOther(): void
  /**
   * `skills`: ask a stored question again with the skills it names, not with what the box holds.
   * False when it is blank or cannot go just now: the words stay where they are
   */
  ask(question: string, skills?: readonly string[]): boolean
  /**
   * A preset of the editor. Asked now, and what stands in the box stays for the next message;
   * `waiting`: asked once the panel is ready; `composer`: it cannot go now and its words are in
   * the box; `queued`: it cannot go now and the box holds the person's own words, so it waits
   * held in the queue
   */
  request(text: string): 'sent' | 'waiting' | 'composer' | 'queued'
  /** put words in the box, if any are given, and take the keyboard there */
  compose(text?: string): void
  /** counts the calls for the keyboard */
  focusTick: number
  /** the tokens of this panel's last answer and of all of them; null before the first */
  usage: MindUsageTotals | null
  /** takes back an earlier turn of the open file, with those after it */
  rollBack(messageId: string): (() => void) | undefined
  /** what the selection chip said of the question behind this answer */
  quoteOf(answerId: string): string | undefined
  /** the mind maps to draw under this answer */
  mapsOf(answerId: string): readonly MindMapTreeNode[]
  mapCount: number
  /** add to the queue, with what the box holds now */
  enqueue(question: string): void
  /** the skills chosen for the next message */
  skills: SkillAttachments
  /** skills chosen for the last question that are not installed any more */
  missingSkills: readonly string[]
  /** why the last question was not asked, its words and box given back */
  refusal: MindRefusal | null
  loadMessages(conversationId: string): Promise<AskUniMessagesResult | AskUniMessage[]>
  loadOlder(): Promise<void>
  newChat(): void
  /** bring this conversation into the document */
  pick(conversation: MindConversation): Promise<void>
  bringBack(): Promise<void>
  /** read the document's chat again after a failure */
  reopen(): void
}

export function useMindSession<S>(options: MindSessionOptions<S>): MindSession {
  const { host, editor, lang, notice } = options
  const noticeRef = useRef(notice)
  noticeRef.current = notice
  /** a question goes only for the account and organization it was asked for, confirmed */
  const gate = useUniworkSendGate()
  gate.setPanelBlocked(notice.blocked, notice.subject)
  const permit = useCallback(() => {
    // under the queue's gate this is the permit of the press that queued the words
    const given = gate.permit()
    return (): boolean => !noticeRef.current.blocked && given() === 'same'
  }, [gate])
  /** the permit of the question sent last */
  const sentFor = useRef<ReturnType<typeof gate.permit> | null>(null)
  const modelChoice = useRef<AiModelChoice>({ model: '', effort: null })
  /** the mode saves under way, as one: false when the last of them failed */
  const saving = useRef<Promise<boolean> | null>(null)
  const mind = useMindStream<S>({
    routes: host?.routes ?? null,
    editor,
    lang,
    model: () => ({
      model: modelChoice.current.model,
      effort: modelChoice.current.effort ?? '',
    }),
    permit,
    saving: () => saving.current,
  })
  const {
    start,
    asked: startAsked,
    update: updateStart,
    end: endStart,
    textsOf,
    fixTexts,
  } = useMindStart()
  const skills = useSkillAttachments({
    api: () => options.skills ?? undefined,
    enabled: options.skills !== null,
    canSend: () => true,
  })
  const [missingSkills, setMissingSkills] = useState<readonly string[]>([])
  const [refusal, setRefusal] = useState<MindSession['refusal']>(null)
  const [focusTick, setFocusTick] = useState(0)
  /** the presets that came before the panel could ask, oldest first */
  const presets = useRef<Array<{ text: string; box: MindAttached['box'] }>>([])
  /** counts those taken, so that the next one goes after the panel as it is with the last */
  const [taken, setTaken] = useState(0)
  /** the last typed question, to give back if the server will not have it */
  const recover = useRef<{ key: string; question: string; attached: MindAttached } | null>(null)
  const skillApi = useRef(options.skills ?? undefined)
  skillApi.current = options.skills ?? undefined
  const [opening, setOpening] = useState<MindPhase>(host ? 'loading' : 'update')
  const [title, setTitle] = useState('')
  const [noWebSearch, setNoWebSearch] = useState(false)
  const [mode, setMode] = useState<MindDocumentView['mode']>(undefined)
  const [canEdit, setCanEdit] = useState(true)
  const [modeFailed, setModeFailed] = useState(false)
  const [older, setOlder] = useState<Older>({ messages: [] })
  /** the last turn there was when the chat came to this document */
  const [openedAfter, setOpenedAfter] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [value, drawValue] = useState(() => wordsOf(host))
  /** a chat picked or brought back is not here yet */
  const [switching, setSwitching] = useState(false)
  /**
   * The words typed and what stood in the box for each chat left, by conversation; '' is the new
   * chat nothing was sent in, which is a chat as any other. What stands in the box now belongs to
   * the chat on screen.
   */
  const drafts = useRef(new Map<string, Draft>())
  /** a first chat was shown: until then what stands in the box is for the one that comes */
  const adopted = useRef(false)
  const valueRef = useRef(value)
  // written at once: two calls in one tick must see each other's words
  const setValue = useCallback((next: string) => {
    valueRef.current = next
    if (hostRef.current) keepWords(hostRef.current, next)
    drawValue(next)
  }, [])
  /** counts the chats this panel has turned to: what was asked for an earlier one is void */
  const switches = useRef(0)
  /** one take at a time, so that a late one is given back before the next */
  const taking = useRef<Promise<unknown>>(Promise.resolve())
  /** counts the reads of the stored chat: only the latest one says how things are */
  const reads = useRef(0)
  /** the newest read of the document's chat, whoever sent it, with its answer once there is one */
  const newest = useRef<NewestRead>({})
  /** tells the take that waits for it that the newest read, or the chat shown, is another now */
  const wake = useRef(() => {})
  const hostRef = useRef(host)
  hostRef.current = host
  const mindRef = useRef(mind)
  mindRef.current = mind
  const olderRef = useRef(older)
  olderRef.current = older
  const boxRef = useRef(options.box)
  boxRef.current = options.box
  /** holds the queue before a turn is stopped for a switch, so nothing goes out in between */
  const holdQueue = useRef(() => {})
  /** a job that waits on the file, until the notice lets it go out */
  const [job, setJob] = useState<{ text: string; id: string | null; at: number } | null>(null)
  /** the job last sent, to keep again if the notice takes it back before it left */
  const sentJob = useRef<{ key: string; job: NonNullable<typeof job> } | null>(null)
  /** the view just read, so that opening does not read it twice */
  const fresh = useRef<MindDocumentView | undefined>(undefined)

  const phase: MindPhase = phaseOf(mind.code) ?? opening

  const show = useCallback((view: MindDocumentView) => {
    setTitle(view.conversation?.title ?? '')
    setNoWebSearch(view.noWebSearch === true)
    setMode(view.mode)
    setCanEdit(view.canEdit !== false)
    setOlder({ cursor: view.older, messages: [] })
    fresh.current = view
  }, [])

  const fail = useCallback((err: unknown) => {
    setOpening(phaseOf(codeOf(err)) ?? 'failed')
  }, [])

  /** a read that failed closes the panel only when the server refused it for good */
  const refused = useCallback((err: unknown) => {
    const phase = phaseOf(codeOf(err))
    if (phase) setOpening(phase)
  }, [])

  /** give the place back, before any take asked for after this */
  const release = useCallback(() => {
    const { turn } = mindRef.current
    const { placeKey, epoch } = turn
    const source = hostRef.current
    turn.release()
    turn.epoch = 0
    if (epoch > 0 && source) {
      // a place already taken elsewhere refuses this, which is as good
      taking.current = taking.current
        .then(() => source.release(placeKey, epoch))
        .catch(() => undefined)
    }
  }, [])

  /** every read of the document's chat goes through here, so that the newest is known */
  const readView = useCallback((): Promise<MindDocumentView> => {
    const read = hostRef.current!.open()
    const mine: NewestRead = {}
    newest.current = mine
    wake.current()
    const answered = (answer: NewestRead['answer']): void => {
      mine.answer = answer
      wake.current()
    }
    read.then(
      (view) => answered({ view }),
      (err: unknown) => answered({ err }),
    )
    return read
  }, [])

  /**
   * Bring a conversation into this panel; false once the panel has turned elsewhere. Taking a place
   * stops whatever runs for the chat, so a panel takes one only
   * - when the person asks for it: a chat picked or brought back (`switchTo`), or
   * - `unasked`, when the newest read still shows the conversation on screen and no live turn.
   *   `over` is a turn known to have ended, which a read may still name.
   * Anything else throws, and the person opens the chat again. This is the one place that decides:
   * nothing is awaited between what the newest read says and the take.
   */
  const take = useCallback(
    (
      conversationId: string | null,
      at: number,
      unasked?: { over: string | null },
    ): Promise<boolean> => {
      const source = hostRef.current!
      const { turn } = mindRef.current
      const run = taking.current.then(async () => {
        while (unasked && at === switches.current && !newest.current.answer) {
          await new Promise<void>((resolve) => (wake.current = resolve))
        }
        if (at !== switches.current) return false
        if (unasked) {
          const answer = newest.current.answer!
          if ('err' in answer) throw answer.err
          const { conversation, liveTurn } = answer.view
          if (
            answer.view.busyElsewhere ||
            (conversation?.id ?? null) !== conversationId ||
            (liveTurn && liveTurn.id !== unasked.over)
          ) {
            throw new Error('the place is not free')
          }
        }
        if (conversationId === null) return true
        const { epoch } = await source.take(turn.placeKey, conversationId)
        if (at === switches.current) {
          turn.hold(epoch)
          return true
        }
        // nobody here will use it
        await source.release(turn.placeKey, epoch).catch(() => undefined)
        return false
      })
      taking.current = run.catch(() => undefined)
      return run
    },
    [],
  )

  /** what goes with the message being typed, taken out of the box */
  const takeAttached = useCallback((): MindAttached => {
    const names = skills.enabled ? [...skills.selected] : []
    skills.clear()
    return { skills: names, box: boxRef.current?.take() ?? null }
  }, [skills])

  /** reads a message's skills and puts its contents in place as it goes out */
  const preparing = useCallback(
    (attached: MindAttached): MindSendOptions['prepare'] =>
      attached.box || attached.skills.length > 0
        ? prepareQuestion(attached, () => skillApi.current, setMissingSkills, {
            textsOf,
            fixTexts,
          })
        : undefined,
    [textsOf, fixTexts],
  )

  /** every question goes out through here: `go` asks it, `queued` when the queue sent it */
  const send = useCallback(
    (
      go: () => void,
      queued: boolean,
      conversationId: string | null = mindRef.current.conversationId,
    ) => {
      sentFor.current = gate.permit()
      go()
      const requestKey = mindRef.current.lastKey()
      if (requestKey) startAsked({ requestKey, conversationId, queued })
    },
    [startAsked, gate],
  )

  /** the panel turns to something else */
  const turnAway = useCallback(() => {
    setSwitching(false)
    switches.current++
    wake.current()
    endStart()
    return switches.current
  }, [endStart])

  /** keep what was typed and chosen for the chat being left, and show that of `to` */
  const showDraft = useCallback(
    (from: string | null, to: Draft | undefined) => {
      drafts.current.set(from ?? '', {
        words: valueRef.current,
        skills: skills.selected,
        box: boxRef.current?.take() ?? null,
      })
      setValue(to?.words ?? '')
      skills.clear()
      to?.skills.forEach(skills.toggle)
      to?.box?.restore()
      // what was said about the last question is said in its own chat
      setMissingSkills([])
      setRefusal(null)
    },
    [skills],
  )
  const swapRef = useRef(showDraft)
  swapRef.current = showDraft
  const swapDraft = useCallback((to: string | null) => {
    const first = !adopted.current
    adopted.current = true
    const from = mindRef.current.conversationId
    if (!first && from !== to) swapRef.current(from, drafts.current.get(to ?? ''))
  }, [])

  useEffect(() => {
    const source = hostRef.current
    if (!source) return
    const at = turnAway()
    const stale = (): boolean => at !== switches.current
    const failed = (err: unknown): void => {
      if (!stale()) fail(err)
    }
    setOpening('loading')
    void (async () => {
      const view = await readView()
      if (stale()) return
      show(view)
      setOpenedAfter(view.conversation ? (view.messages.at(-1)?.id ?? null) : null)
      const id = view.conversation?.id ?? null
      swapDraft(id)
      mindRef.current.adopt(id)
      // a turn of the main panel is not this one's to stop, which taking the place would
      if (view.busyElsewhere) {
        mindRef.current.away()
        setOpening('ready')
        return
      }
      const live = view.liveTurn
      // a turn still running is followed to its end first
      if (live?.state === 'running') {
        setOpening('ready')
        mindRef.current.join(live.id, live.segment, async (end) => {
          if (stale() || end === 'moved') return
          // nothing is asked between the turn's end and the place
          setSwitching(true)
          try {
            // one that was stopped is over once the server took the stop
            const over = end === 'over' && (await mindRef.current.turn.stop())
            if (stale()) return
            void readView()
            await take(id, at, { over: over ? live.id : null })
          } catch (err) {
            failed(err)
          } finally {
            if (!stale()) setSwitching(false)
          }
        })
        return
      }
      // the editor it was waiting for is gone, and what it had changed with it
      let over: string | null = null
      if (live) {
        await source.routes.stop(live.id).then(
          () => (over = live.id),
          () => undefined,
        )
        if (stale()) return
        void readView()
      }
      if (!(await take(id, at, { over }))) return
      setOpening('ready')
      if (view.pending) {
        const text = mindText(lang, 'pendingQuestion', { title: view.pending.title })
        setJob({ text, id, at })
      }
    })().catch(failed)
    // one opening per attempt: a new host object for the same document is not a new opening
  }, [attempt])

  useEffect(
    () => () => {
      turnAway()
      const { turn } = mindRef.current
      // its tools cannot run without this panel
      if (turn.running) void turn.stop()
      release()
    },
    [release, turnAway],
  )

  // signed out for a moment, say, the notice may hold nothing and the gate still not know whom a
  // question would be for: the job stays until it does
  const jobMayGo = !notice.blocked && gate.permit()() === 'same'
  useEffect(() => {
    if (!job || !jobMayGo) return
    setJob(null)
    // the panel may have turned to another chat while it waited
    if (job.at !== switches.current) return
    send(() => mindRef.current.runPending(job.text), false, job.id)
    sentJob.current = { key: mindRef.current.lastKey()!, job }
  }, [job, jobMayGo, send])

  const loadMessages = useCallback(
    async (conversationId: string): Promise<AskUniMessagesResult | AskUniMessage[]> => {
      const at = switches.current
      const read = ++reads.current
      const superseded = (): boolean => at !== switches.current || read !== reads.current
      let view = fresh.current
      fresh.current = undefined
      try {
        view ??= await readView()
      } catch (err) {
        if (!superseded()) refused(err)
        return { ok: false, error: 'error' }
      }
      if (superseded() || view.conversation?.id !== conversationId) {
        return { ok: false, error: 'error' }
      }
      setTitle(view.conversation.title)
      setNoWebSearch(view.noWebSearch === true)
      // the organization's ceiling, or the right to edit, may have come down since
      setMode(view.mode)
      setCanEdit(view.canEdit !== false)
      const earlier = olderRef.current.messages
      const latest = new Set(view.messages.map((m) => m.id))
      return [...earlier.filter((m) => !latest.has(m.id)), ...view.messages]
    },
    [refused, readView],
  )

  const loadOlder = useCallback(async () => {
    const at = switches.current
    const { cursor, messages } = olderRef.current
    if (!cursor) return
    let page
    try {
      page = await hostRef.current!.older(cursor)
    } catch (err) {
      // the button stays, which is how it is tried again
      if (at === switches.current) refused(err)
      return
    }
    // another chat is shown, or this page is here already
    if (at !== switches.current || olderRef.current.cursor !== cursor) return
    const next = { cursor: page.older, messages: [...page.messages, ...messages] }
    olderRef.current = next
    setOlder(next)
    mindRef.current.reload()
  }, [refused])

  /** what still waits was asked of the chat being left */
  const leaveRef = useRef(options.onLeaveChat)
  leaveRef.current = options.onLeaveChat
  const dropWaiting = useCallback(() => {
    presets.current = []
    leaveRef.current?.()
  }, [])

  const newChat = useCallback(() => {
    const at = turnAway()
    dropWaiting()
    swapRef.current(mindRef.current.conversationId, undefined)
    holdQueue.current()
    mind.stream.reset()
    release()
    // nothing is asked until a place still being taken or given back has settled
    setSwitching(true)
    void taking.current.then(() => {
      if (at === switches.current) setSwitching(false)
    })
    fresh.current = undefined
    setTitle('')
    setNoWebSearch(false)
    setOlder({ messages: [] })
    setOpenedAfter(null)
  }, [mind.stream, release, turnAway, dropWaiting])

  /** take `conversationId` for a switch the person asked for; false when it is not to be shown */
  const switchTo = useCallback(
    async (conversationId: string): Promise<boolean> => {
      const at = turnAway()
      setSwitching(true)
      try {
        return await take(conversationId, at)
      } catch (err) {
        if (at === switches.current) fail(err)
        return false
      } finally {
        if (at === switches.current) setSwitching(false)
      }
    },
    [take, turnAway, fail],
  )

  const pick = useCallback(
    async (conversation: MindConversation) => {
      dropWaiting()
      holdQueue.current()
      mind.stream.stop()
      if (!(await switchTo(conversation.id))) return
      swapDraft(conversation.id)
      fresh.current = undefined
      mindRef.current.adopt(conversation.id)
      setTitle(conversation.title)
      setNoWebSearch(false)
      setOlder({ messages: [] })
      setOpenedAfter(null)
    },
    [mind.stream, switchTo, swapDraft, dropWaiting],
  )

  const bringBack = useCallback(async () => {
    const id = mindRef.current.conversationId
    if (!id || !(await switchTo(id))) return
    mindRef.current.back()
    mindRef.current.reload()
  }, [switchTo])

  /** counts the saves: a reading asked before one is older than what it saved */
  const saves = useRef(0)
  const saveMode = useCallback(async (next: AskUniWriteMode) => {
    setModeFailed(false)
    saves.current++
    const save = hostRef.current!.saveMode(next).then(
      () => {
        setMode((m) => m && { ...m, mode: next })
        return true
      },
      () => {
        setModeFailed(true)
        return false
      },
    )
    const all = (saving.current ?? Promise.resolve(true)).then(() => save)
    saving.current = all
    void all.then(() => {
      if (saving.current === all) saving.current = null
    })
    await save
  }, [])
  // The mode is the person's one choice, for every document and the web. What was chosen in another
  // window must be on the button by the time they are back to ask here.
  useEffect(() => {
    if (!host) return
    const reread = (): void => {
      const saved = saves.current
      host.open().then(
        (view) => {
          if (saved !== saves.current) return
          setMode(view.mode)
          setCanEdit(view.canEdit !== false)
        },
        // the next question says what is wrong, if something is
        () => {},
      )
    }
    window.addEventListener('focus', reread)
    return () => window.removeEventListener('focus', reread)
  }, [host])
  /** the server took the last question up */
  const named = mind.stream.state.started
  const unnamed =
    mind.stream.state.status === 'error' &&
    !named &&
    (mind.code === 'connection_lost' || mind.code === 'mind_busy')
  /** the keys already sent again, so that a connection that stays bad is not asked in a loop */
  const confirmed = useRef(new Set<string>())
  // only for someone who may change the file
  const offered = canEdit && mode !== undefined

  const blocked = mind.moved || phase !== 'ready' || switching || notice.blocked
  /** a lost start is being looked for: nothing else is asked meanwhile */
  const confirming = start?.state === 'finding' || start?.state === 'again'
  const locked = blocked || confirming || mind.restoring
  const { queue, queueing, carried, hold, owner } = useMindQueue({
    stream: mind.stream,
    conversationId: mind.conversationId,
    blocked,
    cardWaiting: mind.cardWaiting,
    gate,
    initial: options.initialQueue,
    ready: phase === 'ready',
    onChange: options.onQueueChange,
    submit: (question, { requestKey, attached }) => {
      if (mindRef.current.held()) return false
      setMissingSkills([])
      setRefusal(null)
      send(() => mind.ask(question, requestKey, attached && preparing(attached)), true)
    },
  })
  holdQueue.current = queue.hold

  const lockedRef = useRef(locked)
  lockedRef.current = locked
  const queueRef = useRef(queue)
  queueRef.current = queue
  /** ask the last question again: the queue sends its own copy, so that none stays behind */
  const askAgain = useCallback(() => {
    const key = mindRef.current.lastKey()
    const held = queueRef.current.queued.find((m) => m.meta.requestKey === key)
    if (held) queueRef.current.sendNow(held.id)
    else {
      send(() => mindRef.current.stream.retry(), false)
      // another try of the typed question may go under another key
      if (recover.current?.key === key) recover.current.key = mindRef.current.lastKey()!
    }
  }, [send])
  const stream = useMemo<AskUniStreamHandle>(
    () => ({
      ...mind.stream,
      stop: () => {
        endStart()
        mind.stream.stop()
      },
      // "ask again" sends the message the queue took back, not a copy that leaves it there
      retry: () => {
        if (!lockedRef.current) askAgain()
      },
    }),
    [mind.stream, askAgain, endStart],
  )

  // a question that was never asked leaves no turn on screen. A queued one is back in the queue
  // already; a typed one goes back into the box, or first in line when the box holds the next
  // message by now
  // one the notice took back as it was about to leave, or held for a mode that was not saved, is
  // given back the same, without a word: the notice's card, or the mode button's line, says why
  const failed = named
    ? null
    : mind.code === MIND_NOT_PERMITTED
      ? 'withheld'
      : mind.code === MIND_MODE_NOT_SAVED
        ? 'unsaved'
        : (REFUSALS[mind.code ?? ''] ?? null)
  useEffect(() => {
    if (!failed) return
    const key = mindRef.current.lastKey()
    setRefusal(failed === 'withheld' || failed === 'unsaved' ? null : failed)
    endStart()
    mindRef.current.dismiss()
    // only one that never left is kept: a server that refused it would refuse it again
    if (failed === 'withheld' && sentJob.current?.key === key) setJob(sentJob.current!.job)
    // a job that waited on the file is typed words now: the person sends them again, or not
    const held = sentJob.current
    const last =
      failed === 'unsaved' && held?.key === key
        ? { key, question: held.job.text, attached: { skills: [], box: null } }
        : recover.current
    recover.current = null
    if (!last || last.key !== key) return
    const { question, attached } = last
    const taken =
      valueRef.current !== '' ||
      skills.selected.length > 0 ||
      queueRef.current.queued.length > 0 ||
      boxRef.current?.empty() === false
    if (taken) {
      queueRef.current.holdFirst(question, { requestKey: last.key, attached })
      return
    }
    setValue(question)
    attached.box?.restore()
    attached.skills.forEach(skills.toggle)
    // once for each failure
  }, [failed])

  // what becomes of a start nobody answered, or one a busy chat refused: each state is acted on
  // here, in the render that shows the queue and the place as they are with it
  useEffect(() => {
    if (!start) return
    // by its id: the queue may have sent the next message since this render
    const { id, requestKey, conversationId } = start
    if (blocked || named) {
      endStart(id)
      return
    }
    if (start.state === 'again') {
      // an undo has the file: it is sent once the file is back
      if (mind.held()) return
      if (!endStart(id)) return
      // the panel shows someone else by now: sending it again is the person's own press
      if ((sentFor.current?.() ?? 'same') !== 'same') return
      // its words were taken out of the queue meanwhile: they are not wanted any more
      if (start.queued && !queue.queued.some((m) => m.meta.requestKey === requestKey)) return
      // the same key: the server answers with the turn it opened, or says the chat is busy
      confirmed.current.add(requestKey)
      askAgain()
      // its words are open for editing: it is theirs to send, not to go by itself once closed
      if (!mindRef.current.turn.running) queueRef.current.hold()
      return
    }
    if (!unnamed || start.state !== 'asked') return
    const lost = mindRef.current.code === 'connection_lost'
    if (lost && confirmed.current.has(requestKey)) {
      endStart(id)
      return
    }
    // a chat with no name may exist by now, turn or no turn: only its key says which it is
    if (lost && conversationId === null) {
      updateStart(id, { state: 'again' })
      return
    }
    updateStart(id, { state: lost ? 'finding' : 'busy' })
    void readView().then(
      (view) => {
        const elsewhere = conversationId !== null && view.conversation?.id !== conversationId
        if (elsewhere || !view.liveTurn) endStart(id)
        // a turn that may be another request's is shown, never joined: joining stops its card
        else updateStart(id, lost ? { state: 'again' } : { other: view.liveTurn.id })
      },
      // out of reach: the thread keeps its "ask again"
      () => void endStart(id),
    )
  }, [
    start,
    blocked,
    named,
    unnamed,
    queue.queued,
    askAgain,
    endStart,
    updateStart,
    readView,
    mind.restoring,
    mind.held,
  ])

  const stopOther = useCallback(() => {
    if (!start?.other) return
    const { id, other } = start
    updateStart(id, { other: null })
    void hostRef.current!.routes.stop(other).then(
      () => {
        if (endStart(id)) mindRef.current.reload()
      },
      () => updateStart(id, { other }),
    )
  }, [start, updateStart])

  const compose = useCallback((text?: string) => {
    if (text !== undefined) setValue(text)
    setFocusTick((n) => n + 1)
  }, [])

  /** a question with nothing of the box: a preset, or a stored one asked again */
  const askBare = (
    question: string,
    names: readonly string[],
    box: MindAttached['box'] = null,
  ): void => {
    setMissingSkills([])
    setRefusal(null)
    const attached = { skills: names, box }
    const key = crypto.randomUUID()
    // one that is refused goes into the box, as a typed one does
    recover.current = { key, question, attached }
    send(() => mind.ask(question, key, preparing(attached)), false)
  }

  const request = (
    text: string,
    carried?: MindAttached['box'],
  ): ReturnType<MindSession['request']> => {
    // a preset of nothing asks nothing, and takes nothing from the box
    if (!text.trim()) {
      compose()
      return 'composer'
    }
    // what a preset takes of the box is fixed as it is asked for, however long it then waits
    const box = carried !== undefined ? carried : (boxRef.current?.preset?.() ?? null)
    // whom a question would be for is not known yet: it waits, as for a panel that opens
    if (phase === 'loading' || notice.disclosure.waiting) {
      presets.current.push({ text, box })
      return 'waiting'
    }
    const busy =
      locked ||
      mind.held() ||
      mind.stream.state.status === 'streaming' ||
      mind.stream.settling ||
      queueing
    if (!busy && !mind.review) {
      askBare(text, [], box)
      return 'sent'
    }
    // what the person has in the box is theirs: the preset waits beside it
    const own =
      box?.whole === true ||
      valueRef.current !== '' ||
      skills.selected.length > 0 ||
      boxRef.current?.empty() === false
    if (!own) {
      compose(text)
      return 'composer'
    }
    queue.setPaused(true)
    queue.enqueue(text, { requestKey: crypto.randomUUID(), attached: { skills: [], box } })
    return 'queued'
  }

  // the page around a web frame has a Mind panel of its own: it hears which of the two is showing
  // the chat, and what waits to be sent into it goes along
  const link = host?.link
  const words = JSON.stringify(
    queue.queued.slice(0, MIND_LINKED_MAX).map((m) => m.text.slice(0, MIND_LINKED_TEXT_MAX)),
  )
  // never one chat with the words of another, which the queue still shows for a render
  const inStep = owner === `${mind.conversationId ?? ''}:${mind.stream.resets}`
  useEffect(() => {
    if (!link || phase !== 'ready' || mind.moved || !inStep) return
    link.opened({ conversationId: mind.conversationId, queued: JSON.parse(words) as string[] })
  }, [link, phase, mind.moved, mind.conversationId, words, inStep])
  // from the first change until the run ends: a tool that only reads or asks changes nothing
  const editing = mind.stream.state.status === 'streaming' && mind.work.changes.length > 0
  useEffect(() => {
    link?.busy(editing)
  }, [link, editing])
  useEffect(() => {
    if (link && mind.moved && mind.conversationId) link.moved(mind.conversationId)
  }, [link, mind.moved, mind.conversationId])
  const holdRef = useRef(hold)
  holdRef.current = hold
  useEffect(
    () =>
      link?.onPlace(({ conversationId, queued }) => {
        if (conversationId === mindRef.current.conversationId) holdRef.current(queued)
      }),
    [link],
  )

  // what is handed out reads the panel as it is now, however long ago it was taken
  const requestRef = useRef(request)
  requestRef.current = request
  const requestPreset = useCallback((text: string) => requestRef.current(text), [])

  useEffect(() => {
    if (phase !== 'ready' || switching || notice.disclosure.waiting) return
    const next = presets.current.shift()
    if (!next) return
    requestRef.current(next.text, next.box)
    if (presets.current.length > 0) setTaken((n) => n + 1)
  }, [phase, switching, notice.disclosure.waiting, taken])

  return {
    host,
    lang,
    notice,
    phase,
    request: requestPreset,
    compose,
    focusTick,
    usage: mind.usage,
    rollBack: mind.rollBack,
    quoteOf: mind.quoteOf,
    mapsOf: mind.mapsOf,
    mapCount: mind.mapCount,
    stream,
    conversationId: mind.conversationId,
    title,
    moved: mind.moved,
    joined: mind.joined,
    work: mind.work,
    review: mind.review,
    modelChoice,
    actions: offered ? { enabled: true, ceiling: mode.ceiling, mode: mode.mode } : null,
    readOnly: offered && mode.ceiling === 'off',
    modeFailed,
    saveMode,
    noWebSearch,
    hasOlder: older.cursor !== undefined,
    openedAfter,
    value,
    setValue,
    queue,
    queueing,
    leftBehind: carried,
    locked,
    otherTurn: start?.other ?? null,
    stopOther,
    ask: (question, names) => {
      if (!question.trim() || locked || mind.held()) return false
      if (names) {
        askBare(question, names)
        return true
      }
      const attached = takeAttached()
      const key = crypto.randomUUID()
      recover.current = { key, question, attached }
      setMissingSkills([])
      setRefusal(null)
      send(() => mind.ask(question, key, preparing(attached)), false)
      return true
    },
    enqueue: (question) => {
      if (!question.trim()) return
      setMissingSkills([])
      setRefusal(null)
      queue.enqueue(question, { requestKey: crypto.randomUUID(), attached: takeAttached() })
    },
    skills,
    missingSkills,
    refusal,
    loadMessages,
    loadOlder,
    newChat,
    pick,
    bringBack,
    reopen: () => setAttempt((n) => n + 1),
  }
}
