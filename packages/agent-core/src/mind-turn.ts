/**
 * The turn controller of the document Mind (UniWork ADR 0114). The server runs
 * the model loop; this side opens a turn, follows its segments, runs the
 * editor tools a segment stops at, and sends their results. It reports what
 * happens as `AgentLoop` does, so an editor's panel changes little.
 */
import {
  sanitizeAgentPayload,
  type AgentLoopEvents,
  type AgentRunEnd,
  type AgentRunResult,
} from './loop'
import {
  MindRouteError,
  type MindChange,
  type MindEditorPort,
  type MindReview,
  type MindRoutes,
} from './mind-port'
import { RETRY_DELAYS_MS, delay, followSegment, type SegmentEnd } from './mind-segment'
import { MindTurnLedger, type MindStart } from './mind-turn-ledger'
import {
  MIND_CONTEXT_MAX_BYTES,
  MIND_QUESTION_MAX_RUNES,
  clipToBytes,
  type MindMessage,
  type MindSkill,
  type MindTurnStartRequest,
  type MindTurnStarted,
  type MindUsage,
} from './mind-types'
import { MindPictures } from './mind-pictures'
import { PRESENT_PLAN, pressDeadline, runCalls } from './mind-tools'
import type { AgentTokenUsage } from './types'

export interface MindTurnEvents<TSnapshot = unknown> extends AgentLoopEvents<TSnapshot> {
  /** the server opened the turn: the chat's id and this panel's epoch */
  onStarted?(started: MindTurnStarted): void
  /** the stored answer, with its notice, citations and steps */
  onMessage?(message: MindMessage): void
  /** the chat is in another panel now: this one says so and runs nothing more */
  onMoved?(): void
  /** draw the card and resolve with the person's press; the turn waits for it */
  onReview?(review: MindReview): Promise<boolean>
  /** of the edits the person agreed to on the last card, these were not made */
  onEditsLeft?(changes: MindChange[]): void
}

export interface MindTurnOptions<TSnapshot = unknown> {
  routes: MindRoutes
  editor: MindEditorPort<TSnapshot>
  events?: MindTurnEvents<TSnapshot>
  /** the UI language, for what the server writes into history */
  locale(): string
  model?(): { model: string; effort: string }
  /** random ids: the panel's place key and each question's request key */
  newKey?(): string
}

export interface MindSendOptions {
  /** a queued message keeps the key it was queued with, so it is asked once */
  requestKey?: string
  /** the person started a new conversation: this is its first question */
  fresh?: boolean
  /**
   * Called before the question is asked, with its key: what goes with it besides its words is
   * read. Nothing is asked if the run ends meanwhile.
   */
  prepare?(requestKey: string): MindPrepared | void | Promise<MindPrepared | void>
  /**
   * Asked right before the question is sent, after everything it waited for: false means it may
   * not go any more, and it fails as `MIND_NOT_PERMITTED` without having been asked
   */
  permitted?(): boolean
}

/** the code of a question the editor no longer allowed to go as it was about to be sent */
export const MIND_NOT_PERMITTED = 'mind_not_permitted'

export interface MindPrepared {
  skills?: MindSkill[]
  fileNames?: string[]
  /** the panel's own words for what went with it; not sent */
  label?: string
  /** called only for a question that goes on, right before its context is read */
  commit?(): void
  /** called right before the first try to start: until then nothing of it can reach the server */
  asked?(): void
}

const BEAT_MS = 20_000

interface Run<TSnapshot> {
  id: string
  /** the editor this run started with: everything of it goes to that one, whatever the host hands over since */
  editor: MindEditorPort<TSnapshot>
  abort: AbortController
  /** the answer streamed by the segment being followed */
  draft: string
  turnId?: string
  /** its start, once sent; absent for a joined turn */
  start?: MindStart
  /** what goes with the question is still being read: nothing of it has reached the server */
  preparing?: boolean
  /** the editor was told that this run started, and is owed its end */
  told?: boolean
  /** the server waits for this panel's results */
  parked: boolean
  mutated: boolean
  /** a tool is executing, or was when the run ended: what it changed is unknown */
  toolCutOff: boolean
  /** the file changed under the last card, which the next one says */
  fileChanged: boolean
  /** agreed to on the last card and not made, by call id */
  left: Map<string, MindChange[]>
  /** a stop pressed before the server named the turn waits here for its answer */
  stopHeard?: (heard: boolean) => void
}

/** a turn that may still be running on the server */
interface OpenTurn {
  /** absent for a joined turn */
  requestKey: string | undefined
  turnId: string
}

export class MindTurn<TSnapshot = unknown> {
  /** names this panel to the server; it grants nothing */
  readonly placeKey: string
  /** the server's count of the chat's moves as this panel last took it */
  epoch = 0
  private run: Run<TSnapshot> | null = null
  private beatTimer: ReturnType<typeof setInterval> | undefined
  private runs = 0
  /** counts the panel taking or letting go of the chat */
  private claim = 0
  private open: OpenTurn | undefined
  /** a start got no answer on some try and was not answered since: a turn may be running unnamed */
  private unsure = false
  /** the stop on its way to the server, which a second press joins */
  private stopping: Promise<boolean> | null = null
  /** says which steps the editor may run */
  private readonly ledger = new MindTurnLedger()
  private readonly newKey: () => string

  constructor(private readonly options: MindTurnOptions<TSnapshot>) {
    this.newKey = options.newKey ?? (() => crypto.randomUUID())
    this.placeKey = this.newKey()
  }

  get running(): boolean {
    return this.run !== null
  }

  send(question: string, options: MindSendOptions = {}): Promise<void> {
    if (!question.trim()) return Promise.resolve()
    return this.launch(question, false, options)
  }

  /** run the job waiting on the file, with what the person added to it */
  runPending(question = '', options: MindSendOptions = {}): Promise<void> {
    return this.launch(question, true, options)
  }

  /**
   * The person's stop: nothing more runs here, and the server is told. Resolves false when the
   * server never confirmed it, so its turn may still be going.
   */
  stop(): Promise<boolean> {
    const run = this.run
    // a question still being prepared has nothing to stop on the server, and is not waited for
    if (!run || run.preparing) {
      if (run) this.cut(run)
      if (this.stopping) return this.stopping
      // a turn no stop has reached yet is asked again
      if (this.open) return this.hear(this.stopOnServer(this.open.turnId))
      return Promise.resolve(!this.unsure)
    }
    if (!run.turnId && run.start) this.ledger.stoppingStart(run.start)
    this.cut(run)
    return this.hear(
      run.turnId
        ? this.stopOnServer(run.turnId)
        : new Promise((resolve) => {
            run.stopHeard = resolve
          }),
    )
  }

  /** one answer for every press while a stop is on its way */
  private hear(stop: Promise<boolean>): Promise<boolean> {
    this.stopping = stop
    void stop.then(() => {
      if (this.stopping === stop) this.stopping = null
    })
    return stop
  }

  /**
   * The panel took the chat at this epoch, and says it is there until released. The server ends
   * what ran for the chat before a take.
   */
  hold(epoch: number): void {
    this.ledger.closeAll()
    this.stay(epoch)
  }

  private stay(epoch: number): void {
    this.claim++
    this.epoch = epoch
    this.beatTimer ??= setInterval(() => void this.beat(), BEAT_MS)
  }

  release(): void {
    this.claim++
    clearInterval(this.beatTimer)
    this.beatTimer = undefined
  }

  /** the chat moved: the server has stopped its turn already */
  moved(): void {
    // the server stopped its turn in the move, whether or not this panel still held the chat
    this.ledger.closeAll()
    this.open = undefined
    this.unsure = false
    const run = this.run
    if (!run && !this.beatTimer) return
    this.release()
    if (run) this.cut(run)
    this.options.events?.onMoved?.()
  }

  private async beat(): Promise<void> {
    const epoch = this.epoch
    try {
      await this.options.routes.beat(this.placeKey, epoch)
    } catch (err) {
      // a lost connection is not a move: the next beat says
      if (err instanceof MindRouteError && err.code === 'mind_moved' && epoch === this.epoch) {
        this.moved()
      }
    }
  }

  /**
   * Follow a turn that was running before this panel opened. Its editor is gone, so a step it
   * asks for is not run, now or after a later start that answers with it: the turn is stopped.
   */
  join(turnId: string, segment: number): Promise<void> {
    return this.begin((run) => {
      run.turnId = turnId
      // a chat runs one turn at a time: a start nobody answered can be no other
      this.unsure = false
      this.ledger.joined(turnId)
      this.open = { requestKey: undefined, turnId }
      return this.followTurn(run, turnId, segment)
    })
  }

  private launch(question: string, pending: boolean, options: MindSendOptions): Promise<void> {
    return this.begin((run) => this.drive(run, question, pending, options))
  }

  private begin(work: (run: Run<TSnapshot>) => Promise<void>): Promise<void> {
    if (this.run) return Promise.resolve()
    const run: Run<TSnapshot> = {
      editor: this.options.editor,
      id: `mind-${this.placeKey}-${++this.runs}`,
      abort: new AbortController(),
      draft: '',
      parked: false,
      mutated: false,
      toolCutOff: false,
      fileChanged: false,
      left: new Map(),
    }
    this.run = run
    try {
      this.options.events?.onRunStart?.(run.id)
    } catch (err) {
      // an editor's history hook must never stop the run it brackets
      console.warn('[mind-turn] onRunStart listener threw', err)
    }
    return work(run).catch((err: unknown) => {
      // a start the server refused opened no turn; a lost one may have
      run.stopHeard?.(!this.unsure && !this.open)
      this.fail(run, err)
    })
  }

  private async drive(
    run: Run<TSnapshot>,
    question: string,
    pending: boolean,
    options: MindSendOptions,
  ): Promise<void> {
    const { routes, events } = this.options
    const requestKey = options.requestKey ?? this.newKey()
    const { editor } = run
    run.told = true
    this.tell(() => editor.runStarted?.({ question: pending ? '' : question }))
    let prepared: MindPrepared | void = undefined
    if (editor.ready || options.prepare) {
      const held = this.claim
      /** stopped, or the panel let go of the chat, before anything was asked */
      const dropped = (): boolean => {
        if (!run.abort.signal.aborted && held === this.claim) return false
        run.stopHeard?.(true)
        this.cut(run)
        return true
      }
      run.preparing = true
      if (editor.ready) {
        await editor.ready()
        if (dropped()) return
      }
      prepared = await options.prepare?.(requestKey)
      run.preparing = false
      if (dropped()) return
      prepared?.commit?.()
    }
    const request = this.startRequest(question, pending, { ...options, requestKey }, editor)
    if (prepared?.skills && prepared.skills.length > 0) request.skills = prepared.skills
    if (prepared?.fileNames && prepared.fileNames.length > 0) {
      request.file_names = prepared.fileNames
    }
    if (options.fresh) {
      // the new conversation has no place yet, and the old one's is not its own
      this.release()
      this.epoch = 0
      request.place_epoch = 0
    }
    const claim = this.claim
    const { signal } = run.abort
    /** stopped, or the panel let go of the chat or took it again: nothing runs or opens here */
    const left = (): boolean => signal.aborted || claim !== this.claim
    // Something else is asked: the turn left behind must be over first, or a
    // later replay of it would find the chat moved on under its edits.
    const behind = this.open
    if (behind && behind.requestKey !== request.request_key) {
      if (!(await this.stopOnServer(behind.turnId))) throw new MindRouteError('connection_lost')
      // nothing is asked yet: a stop, or the panel letting go, ends it here
      if (left()) {
        run.stopHeard?.(true)
        this.cut(run)
        return
      }
    }
    // A start on its way is never cut short: its answer names the turn to stop. One that got no
    // answer is not sent again once left, as no route finds its turn without opening one.
    let lost = false
    let told = false
    const start = this.ledger.asking(request.request_key)
    run.start = start
    const started = await this.persist(
      () => {
        // before every try: what it waited for, and the wait between tries, may take long
        if (options.permitted && !options.permitted()) throw new MindRouteError(MIND_NOT_PERMITTED)
        if (!told) prepared?.asked?.()
        told = true
        return routes.start(request)
      },
      signal,
      () => (lost = true),
      left,
    ).catch(async (err: unknown) => {
      if (!lost) {
        this.ledger.refused(start)
        throw err
      }
      // the turn this key opened before, when an earlier answer named it
      const known = this.open?.requestKey === request.request_key ? this.open.turnId : undefined
      if (known && left() && (await this.stopOnServer(known))) return null
      // a try that got no answer may have opened the turn, whatever the next one says
      if (!known) this.unsure = true
      // an earlier try may have arrived: that it may not be tried again does not unask it
      throw err instanceof MindRouteError && err.code !== MIND_NOT_PERMITTED
        ? err
        : new MindRouteError('connection_lost')
    })
    if (!started) {
      run.stopHeard?.(true)
      this.cut(run)
      return
    }
    this.unsure = false
    this.ledger.started(start, started.turn_id, started.segment, started.state)
    const gone = left()
    if (claim === this.claim) {
      // a turn asked again names the place it was opened for, which is gone if
      // this panel has taken the chat since
      if (started.epoch < request.place_epoch) {
        this.ledger.close(started.turn_id)
        throw new MindRouteError('mind_turn_over')
      }
      this.stay(started.epoch)
    }
    this.open = { requestKey: request.request_key, turnId: started.turn_id }
    if (gone) {
      const heard = await this.stopOnServer(started.turn_id)
      run.stopHeard?.(heard)
      this.cut(run)
      return
    }
    run.turnId = started.turn_id
    this.tell(() => run.editor.turnNamed?.(started.turn_id))
    events?.onStarted?.(started)
    await this.followTurn(run, started.turn_id, started.segment)
  }

  /** segment after segment to the turn's end, or to a step the ledger refuses */
  private async followTurn(run: Run<TSnapshot>, turnId: string, first: number): Promise<void> {
    const { routes, events } = this.options
    const { editor } = run
    const { signal } = run.abort
    const pictures = new MindPictures((imageId) => routes.image(imageId))
    let segment = first
    for (;;) {
      const end = await this.follow(run, turnId, segment)
      // the stream may take a while to close, and the run be over by then
      if (!end || signal.aborted || this.run !== run) return
      if (end.event !== 'client_tools') this.forget(turnId)
      if (end.event === 'error') throw new MindRouteError(end.code)
      if (end.event === 'done') return this.answered(run, end.message, end.usage)
      if (end.event === 'failed') return this.answered(run, end.message, end.usage, end.code)
      run.parked = true
      const order = this.ledger.order(turnId, segment, end.step)
      if (order === 'refuse') {
        await this.stop()
        return
      }
      if (order !== 'run' && 'next' in order) {
        segment = order.next
      } else {
        let results = order === 'run' ? null : order.results
        if (!results) {
          const review = events?.onReview?.bind(events)
          const deadline = pressDeadline(end.expiresIn)
          // the card is of this step, in the place this panel holds now
          const { claim, epoch } = this
          const stillHere = async (): Promise<boolean> => {
            await this.persist(() => routes.beat(this.placeKey, epoch), signal)
            const waits = await this.persist(() => routes.stillWaiting(turnId, end.step), signal)
            return waits
          }
          const holds = (): boolean =>
            !signal.aborted && claim === this.claim && this.ledger.mayRun(turnId, end.step)
          results = await runCalls(
            { editor, events, signal, pictures, effects: run, review, deadline, stillHere, holds },
            end.calls,
          )
          if (!results) return
          this.tellLeft(run)
          this.ledger.ran(turnId, end.step, results)
        }
        const sent = results
        const next = await this.persist(() => routes.results(turnId, end.step, sent), signal)
        this.ledger.acknowledged(turnId, end.step, next.segment)
        this.ledger.heard(turnId, next.state)
        if (signal.aborted) return
        segment = next.segment
      }
      run.parked = false
      events?.onTurnEnd?.()
      run.draft = ''
    }
  }

  private startRequest(
    question: string,
    pending: boolean,
    options: MindSendOptions,
    editor: MindEditorPort<TSnapshot>,
  ): MindTurnStartRequest {
    const { skill } = editor
    const asked = sanitizeAgentPayload(question)
    if ([...asked].length > MIND_QUESTION_MAX_RUNES) throw new MindRouteError('question_too_long')
    const chosen = this.options.model?.()
    // before the tools: building the context is where a skill fixes what this run may do
    const context = clipToBytes(
      sanitizeAgentPayload(skill.buildContext?.() ?? ''),
      MIND_CONTEXT_MAX_BYTES,
    )
    const tools: MindTurnStartRequest['tools'] = skill.tools.map((tool) => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
    }))
    // the plan card needs what the preview cards need: an editor that shows what it would change
    if (editor.preview && this.options.events?.onReview) tools.push(PRESENT_PLAN)
    return {
      request_key: options.requestKey ?? this.newKey(),
      question: asked,
      run_pending: pending,
      context,
      tools,
      place_key: this.placeKey,
      place_epoch: this.epoch,
      model: chosen?.model ?? '',
      effort: chosen?.effort ?? '',
      locale: this.options.locale(),
      ...(options.fresh ? { new_conversation: true } : {}),
    }
  }

  /** the segment's stream up to what ends it; null once the run is over */
  private follow(run: Run<TSnapshot>, turnId: string, segment: number): Promise<SegmentEnd | null> {
    const { routes, events } = this.options
    return followSegment(routes, turnId, segment, run.abort.signal, {
      delta: (text) => {
        run.draft += text
        events?.onText?.(run.draft)
      },
      restart: () => {
        if (!run.draft) return
        run.draft = ''
        events?.onTurnReset?.()
        events?.onText?.('')
      },
      parked: () => {
        run.parked = true
      },
    })
  }

  /** the server stored an answer; `failure` is why the turn behind it did not work */
  private answered(
    run: Run<TSnapshot>,
    message: MindMessage,
    usage: MindUsage | undefined,
    failure?: string,
  ): void {
    const { events } = this.options
    if (message.content !== run.draft) events?.onText?.(message.content)
    const tokens = usage && tokenUsage(usage)
    if (tokens) events?.onUsage?.(tokens)
    events?.onMessage?.(message)
    if (failure) return this.end(run, 'error', () => events?.onError?.(failure, failure))
    const cancelled = message.notice === 'stopped'
    this.end(run, cancelled ? 'aborted' : 'done', () =>
      events?.onDone?.({
        text: message.content,
        cancelled,
        turnLimit: false,
        ...(tokens ? { usage: tokens } : {}),
      }),
    )
  }

  /** end a run from outside its own steps: a stop or a move */
  private cut(run: Run<TSnapshot>): void {
    run.abort.abort()
    const result: AgentRunResult = { text: run.draft, cancelled: true, turnLimit: false }
    this.end(run, 'aborted', () => this.options.events?.onDone?.(result))
  }

  private fail(run: Run<TSnapshot>, err: unknown): void {
    if (this.run !== run) return
    const code = err instanceof MindRouteError ? err.code : undefined
    if (code === 'mind_moved') return this.moved()
    run.abort.abort()
    if (code === 'mind_turn_over' && run.turnId) this.forget(run.turnId)
    // A turn given up while it waits for this panel would hold the chat until
    // its wait ends. A lost connection keeps it: asking again sends the results.
    else if (run.parked && run.turnId && code !== 'connection_lost') {
      void this.stopOnServer(run.turnId)
    }
    const message = code ?? (err instanceof Error ? err.message : String(err))
    this.end(run, 'error', () => this.options.events?.onError?.(message, code))
  }

  /** every run ends once: onRunEnd, then onDone or onError */
  private end(run: Run<TSnapshot>, outcome: AgentRunEnd['outcome'], report: () => void): void {
    if (this.run !== run) return
    this.run = null
    try {
      this.options.events?.onRunEnd?.(run.id, {
        mutated: run.mutated || run.toolCutOff,
        outcome,
      })
    } catch (err) {
      // an editor's history hook must never swallow the run's end
      console.warn('[mind-turn] onRunEnd listener threw', err)
    }
    if (run.told) {
      this.tell(() => run.editor.runEnded?.({ mutated: run.mutated || run.toolCutOff }))
    }
    this.tellLeft(run)
    report()
  }

  /** an editor's own bookkeeping must never stop a run, or swallow its end */
  private tell(hook: () => void): void {
    try {
      hook()
    } catch (err) {
      console.warn('[mind-turn] an editor hook threw', err)
    }
  }

  private tellLeft(run: Run<TSnapshot>): void {
    if (run.left.size === 0) return
    const changes = [...run.left.values()].flat()
    run.left.clear()
    this.options.events?.onEditsLeft?.(changes)
  }

  /** the turn is over on the server */
  private forget(turnId: string): void {
    this.ledger.close(turnId)
    if (this.open?.turnId === turnId) this.open = undefined
  }

  /** send until the server answers: every turn route takes the same request twice */
  private async persist<T>(
    send: () => Promise<T>,
    signal?: AbortSignal,
    unanswered?: () => void,
    /** whether what is sent no longer matters, so that it is not sent again */
    left?: () => boolean,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await send()
      } catch (err) {
        if (err instanceof MindRouteError) throw err
        unanswered?.()
        const wait = RETRY_DELAYS_MS[attempt]
        if (wait === undefined) throw new MindRouteError('connection_lost')
        await delay(wait, signal)
        if (signal?.aborted || left?.()) throw err
      }
    }
  }

  private async stopOnServer(turnId: string): Promise<boolean> {
    this.ledger.stopping(turnId)
    try {
      await this.persist(() => this.options.routes.stop(turnId))
      this.forget(turnId)
      return true
    } catch (err) {
      // the turn ends on the server at its own wait limit
      console.warn('[mind-turn] stop did not reach the server', err)
      return false
    }
  }
}

/** undefined when the server counted nothing */
function tokenUsage(usage: MindUsage): AgentTokenUsage | undefined {
  const out: AgentTokenUsage = {}
  if (usage.input_tokens !== undefined) out.inputTokens = usage.input_tokens
  if (usage.output_tokens !== undefined) out.outputTokens = usage.output_tokens
  if (usage.cache_read_tokens !== undefined) out.cacheReadTokens = usage.cache_read_tokens
  if (usage.cache_write_tokens !== undefined) out.cacheWriteTokens = usage.cache_write_tokens
  return Object.keys(out).length > 0 ? out : undefined
}
