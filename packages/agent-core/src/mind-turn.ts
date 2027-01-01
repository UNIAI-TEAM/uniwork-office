/**
 * The turn controller of the document Mind (UniWork ADR 0114). The server runs
 * the model loop; this side opens a turn, follows its segments, runs the
 * editor tools a segment stops at, and sends their results. It reports what
 * happens as `AgentLoop` does, so an editor's panel changes little.
 */
import {
  TOOL_ABORTED_OUTPUT,
  coerceArgumentFields,
  invalidArgumentFields,
  missingRequiredFields,
  sanitizeAgentPayload,
  type AgentLoopEvents,
  type AgentRunEnd,
  type AgentRunResult,
} from './loop'
import { MindRouteError, type MindEditorPort, type MindRoutes } from './mind-port'
import { RETRY_DELAYS_MS, delay, followSegment, type SegmentEnd } from './mind-segment'
import {
  MIND_CONTEXT_MAX_BYTES,
  MIND_QUESTION_MAX_RUNES,
  clipToBytes,
  fitResults,
  type MindMessage,
  type MindToolCall,
  type MindToolResult,
  type MindTurnStartRequest,
  type MindTurnStarted,
  type MindUsage,
} from './mind-types'
import type { AgentTokenUsage, AgentToolCall, ToolExecution } from './types'

export interface MindTurnEvents<TSnapshot = unknown> extends AgentLoopEvents<TSnapshot> {
  /** the server opened the turn: the chat's id and this panel's epoch */
  onStarted?(started: MindTurnStarted): void
  /** the stored answer, with its notice, citations and steps */
  onMessage?(message: MindMessage): void
  /** the chat is in another panel now: this one says so and runs nothing more */
  onMoved?(): void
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
}

const BEAT_MS = 20_000

interface Run {
  id: string
  abort: AbortController
  /** the answer streamed by the segment being followed */
  draft: string
  turnId?: string
  /** the server waits for this panel's results */
  parked: boolean
  mutated: boolean
  /** a tool is executing, or was when the run ended: what it changed is unknown */
  toolCutOff: boolean
}

/** results the server never acknowledged: the step ran here, and must not run again */
interface Unsent {
  requestKey: string
  turnId: string
  step: number
  results: MindToolResult[]
}

export class MindTurn<TSnapshot = unknown> {
  /** names this panel to the server; it grants nothing */
  readonly placeKey: string
  /** the server's count of the chat's moves as this panel last took it */
  epoch = 0
  private run: Run | null = null
  private beatTimer: ReturnType<typeof setInterval> | undefined
  private runs = 0
  /** counts the panel taking or letting go of the chat */
  private claim = 0
  private unsent: Unsent | undefined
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

  /** the person's stop: nothing more runs here, and the server is told */
  stop(): void {
    const run = this.run
    if (!run) return
    this.cut(run)
    if (run.turnId) void this.stopOnServer(run.turnId)
  }

  /** the panel took the chat at this epoch, and says it is there until released */
  hold(epoch: number): void {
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

  private launch(question: string, pending: boolean, options: MindSendOptions): Promise<void> {
    if (this.run) return Promise.resolve()
    const run: Run = {
      id: `mind-${this.placeKey}-${++this.runs}`,
      abort: new AbortController(),
      draft: '',
      parked: false,
      mutated: false,
      toolCutOff: false,
    }
    this.run = run
    try {
      this.options.events?.onRunStart?.(run.id)
    } catch (err) {
      // an editor's history hook must never stop the run it brackets
      console.warn('[mind-turn] onRunStart listener threw', err)
    }
    return this.drive(run, question, pending, options).catch((err: unknown) => this.fail(run, err))
  }

  private async drive(
    run: Run,
    question: string,
    pending: boolean,
    options: MindSendOptions,
  ): Promise<void> {
    const { routes, events } = this.options
    const request = this.startRequest(question, pending, options)
    // Something else is asked: the turn left waiting for lost results would
    // hold the chat until its wait ends.
    const left = this.unsent
    if (left && left.requestKey !== request.request_key) {
      this.unsent = undefined
      await this.stopOnServer(left.turnId)
    }
    const claim = this.claim
    // Never cut short by a stop: a start whose answer was lost has a turn on
    // the server, and only its id can stop it.
    const started = await this.persist(() => routes.start(request))
    // The place the turn was opened for is this panel's, unless it let go since.
    if (claim === this.claim) this.hold(started.epoch)
    const { signal } = run.abort
    if (signal.aborted) return this.stopOnServer(started.turn_id)
    const turnId = started.turn_id
    run.turnId = turnId
    events?.onStarted?.(started)
    let segment = started.segment
    for (;;) {
      const end = await this.follow(run, turnId, segment)
      if (!end) return
      if (end.event === 'error') throw new MindRouteError(end.code)
      if (end.event === 'done') return this.answered(run, end.message, end.usage)
      if (end.event === 'failed') return this.answered(run, end.message, end.usage, end.code)
      run.parked = true
      const held = this.unsent
      // a step whose results were lost is replayed: send them, never run it again
      const results =
        held?.turnId === turnId && held.step === end.step
          ? held.results
          : await this.runCalls(run, end.calls)
      if (!results) return
      this.unsent = { requestKey: request.request_key, turnId, step: end.step, results }
      const next = await this.persist(() => routes.results(turnId, end.step, results), signal)
      if (signal.aborted) return
      this.unsent = undefined
      run.parked = false
      segment = next.segment
      events?.onTurnEnd?.()
      run.draft = ''
    }
  }

  private startRequest(
    question: string,
    pending: boolean,
    options: MindSendOptions,
  ): MindTurnStartRequest {
    const { skill } = this.options.editor
    const asked = sanitizeAgentPayload(question)
    if ([...asked].length > MIND_QUESTION_MAX_RUNES) throw new MindRouteError('question_too_long')
    const chosen = this.options.model?.()
    return {
      request_key: options.requestKey ?? this.newKey(),
      question: asked,
      run_pending: pending,
      context: clipToBytes(
        sanitizeAgentPayload(skill.buildContext?.() ?? ''),
        MIND_CONTEXT_MAX_BYTES,
      ),
      tools: skill.tools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema,
        },
      })),
      place_key: this.placeKey,
      place_epoch: this.epoch,
      model: chosen?.model ?? '',
      effort: chosen?.effort ?? '',
      locale: this.options.locale(),
    }
  }

  /** the segment's stream up to what ends it; null once the run is over */
  private follow(run: Run, turnId: string, segment: number): Promise<SegmentEnd | null> {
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

  /** the step's calls, one at a time in the model's order; null once the run is over */
  private async runCalls(run: Run, calls: MindToolCall[]): Promise<MindToolResult[] | null> {
    const results: MindToolResult[] = []
    for (const call of calls) {
      const execution = await this.runCall(run, call)
      if (!execution) return null
      const { output, isError } = execution
      results.push({ tool_call_id: call.id, content: isError ? `Error: ${output}` : output })
    }
    return fitResults(results)
  }

  private async runCall(run: Run, call: MindToolCall): Promise<ToolExecution | null> {
    const { signal } = run.abort
    if (signal.aborted) return null
    const { editor, events } = this.options
    const tool = editor.skill.tools.find((t) => t.name === call.name)
    const refuse = (output: string): ToolExecution => {
      const execution: ToolExecution = { output, isError: true, summary: call.name }
      events?.onToolExecuted?.({ call: { id: call.id, name: call.name, input: {} }, execution })
      return execution
    }
    if (!tool) return refuse(`This editor has no tool named ${call.name}.`)
    if (call.needs_person) {
      return refuse(
        "This step needs the person's approval, which this panel cannot ask for; it was not run.",
      )
    }
    if (typeof call.input !== 'object' || call.input === null || Array.isArray(call.input)) {
      return refuse('The arguments are not a JSON object; the tool was not run.')
    }
    const input = coerceArgumentFields(tool, call.input as Record<string, unknown>)
    const wrong = [
      ...missingRequiredFields(tool, input).map((field) => `"${field}" is missing`),
      ...invalidArgumentFields(tool, input),
    ]
    if (wrong.length > 0) {
      return refuse(
        `The arguments do not match the tool's schema (${wrong.join('; ')}); the tool was not run.`,
      )
    }
    const toolCall: AgentToolCall = { id: call.id, name: call.name, input }
    events?.onToolStart?.(toolCall)
    const snapshot = run.mutated ? undefined : editor.captureSnapshot?.()
    run.toolCutOff = true
    let execution: ToolExecution | undefined
    try {
      execution = await orAborted(
        Promise.resolve(editor.skill.executeTool(toolCall, signal)),
        signal,
      )
    } catch (err) {
      execution = {
        output: err instanceof Error ? err.message : String(err),
        isError: true,
        summary: call.name,
      }
    }
    if (!execution || signal.aborted) {
      events?.onToolExecuted?.({
        call: toolCall,
        execution: { output: TOOL_ABORTED_OUTPUT, isError: true, summary: call.name },
      })
      return null
    }
    run.toolCutOff = false
    const firstChange = !!execution.mutated && !run.mutated
    if (execution.mutated) run.mutated = true
    events?.onToolExecuted?.({
      call: toolCall,
      execution,
      snapshotBefore: firstChange ? snapshot : undefined,
    })
    return execution
  }

  /** the server stored an answer; `failure` is why the turn behind it did not work */
  private answered(
    run: Run,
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
  private cut(run: Run): void {
    run.abort.abort()
    const result: AgentRunResult = { text: run.draft, cancelled: true, turnLimit: false }
    this.end(run, 'aborted', () => this.options.events?.onDone?.(result))
  }

  private fail(run: Run, err: unknown): void {
    if (this.run !== run) return
    const code = err instanceof MindRouteError ? err.code : undefined
    if (code === 'mind_moved') return this.moved()
    run.abort.abort()
    // A turn given up while it waits for this panel would hold the chat until
    // its wait ends. A lost connection keeps it: asking again sends the results.
    if (run.parked && run.turnId && code !== 'connection_lost' && code !== 'mind_turn_over') {
      this.unsent = undefined
      void this.stopOnServer(run.turnId)
    }
    const message = code ?? (err instanceof Error ? err.message : String(err))
    this.end(run, 'error', () => this.options.events?.onError?.(message, code))
  }

  /** every run ends once: onRunEnd, then onDone or onError */
  private end(run: Run, outcome: AgentRunEnd['outcome'], report: () => void): void {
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
    report()
  }

  /** send until the server answers: every turn route takes the same request twice */
  private async persist<T>(send: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await send()
      } catch (err) {
        if (err instanceof MindRouteError) throw err
        const wait = RETRY_DELAYS_MS[attempt]
        if (wait === undefined) throw new MindRouteError('connection_lost')
        await delay(wait, signal)
        if (signal?.aborted) throw err
      }
    }
  }

  private async stopOnServer(turnId: string): Promise<void> {
    try {
      await this.persist(() => this.options.routes.stop(turnId))
    } catch (err) {
      // the turn ends on the server at its own wait limit
      console.warn('[mind-turn] stop did not reach the server', err)
    }
  }
}

function tokenUsage(usage: MindUsage): AgentTokenUsage {
  const out: AgentTokenUsage = {}
  if (usage.input_tokens !== undefined) out.inputTokens = usage.input_tokens
  if (usage.output_tokens !== undefined) out.outputTokens = usage.output_tokens
  if (usage.cache_read_tokens !== undefined) out.cacheReadTokens = usage.cache_read_tokens
  if (usage.cache_write_tokens !== undefined) out.cacheWriteTokens = usage.cache_write_tokens
  return out
}

/** the work's value, or undefined as soon as the run is aborted */
function orAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const onAbort = (): void => resolve(undefined)
    if (signal.aborted) onAbort()
    signal.addEventListener('abort', onAbort)
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}
