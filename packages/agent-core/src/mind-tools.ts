/**
 * Runs the editor tools a Mind turn stops at: one at a time, in the model's order, only those the
 * server named, with arguments that fit the editor's own schema.
 */
import {
  TOOL_ABORTED_OUTPUT,
  coerceArgumentFields,
  invalidArgumentFields,
  missingRequiredFields,
  type AgentLoopEvents,
} from './loop'
import {
  MindRouteError,
  type MindChange,
  type MindEditorPort,
  type MindPlanStep,
  type MindReview,
} from './mind-port'
import { PICTURE_UNAVAILABLE, type MindPictures } from './mind-pictures'
import { fitResults, type MindToolCall, type MindToolResult, type MindToolSpec } from './mind-types'
import type { AgentToolCall, ToolExecution } from './types'

/**
 * The tool the panel answers itself in plan mode. The server offers it only then, and no edit tool
 * until it says the person approved.
 */
export const PRESENT_PLAN: MindToolSpec = {
  type: 'function',
  function: {
    name: 'present_plan',
    description:
      'Show the person the whole plan before changing the file: where, and what you would do there. One call for the whole request.',
    parameters: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: { where: { type: 'string' }, what: { type: 'string' } },
            required: ['where', 'what'],
          },
        },
      },
      required: ['steps'],
    },
  },
}

/** the longest the server counts a press */
const PERSON_WAIT_S = 30 * 60
/** what a press and its results need to still arrive in time */
const PRESS_MARGIN_MS = 60_000

/**
 * When a press on a step received now is too late: the server would count it as refused. A step
 * that does not say is already too late, as the time left may have rounded down to nothing.
 */
export function pressDeadline(expiresIn: number | undefined): number {
  if (expiresIn === undefined) return 0
  return Date.now() + Math.min(expiresIn, PERSON_WAIT_S) * 1000 - PRESS_MARGIN_MS
}

const NOT_AGREED =
  'The person did not agree to this step. Do not try it again; say what was left out.'
const FILE_CHANGED =
  'The file changed after the person was shown this edit, so it was not made. Read the file again and propose the edit once more.'
const STEP_GONE =
  'This step no longer waits for an answer here, or the file may no longer be edited; this edit was not made.'
const TOO_LATE =
  'The time the person gave this step ran out, so this edit was not made. Say which edits were made and which were not.'
const EARLIER_FAILED =
  'An earlier edit of the same approval failed, so this edit was not made. Say which edits were made and which were not.'
const NOT_SHOWN =
  'The editor could not show what these edits would change, so nothing was changed. Read the file again.'
const PLAN_STALE =
  'The file changed while the person was shown this plan, so it was not approved. Read the file again and present the plan once more.'

export interface MindToolRun<TSnapshot> {
  editor: MindEditorPort<TSnapshot>
  events: AgentLoopEvents<TSnapshot> | undefined
  signal: AbortSignal
  /** the bytes of the pictures the turn made, for the tools that put them in the file */
  pictures: MindPictures
  /** written as tools run: what the run has changed, and whether one is still running */
  effects: {
    mutated: boolean
    toolCutOff: boolean
    fileChanged: boolean
    /** the edits the person agreed to that were not made, as the card showed them, by call id */
    left: Map<string, MindChange[]>
  }
  /** draws the card and resolves with the person's press; absent when the panel draws none */
  review: ((review: MindReview) => Promise<boolean>) | undefined
  /** from `pressDeadline`, for the step in hand */
  deadline: number
  /**
   * Asks the server before an edit: rejects when the chat is no longer this panel's,
   * false when the step is no longer waiting here
   */
  stillHere(): Promise<boolean>
  /** what this panel knows of the same without asking: read right before an edit */
  holds(): boolean
}

const REFUSALS = {
  no: NOT_AGREED,
  changed: FILE_CHANGED,
  unshown: NOT_SHOWN,
  gone: STEP_GONE,
  late: TOO_LATE,
  failed: EARLIER_FAILED,
}
type Refusal = keyof typeof REFUSALS

/**
 * The one card of a step. Each edit it covers is made only while the card stands: the server still
 * waits for the step here, which is asked before every edit, and then, with nothing awaited before
 * the write, the place, the time and the file are as the card needs them (`fallen`). Once one is
 * not, or an edit failed, no later edit of the card runs.
 */
interface Card {
  refusal: Refusal | undefined
  /** the editor's own reason, where it could not show what a call would do */
  why?: string | undefined
  /** the file the card stands for: as the person saw it, then as its own edits left it */
  revision: string
}

/** the step's results, or null once the run is over */
export async function runCalls<TSnapshot>(
  run: MindToolRun<TSnapshot>,
  calls: MindToolCall[],
): Promise<MindToolResult[] | null> {
  const results: MindToolResult[] = []
  const add = (call: MindToolCall, output: string, isError?: boolean) =>
    results.push({ tool_call_id: call.id, content: isError ? `Error: ${output}` : output })
  // one id for two calls would let one preview stand for both, and no results would be taken
  if (new Set(calls.map((c) => c.id)).size < calls.length) {
    throw new MindRouteError('bad_response')
  }
  // every picture is in its place before a card is drawn or a tool runs
  const filled = await fillPictures(run, calls)
  if (!filled) return null
  const { unavailable } = filled
  // the calls one card covers: every edit of the step that waits for the person
  const held = heldCalls(
    run,
    filled.calls.filter((c) => !unavailable.has(c.id)),
  )
  let card: Card | null = null
  for (const call of filled.calls) {
    if (run.signal.aborted) return null
    if (call.name === PRESENT_PLAN.function.name && run.review) {
      const answer = await askPlan(run, call)
      if (!answer) return null
      add(call, answer.output, answer.isError)
      continue
    }
    const ready = held.get(call.id)
    if (ready) {
      // the reads before it have run: one card now, for all of them
      card ??= await askChanges(run, [...held.values()])
      if (!card) return null
      if (!card.refusal) {
        // last of what is awaited, and for every edit: the one before it took its time
        const waits = await run.stillHere()
        if (run.signal.aborted) return null
        if (!waits) card.refusal = 'gone'
      }
      if (card.refusal) {
        const why = card.why ? ` ${card.why}` : ''
        add(call, REFUSALS[card.refusal] + why, true)
        continue
      }
    }
    const execution = await runCall(run, call, ready && card, unavailable.has(call.id))
    if (!execution) return null
    // what this step changed itself does not make the card fall
    if (card && execution.mutated) card.revision = run.editor.revision()
    if (card && ready && execution.isError) card.refusal ??= 'failed'
    add(call, execution.output, execution.isError)
  }
  return fitResults(results)
}

/** the calls as the editor runs them, or null once the run is over */
async function fillPictures<TSnapshot>(
  run: MindToolRun<TSnapshot>,
  calls: MindToolCall[],
): Promise<{ calls: MindToolCall[]; unavailable: Set<string> } | null> {
  const unavailable = new Set<string>()
  const out: MindToolCall[] = []
  for (const call of calls) {
    // a plan is read by a person, and changes nothing
    if (call.name === PRESENT_PLAN.function.name || !run.pictures.names(call.input)) {
      out.push(call)
      continue
    }
    const filled = await orAborted(run.pictures.fill(call.input), run.signal)
    if (filled === undefined || run.signal.aborted) return null
    if (!filled) unavailable.add(call.id)
    out.push(filled ? { ...call, input: filled.input } : call)
  }
  return { calls: out, unavailable }
}

/** the arguments as the editor takes them, or why they cannot be */
function checked<TSnapshot>(
  run: MindToolRun<TSnapshot>,
  call: MindToolCall,
): { call: AgentToolCall } | { refusal: string } {
  const tool = run.editor.skill.tools.find((t) => t.name === call.name)
  if (!tool) return { refusal: `This editor has no tool named ${call.name}.` }
  if (typeof call.input !== 'object' || call.input === null || Array.isArray(call.input)) {
    return { refusal: 'The arguments are not a JSON object; the tool was not run.' }
  }
  const input = coerceArgumentFields(tool, call.input as Record<string, unknown>)
  const wrong = [
    ...missingRequiredFields(tool, input).map((field) => `"${field}" is missing`),
    ...invalidArgumentFields(tool, input),
  ]
  if (wrong.length > 0) {
    return {
      refusal: `The arguments do not match the tool's schema (${wrong.join('; ')}); the tool was not run.`,
    }
  }
  return { call: { id: call.id, name: call.name, input } }
}

/** the edits of the step a card can be drawn for, by call id */
function heldCalls<TSnapshot>(
  run: MindToolRun<TSnapshot>,
  calls: MindToolCall[],
): Map<string, AgentToolCall> {
  const held = new Map<string, AgentToolCall>()
  if (!run.review) return held
  for (const call of calls) {
    if (!call.needs_person || call.name === PRESENT_PLAN.function.name) continue
    const ready = checked(run, call)
    if ('call' in ready) held.set(call.id, ready.call)
  }
  return held
}

/** what the card shows of the file as it is now; null when not every edit can be shown */
async function look<TSnapshot>(
  run: MindToolRun<TSnapshot>,
  calls: AgentToolCall[],
  /** hears why a preview was refused, in the editor's words */
  why?: (reason: string) => void,
): Promise<{ changes: Array<[id: string, lines: MindChange[]]>; revision: string } | null> {
  const changes: Array<[string, MindChange[]]> = []
  try {
    // read first: a change while the editor looks is a change to what it shows
    const { editor } = run
    const revision = editor.revision()
    for (const [at, call] of calls.entries()) {
      const lines = await (editor.preview
        ? editor.preview(call)
        : editor.describe(call, calls.slice(0, at)))
      if (lines.length === 0) return null
      changes.push([call.id, lines.map((line) => shownLine(run.pictures, line))])
    }
    return { changes, revision }
  } catch (err) {
    console.warn('[mind-tools] preview failed', err)
    if (err instanceof Error) why?.(run.pictures.strip(err.message))
    return null
  }
}

function shownLine(pictures: MindPictures, line: MindChange): MindChange {
  return {
    where: pictures.strip(line.where),
    ...(line.before === undefined ? {} : { before: pictures.strip(line.before) }),
    ...(line.after === undefined ? {} : { after: pictures.strip(line.after) }),
  }
}

/** null once the run is over */
async function askChanges<TSnapshot>(
  run: MindToolRun<TSnapshot>,
  calls: AgentToolCall[],
): Promise<Card | null> {
  const fell = (refusal: Refusal, why?: string): Card => ({ refusal, why, revision: '' })
  let reason: string | undefined
  const shown = await look(run, calls, (said) => (reason = said))
  // a stop may have come while the editor looked
  if (run.signal.aborted) return null
  // what cannot be shown cannot be agreed to
  if (!shown) return fell('unshown', reason)
  const yes = await press(run, {
    kind: 'changes',
    changes: shown.changes.flatMap(([, lines]) => lines),
    fileChanged: run.effects.fileChanged,
  })
  if (yes === null) return null
  if (!yes) return fell('no')
  run.effects.left = new Map(shown.changes)
  // the card is of the file as it was: anything else now, and nothing runs
  const now = await look(run, calls)
  if (run.signal.aborted) return null
  run.effects.fileChanged = JSON.stringify(now) !== JSON.stringify(shown)
  return run.effects.fileChanged
    ? fell('changed')
    : { refusal: undefined, revision: shown.revision }
}

/** why an edit of the card may not be made at this moment; nothing may be awaited after it */
function fallen<TSnapshot>(run: MindToolRun<TSnapshot>, card: Card): Refusal | undefined {
  if (!run.holds()) return 'gone'
  if (Date.now() >= run.deadline) return 'late'
  if (run.editor.revision() === card.revision) return undefined
  run.effects.fileChanged = true
  return 'changed'
}

async function askPlan<TSnapshot>(
  run: MindToolRun<TSnapshot>,
  call: MindToolCall,
): Promise<{ output: string; isError?: boolean } | null> {
  const steps = planSteps(call.input)
  if (!steps)
    return { output: 'The plan needs a list of steps with where and what.', isError: true }
  // Where nothing is shown before an edit, the plan is all the person sees: it stands for the file
  // as it was. An editor with a preview leaves its plan as it was.
  const revision = run.editor.preview ? undefined : run.editor.revision()
  const yes = await press(run, {
    kind: 'plan',
    steps,
    ...(run.effects.fileChanged ? { fileChanged: true } : {}),
  })
  if (yes === null) return null
  run.effects.fileChanged = yes && revision !== undefined && run.editor.revision() !== revision
  if (run.effects.fileChanged) return { output: PLAN_STALE, isError: true }
  return yes
    ? { output: 'The person approved this plan. Carry it out now, without asking again.' }
    : {
        output:
          'The person did not agree to this plan. Do not change the file; say what you would have done.',
        isError: true,
      }
}

function planSteps(input: unknown): MindPlanStep[] | null {
  if (typeof input !== 'object' || input === null || !('steps' in input)) return null
  const { steps } = input
  if (!Array.isArray(steps) || steps.length === 0) return null
  const read = steps.map((s: unknown) =>
    typeof s === 'object' &&
    s !== null &&
    'where' in s &&
    'what' in s &&
    typeof s.where === 'string' &&
    typeof s.what === 'string'
      ? { where: s.where, what: s.what }
      : null,
  )
  return read.every((s): s is MindPlanStep => s !== null) ? read : null
}

/** the person's press, a refusal after too long, or null once the run is over */
async function press<TSnapshot>(
  run: MindToolRun<TSnapshot>,
  review: MindReview,
): Promise<boolean | null> {
  const wait = run.deadline - Date.now()
  if (wait <= 0) return false
  let expire: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>((resolve) => {
    expire = setTimeout(() => resolve(false), wait)
  })
  const yes = await orAborted(Promise.race([run.review!(review), late]), run.signal)
  clearTimeout(expire)
  if (yes === undefined || run.signal.aborted) return null
  // a tab that slept ran no timer: the clock says whether the press still counts
  return yes && Date.now() < run.deadline
}

async function runCall<TSnapshot>(
  run: MindToolRun<TSnapshot>,
  call: MindToolCall,
  /** the card the person agreed to, for an edit that needed it */
  card: Card | undefined | null,
  /** it names a picture that cannot be had */
  pictureless: boolean,
): Promise<ToolExecution | null> {
  const { editor, events, signal, effects } = run
  const refuse = (output: string): ToolExecution => {
    const execution: ToolExecution = { output, isError: true, summary: call.name }
    events?.onToolExecuted?.({ call: { id: call.id, name: call.name, input: {} }, execution })
    return execution
  }
  const ready = checked(run, call)
  if ('refusal' in ready) return refuse(ready.refusal)
  if (pictureless) return refuse(PICTURE_UNAVAILABLE)
  if (call.needs_person && !card) {
    return refuse(
      "This step needs the person's approval, which this panel cannot ask for; it was not run.",
    )
  }
  const toolCall = ready.call
  /** as the panel hears of it: a picture by its address, never by its bytes */
  const told: AgentToolCall = { ...toolCall, input: run.pictures.stripInput(toolCall.input) }
  const snapshot = effects.mutated ? undefined : editor.captureSnapshot?.()
  events?.onToolStart?.(told, snapshot)
  // after the snapshot, which may take its time: the write is next
  if (card) {
    card.refusal = fallen(run, card)
    if (card.refusal) return refuse(REFUSALS[card.refusal])
  }
  const lines = effects.left.get(call.id)
  effects.left.delete(call.id)
  effects.toolCutOff = true
  let execution: ToolExecution | undefined
  try {
    execution = await orAborted(Promise.resolve(editor.skill.executeTool(toolCall, signal)), signal)
  } catch (err) {
    execution = {
      output: err instanceof Error ? err.message : String(err),
      isError: true,
      summary: call.name,
    }
  }
  if (!execution || signal.aborted) {
    events?.onToolExecuted?.({
      call: told,
      execution: { output: TOOL_ABORTED_OUTPUT, isError: true, summary: call.name },
    })
    return null
  }
  execution = {
    ...execution,
    output: run.pictures.strip(execution.output),
    summary: run.pictures.strip(execution.summary),
  }
  effects.toolCutOff = false
  if (lines && execution.isError && !execution.mutated) effects.left.set(call.id, lines)
  const firstChange = !!execution.mutated && !effects.mutated
  if (execution.mutated) effects.mutated = true
  events?.onToolExecuted?.({
    call: told,
    execution,
    snapshotBefore: firstChange ? snapshot : undefined,
  })
  return execution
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
