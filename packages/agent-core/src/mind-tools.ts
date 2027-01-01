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
  'The file changed while this waited for the person, so nothing was changed. Read it again and propose the change once more.'
const STEP_GONE =
  'This step no longer waits for an answer here, or the file may no longer be edited; nothing was changed.'
const NOT_SHOWN =
  'The editor could not show what these edits would change, so nothing was changed. Read the file again.'

export interface MindToolRun<TSnapshot> {
  editor: MindEditorPort<TSnapshot>
  events: AgentLoopEvents<TSnapshot> | undefined
  signal: AbortSignal
  /** written as tools run: what the run has changed, and whether one is still running */
  effects: { mutated: boolean; toolCutOff: boolean; fileChanged: boolean }
  /** draws the card and resolves with the person's press; absent when the panel draws none */
  review: ((review: MindReview) => Promise<boolean>) | undefined
  /** from `pressDeadline`, for the step in hand */
  deadline: number
  /**
   * Asks the server just before an edit: rejects when the chat is no longer this panel's,
   * false when the step is no longer waiting here
   */
  stillHere(): Promise<boolean>
}

type Verdict = 'yes' | 'no' | 'changed' | 'unshown' | 'gone'

const REFUSALS: Record<Exclude<Verdict, 'yes'>, string> = {
  no: NOT_AGREED,
  changed: FILE_CHANGED,
  unshown: NOT_SHOWN,
  gone: STEP_GONE,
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
  // the calls one card covers: every edit of the step that waits for the person
  const held = heldCalls(run, calls)
  let verdict: Verdict | undefined
  for (const call of calls) {
    if (run.signal.aborted) return null
    if (call.name === PRESENT_PLAN.function.name && run.review && run.editor.preview) {
      const answer = await askPlan(run, call)
      if (!answer) return null
      add(call, answer.output, answer.isError)
      continue
    }
    const ready = held.get(call.id)
    if (ready) {
      // the reads before it have run: one card now, for all of them
      verdict ??= (await askChanges(run, [...held.values()])) ?? undefined
      if (!verdict) return null
      if (verdict !== 'yes') {
        add(call, REFUSALS[verdict], true)
        continue
      }
    }
    const execution = await runCall(run, call, !!ready)
    if (!execution) return null
    add(call, execution.output, execution.isError)
  }
  return fitResults(results)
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
  if (!run.review || !run.editor.preview) return held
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
): Promise<{ changes: MindChange[]; structure: string | undefined } | null> {
  const changes: MindChange[] = []
  try {
    for (const call of calls) {
      const lines = await run.editor.preview!(call)
      if (lines.length === 0) return null
      changes.push(...lines)
    }
    return { changes, structure: run.editor.structure?.() }
  } catch (err) {
    console.warn('[mind-tools] preview failed', err)
    return null
  }
}

/** null once the run is over */
async function askChanges<TSnapshot>(
  run: MindToolRun<TSnapshot>,
  calls: AgentToolCall[],
): Promise<Verdict | null> {
  const shown = await look(run, calls)
  // a stop may have come while the editor looked
  if (run.signal.aborted) return null
  // what cannot be shown cannot be agreed to
  if (!shown) return 'unshown'
  const yes = await press(run, {
    kind: 'changes',
    changes: shown.changes,
    fileChanged: run.effects.fileChanged,
  })
  if (yes === null) return null
  if (!yes) return 'no'
  // the server is asked first, so that nothing is awaited on the network once the file is looked at
  const waits = await run.stillHere()
  if (run.signal.aborted) return null
  if (!waits) return 'gone'
  // the card is of the file as it was: anything else now, and nothing runs
  const now = await look(run, calls)
  if (run.signal.aborted) return null
  run.effects.fileChanged = JSON.stringify(now) !== JSON.stringify(shown)
  if (run.effects.fileChanged) return 'changed'
  return Date.now() < run.deadline ? 'yes' : 'no'
}

async function askPlan<TSnapshot>(
  run: MindToolRun<TSnapshot>,
  call: MindToolCall,
): Promise<{ output: string; isError?: boolean } | null> {
  const steps = planSteps(call.input)
  if (!steps)
    return { output: 'The plan needs a list of steps with where and what.', isError: true }
  const yes = await press(run, { kind: 'plan', steps })
  if (yes === null) return null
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
  agreed: boolean,
): Promise<ToolExecution | null> {
  const { editor, events, signal, effects } = run
  const refuse = (output: string): ToolExecution => {
    const execution: ToolExecution = { output, isError: true, summary: call.name }
    events?.onToolExecuted?.({ call: { id: call.id, name: call.name, input: {} }, execution })
    return execution
  }
  const ready = checked(run, call)
  if ('refusal' in ready) return refuse(ready.refusal)
  if (call.needs_person && !agreed) {
    return refuse(
      "This step needs the person's approval, which this panel cannot ask for; it was not run.",
    )
  }
  const toolCall = ready.call
  events?.onToolStart?.(toolCall)
  const snapshot = effects.mutated ? undefined : editor.captureSnapshot?.()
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
      call: toolCall,
      execution: { output: TOOL_ABORTED_OUTPUT, isError: true, summary: call.name },
    })
    return null
  }
  effects.toolCutOff = false
  const firstChange = !!execution.mutated && !effects.mutated
  if (execution.mutated) effects.mutated = true
  events?.onToolExecuted?.({
    call: toolCall,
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
