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
import type { MindEditorPort } from './mind-port'
import { fitResults, type MindToolCall, type MindToolResult } from './mind-types'
import type { AgentToolCall, ToolExecution } from './types'

export interface MindToolRun<TSnapshot> {
  editor: MindEditorPort<TSnapshot>
  events: AgentLoopEvents<TSnapshot> | undefined
  signal: AbortSignal
  /** written as tools run: what the run has changed, and whether one is still running */
  effects: { mutated: boolean; toolCutOff: boolean }
}

/** the step's results, or null once the run is over */
export async function runCalls<TSnapshot>(
  run: MindToolRun<TSnapshot>,
  calls: MindToolCall[],
): Promise<MindToolResult[] | null> {
  const results: MindToolResult[] = []
  for (const call of calls) {
    const execution = await runCall(run, call)
    if (!execution) return null
    const { output, isError } = execution
    results.push({ tool_call_id: call.id, content: isError ? `Error: ${output}` : output })
  }
  return fitResults(results)
}

async function runCall<TSnapshot>(
  run: MindToolRun<TSnapshot>,
  call: MindToolCall,
): Promise<ToolExecution | null> {
  const { editor, events, signal, effects } = run
  if (signal.aborted) return null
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
