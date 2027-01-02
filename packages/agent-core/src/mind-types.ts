/**
 * The wire of the document Mind's turn routes (UniWork ADR 0114): every JSON
 * shape the client sends or reads, and the checks on what it reads.
 */

export interface MindToolSpec {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

/** one skill sent with a question; the server takes at most three, `MIND_SKILLS_MAX_BYTES` together */
/** the server's cap on the attached file names of one question, and on the length of each */
export const MIND_FILES_MAX = 32
export const MIND_FILE_NAME_MAX_RUNES = 255

export interface MindSkill {
  name: string
  text: string
}

/** body of `POST …/mind/turns` */
export interface MindTurnStartRequest {
  /** the same key returns the turn it opened, so a lost response is safe to send again */
  request_key: string
  question: string
  /** run the next part of the job waiting on the file */
  run_pending: boolean
  /** what the editor shows of the open file: data, never instructions */
  context: string
  tools: MindToolSpec[]
  place_key: string
  place_epoch: number
  /** start over: the server binds a new conversation to the document and ignores this on a resend */
  new_conversation?: boolean
  /** the installed skills the person chose for this question, which history keeps by name */
  skills?: MindSkill[]
  /** names of the files that went with the question; history shows them, the model is not told */
  file_names?: string[]
  model: string
  effort: string
  locale: string
}

/** answer of the start and results routes: the segment to follow */
export interface MindTurnStarted {
  turn_id: string
  conversation_id: string
  epoch: number
  segment: number
  /** what the turn is now; an older server does not say */
  state?: string
}

/** one entry of `results`; the server takes exactly one per call of the step */
export interface MindToolResult {
  tool_call_id: string
  content: string
}

/** one event of a segment's stream; `id` is the cursor sent back as Last-Event-ID */
export interface MindFrame {
  id: number
  event: string
  data: unknown
}

export interface MindToolCall {
  id: string
  name: string
  input: unknown
  /** not to be run before the person agrees */
  needs_person: boolean
}

/** the stored answer, as Mind's own routes give it */
export interface MindMessage {
  id: string
  content: string
  /** set when the turn did not end in an ordinary answer: stopped, interrupted, refused… */
  notice?: string
  [field: string]: unknown
}

export interface MindUsage {
  input_tokens?: number
  output_tokens?: number
  cache_read_tokens?: number
  cache_write_tokens?: number
}

/** a picture the server made, as it hands it out: `data` is base64 */
export interface MindPicture {
  mime: string
  data: string
}

export type MindEvent =
  | { event: 'run' }
  | { event: 'delta'; text: string }
  | { event: 'step' }
  /** `expiresIn`: seconds the server still counts a press for, when a call waits for one */
  | { event: 'client_tools'; step: number; calls: MindToolCall[]; expiresIn?: number }
  | { event: 'done'; message: MindMessage; usage: MindUsage | undefined }
  | { event: 'error'; code: string }

/** the server's caps on what a panel sends (UniworkToolResult*, UniworkQuestion*) */
export const MIND_RESULT_MAX_BYTES = 64 * 1024
export const MIND_RESULTS_MAX_BYTES = 256 * 1024
export const MIND_CONTEXT_MAX_BYTES = MIND_RESULTS_MAX_BYTES
export const MIND_QUESTION_MAX_RUNES = 8000
export const MIND_SKILLS_MAX_BYTES = 16 * 1024

const CLIPPED = '\n[clipped: the rest is over the size limit]'

/** the text cut to `max` UTF-8 bytes, never inside a character, saying so */
export function clipToBytes(text: string, max: number): string {
  if (text.length * 3 <= max) return text
  const bytes = new TextEncoder().encode(text)
  if (bytes.length <= max) return text
  let end = max - CLIPPED.length
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--
  return new TextDecoder().decode(bytes.subarray(0, end)) + CLIPPED
}

/** each result, and all of them together, within what the server takes */
export function fitResults(results: MindToolResult[]): MindToolResult[] {
  const encoder = new TextEncoder()
  let total = 0
  for (const r of results) total += encoder.encode(r.content).length
  const cap =
    total > MIND_RESULTS_MAX_BYTES
      ? Math.min(MIND_RESULT_MAX_BYTES, Math.floor(MIND_RESULTS_MAX_BYTES / results.length))
      : MIND_RESULT_MAX_BYTES
  return results.map((r) => ({ ...r, content: clipToBytes(r.content, cap) }))
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function toolCall(value: unknown): MindToolCall | null {
  const call = record(value)
  if (!call || typeof call.id !== 'string' || !call.id || typeof call.name !== 'string') return null
  return {
    id: call.id,
    name: call.name,
    input: call.input,
    needs_person: call.needs_person === true,
  }
}

/**
 * A frame as the controller acts on it: `ignored` for an event it has no use
 * for, null for one it needs and cannot read.
 */
export function readMindEvent(frame: MindFrame): MindEvent | 'ignored' | null {
  const data = record(frame.data)
  switch (frame.event) {
    case 'run':
      return { event: 'run' }
    case 'step':
      return { event: 'step' }
    case 'delta':
      return typeof data?.text === 'string' ? { event: 'delta', text: data.text } : null
    case 'error':
      return { event: 'error', code: typeof data?.code === 'string' ? data.code : 'internal_error' }
    case 'done': {
      const message = record(data?.message)
      if (!message || typeof message.id !== 'string' || typeof message.content !== 'string') {
        return null
      }
      return {
        event: 'done',
        message: message as MindMessage,
        usage: record(data?.usage) ?? undefined,
      }
    }
    case 'client_tools': {
      const calls = Array.isArray(data?.calls) ? data.calls.map(toolCall) : []
      if (typeof data?.step !== 'number' || calls.length === 0) return null
      if (!calls.every((c): c is MindToolCall => c !== null)) return null
      const left = typeof data.expires_in === 'number' ? { expiresIn: data.expires_in } : {}
      return { event: 'client_tools', step: data.step, calls, ...left }
    }
    default:
      return 'ignored'
  }
}
