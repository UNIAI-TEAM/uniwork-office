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
import {
  MIND_CONTEXT_MAX_BYTES,
  MIND_QUESTION_MAX_RUNES,
  MIND_RESULTS_MAX_BYTES,
  MIND_RESULT_MAX_BYTES,
  readMindEvent,
  type MindEvent,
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
/** longer than the server's 45 s runner lease: following again is what takes over a dead node's turn */
const SILENCE_MS = 60_000
/** about a minute in all, again past the lease */
const RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000]
const CLIPPED = '\n[clipped: the rest is over the size limit]'

interface Run {
  id: string
  abort: AbortController
  /** the answer streamed by the segment being followed */
  draft: string
  turnId?: string
  mutated: boolean
  /** a tool is executing, or was when the run ended: what it changed is unknown */
  toolCutOff: boolean
}

type SegmentEnd = Extract<MindEvent, { event: 'client_tools' | 'done' | 'error' }>

export class MindTurn<TSnapshot = unknown> {
  /** names this panel to the server; it grants nothing */
  readonly placeKey: string
  /** the server's count of the chat's moves as this panel last took it */
  epoch = 0
  private run: Run | null = null
  private beatTimer: ReturnType<typeof setInterval> | undefined
  private runs = 0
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
    this.epoch = epoch
    this.beatTimer ??= setInterval(() => void this.beat(), BEAT_MS)
  }

  release(): void {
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
      mutated: false,
      toolCutOff: false,
    }
    this.run = run
    this.options.events?.onRunStart?.(run.id)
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
    // Never cut short by a stop: a start whose answer was lost has a turn on
    // the server, and only its id can stop it.
    const started = await this.persist(() => routes.start(request))
    const { signal } = run.abort
    if (signal.aborted) return this.stopOnServer(started.turn_id)
    run.turnId = started.turn_id
    this.hold(started.epoch)
    events?.onStarted?.(started)
    let segment = started.segment
    for (;;) {
      const end = await this.follow(run, started.turn_id, segment)
      if (!end) return
      if (end.event === 'error') throw new MindRouteError(end.code)
      if (end.event === 'done') return this.answered(run, end.message, end.usage)
      const results = await this.runCalls(run, end.calls)
      if (!results) return
      const next = await this.persist(
        () => routes.results(started.turn_id, end.step, results),
        signal,
      )
      if (signal.aborted) return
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
      context: clip(sanitizeAgentPayload(skill.buildContext?.() ?? ''), MIND_CONTEXT_MAX_BYTES),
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
  private async follow(run: Run, turnId: string, segment: number): Promise<SegmentEnd | null> {
    const { signal } = run.abort
    let after = 0
    let lost = 0
    while (!signal.aborted) {
      const stream = new AbortController()
      const drop = (): void => stream.abort()
      signal.addEventListener('abort', drop)
      let silent = false
      let silence: ReturnType<typeof setTimeout> | undefined
      const listen = (): void => {
        clearTimeout(silence)
        silence = setTimeout(() => {
          silent = true
          drop()
        }, SILENCE_MS)
      }
      try {
        listen()
        const frames = this.options.routes.events(turnId, segment, after, stream.signal)
        for await (const frame of frames) {
          if (signal.aborted) return null
          listen()
          if (frame.id > after) {
            after = frame.id
            lost = 0
          }
          const event = readMindEvent(frame)
          if (event === 'ignored') continue
          if (!event) throw new MindRouteError('bad_response')
          // a new run of the segment, or a step of the server's own, starts its text over
          if (event.event === 'run' || event.event === 'step') this.reset(run)
          else if (event.event === 'delta') {
            run.draft += event.text
            this.options.events?.onText?.(run.draft)
          } else return event
        }
      } catch (err) {
        if (err instanceof MindRouteError) throw err
      } finally {
        clearTimeout(silence)
        signal.removeEventListener('abort', drop)
      }
      if (silent || signal.aborted) continue
      // The stream closed or broke before the segment ended.
      const wait = RETRY_DELAYS_MS[lost++]
      if (wait === undefined) throw new MindRouteError('connection_lost')
      await delay(wait, signal)
    }
    return null
  }

  private reset(run: Run): void {
    if (!run.draft) return
    run.draft = ''
    this.options.events?.onTurnReset?.()
    this.options.events?.onText?.('')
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
    return fit(results)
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

  private answered(run: Run, message: MindMessage, usage: MindUsage | undefined): void {
    const { events } = this.options
    if (message.content !== run.draft) events?.onText?.(message.content)
    const tokens = usage && tokenUsage(usage)
    if (tokens) events?.onUsage?.(tokens)
    events?.onMessage?.(message)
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

/** the text cut to `max` UTF-8 bytes, never inside a character, saying so */
function clip(text: string, max: number): string {
  if (text.length * 3 <= max) return text
  const bytes = new TextEncoder().encode(text)
  if (bytes.length <= max) return text
  let end = max - CLIPPED.length
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--
  return new TextDecoder().decode(bytes.subarray(0, end)) + CLIPPED
}

/** each result, and all of them together, within what the server takes */
function fit(results: MindToolResult[]): MindToolResult[] {
  const encoder = new TextEncoder()
  let total = 0
  for (const r of results) total += encoder.encode(r.content).length
  const cap =
    total > MIND_RESULTS_MAX_BYTES
      ? Math.min(MIND_RESULT_MAX_BYTES, Math.floor(MIND_RESULTS_MAX_BYTES / results.length))
      : MIND_RESULT_MAX_BYTES
  return results.map((r) => ({ ...r, content: clip(r.content, cap) }))
}

/** resolves after `ms`, or at once on abort */
function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done)
  })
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
