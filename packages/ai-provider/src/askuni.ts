// The Ask UNI contract shared by the shell (Home) and the six editors (their
// AI panels): citation, error and notice sets, the v2 stream and REST shapes,
// the validators every preload runs on what main sends, and the editor
// family `uniwork:askuni-doc:*` with its preload installer. Pure TS: no
// electron or React import (the installer gets its electron objects injected).

import { installMindDocBridge } from './mind-doc'
import {
  asAskUniProposals,
  asAskUniSteps,
  type AskUniActionsState,
  type AskUniApplyManyRequest,
  type AskUniModeResult,
  type AskUniProposal,
  type AskUniProposalDecision,
  type AskUniProposalEditRequest,
  type AskUniProposalPress,
  type AskUniProposalResult,
  type AskUniStep,
  type AskUniUndoManyRequest,
  type AskUniWriteMode,
  ASKUNI_MAX_THOUGHT,
} from './askuni-proposals'

export * from './askuni-proposals'

export type AskUniLocale = 'vi' | 'en'

/** `other`: any kind the app has no row for (project, workload, email thread, ...) */
export type AskUniCitationKind = 'document' | 'task' | 'meeting' | 'chat' | 'member' | 'other'

export interface AskUniCitation {
  sourceId: string
  kind: AskUniCitationKind
  title: string
  quote: string
  href: string
}

/** the longest wait a rate-limit reply can ask the composer to count down */
export const ASKUNI_MAX_RETRY_AFTER_SEC = 3600

export type AskUniNotice = 'no_sources' | 'empty_answer'

export type AskUniErrorCode =
  | 'offline'
  | 'signed_out'
  | 'forbidden'
  | 'quota'
  | 'rate_limited'
  | 'disabled'
  | 'session'
  | 'error'

const KINDS: ReadonlySet<string> = new Set<AskUniCitationKind>([
  'document',
  'task',
  'meeting',
  'chat',
  'member',
  'other',
])
/** the P1 error codes (the v2 set adds the gateway codes, see AskUniV2ErrorCode) */
export const ASKUNI_ERROR_CODES: ReadonlySet<string> = new Set<AskUniErrorCode>([
  'offline',
  'signed_out',
  'forbidden',
  'quota',
  'rate_limited',
  'disabled',
  'session',
  'error',
])
const isStr = (v: unknown): v is string => typeof v === 'string'

/** a citation as main sent it, or null (dropped) when it is not one */
export function asAskUniCitation(raw: unknown): AskUniCitation | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  if (!isStr(c.kind) || !KINDS.has(c.kind)) return null
  if (!isStr(c.sourceId) || !isStr(c.title) || !isStr(c.quote) || !isStr(c.href)) return null
  return {
    sourceId: c.sourceId,
    kind: c.kind as AskUniCitationKind,
    title: c.title,
    quote: c.quote,
    href: c.href,
  }
}

// ---------------------------------------------------------------------------
// Ask UNI v2: the streamed answer (`POST /workspaces/{ws}/ai/ask/stream`) and
// the conversation REST routes. Main holds the session (bearer, SSE parse,
// bounds); the renderer gets validated events on its own webContents only.
// The P1 shapes stay in the shell (apps/shell/src/shared/askuni-api.ts).
// ---------------------------------------------------------------------------

export const ASKUNI_V2_CHANNELS = {
  /** handle: AskUniStreamRequest -> AskUniStreamStart */
  stream: 'uniwork:askuni:stream',
  /** handle: { requestId } -> { ok: true } | { ok: false, error } (own requests only) */
  streamCancel: 'uniwork:askuni:stream-cancel',
  /** main -> the asking webContents only: AskUniStreamEvent */
  streamEvent: 'uniwork:askuni:stream-event',
  /** handle: () -> AskUniFlags */
  flags: 'uniwork:askuni:flags',
  capabilities: 'uniwork:askuni:capabilities',
  conversations: 'uniwork:askuni:conversations',
  messages: 'uniwork:askuni:messages',
  rename: 'uniwork:askuni:rename',
  delete: 'uniwork:askuni:delete',
  proposalApply: 'uniwork:askuni:proposal-apply',
  proposalReject: 'uniwork:askuni:proposal-reject',
  proposalUndo: 'uniwork:askuni:proposal-undo',
  proposalUndoMany: 'uniwork:askuni:proposal-undo-many',
  proposalEdit: 'uniwork:askuni:proposal-edit',
  proposalApplyMany: 'uniwork:askuni:proposal-apply-many',
  modeSet: 'uniwork:askuni:mode-set',
  feedbackSet: 'uniwork:askuni:feedback-set',
  feedbackClear: 'uniwork:askuni:feedback-clear',
  lookup: 'uniwork:askuni:lookup',
} as const

/** the object a question is about (server AskUniFocusSDI kinds) */
export type AskUniFocusKind = 'task' | 'meeting' | 'email_thread' | 'document' | 'project' | 'room'
/** an object the asker @-mentions (server mention kinds) */
export type AskUniMentionKind = 'task' | 'meeting' | 'document' | 'project' | 'member'
/** every kind a picker can look up (focus + mention kinds) */
export type AskUniObjectKind = AskUniFocusKind | AskUniMentionKind

export const ASKUNI_FOCUS_KINDS: readonly AskUniFocusKind[] = [
  'task',
  'meeting',
  'email_thread',
  'document',
  'project',
  'room',
]
export const ASKUNI_MENTION_KINDS: readonly AskUniMentionKind[] = [
  'task',
  'meeting',
  'document',
  'project',
  'member',
]
export const ASKUNI_MAX_MENTIONS = 5
export const ASKUNI_MAX_TITLE = 80
export const ASKUNI_MAX_FEEDBACK_NOTE = 500
export const ASKUNI_MAX_LOOKUP_RESULTS = 20

/** '' = Auto (the server's default model) */
export type AskUniModel = '' | 'haiku' | 'sonnet' | 'opus'
export type AskUniEffort = 'low' | 'medium' | 'high'

export interface AskUniObjectRef<K extends string = AskUniObjectKind> {
  kind: K
  id: string
}

export interface AskUniStreamRequest {
  workspaceId: string
  conversationId?: string
  question: string
  locale: AskUniLocale
  focus?: AskUniObjectRef<AskUniFocusKind>
  /** at most ASKUNI_MAX_MENTIONS */
  mentions?: AskUniObjectRef<AskUniMentionKind>[]
  model?: AskUniModel
  effort?: AskUniEffort
  /** how Mind's changes are approved: what the mode button shows. Left out, the app sends `ask` */
  mode?: AskUniWriteMode
}

/**
 * The v2 error set: the P1 codes plus the server's `ai_*` gateway codes
 * (unknown codes map to `error`). `stream_ended` = the body ended without a
 * `done`; `cancelled` = the request was stopped (Stop, sign-out, a newer stream).
 */
export type AskUniV2ErrorCode =
  | AskUniErrorCode
  | 'provider_error'
  | 'provider_timeout'
  | 'cancelled'
  | 'output_invalid'
  | 'refused'
  | 'tool_not_allowed'
  | 'stream_ended'
  /** an editor asked about a local file that is not a UniWork document (askuni-doc only) */
  | 'not_bound'

/**
 * `stopped`: the answer was cut by a Stop and stored as far as it got. `interrupted`: the server
 * ended the run (a restart) and kept the partial text. `agent_failed` / `refused`: the run produced
 * no usable answer.
 */
export type AskUniV2Notice = AskUniNotice | 'stopped' | 'interrupted' | 'agent_failed' | 'refused'

/** every notice a v2 message may carry; main and the preload both validate against this one set */
export const ASKUNI_V2_NOTICES: ReadonlySet<string> = new Set<AskUniV2Notice>([
  'no_sources',
  'empty_answer',
  'stopped',
  'interrupted',
  'agent_failed',
  'refused',
])

export interface AskUniMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  citations: AskUniCitation[]
  notice?: AskUniV2Notice
  createdAt: string
  /** a stored answer's rows of what Mind proposes; absent when there are none */
  proposals?: AskUniProposal[]
  /** a stored answer's tool steps; absent when there are none */
  steps?: AskUniStep[]
  /** a stored question's attached skills, by name: asking it again reads their texts anew */
  skillNames?: string[]
  /** names of the files the question went with */
  fileNames?: string[]
}

export interface AskUniStreamUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

export type AskUniFailure = { ok: false; error: AskUniV2ErrorCode; retryAfterSeconds?: number }

export type AskUniStreamStart = { ok: true; requestId: string } | AskUniFailure

export type AskUniStreamEvent =
  | { type: 'run'; requestId: string; conversationId: string; runId: string }
  | {
      type: 'step'
      requestId: string
      round: number
      phase: 'tool' | 'retry'
      tool: string
      counts: Record<string, number>
      label?: string
      note?: string
      pages?: number[]
      ref?: string
      range?: string
    }
  /** every row of the turn as it stands; the last event wins */
  | { type: 'proposal'; requestId: string; proposals: AskUniProposal[] }
  /** more of the current model call's thinking summary */
  | { type: 'reasoning'; requestId: string; text: string }
  | { type: 'delta'; requestId: string; text: string }
  | { type: 'citations'; requestId: string; citations: AskUniCitation[] }
  | { type: 'done'; requestId: string; message: AskUniMessage; usage?: AskUniStreamUsage }
  | {
      type: 'error'
      requestId: string
      code: AskUniV2ErrorCode
      retryAfterSeconds?: number
      /** the server said no end of the run: a Stop not taken or made before the send, a broken stream */
      unconfirmed?: boolean
    }

export type AskUniStreamEventType = AskUniStreamEvent['type']
/** exactly one of these ends every request */
export const isAskUniTerminalEvent = (ev: AskUniStreamEvent): boolean =>
  ev.type === 'done' || ev.type === 'error'

export interface AskUniStreamCancelRequest {
  requestId: string
  /**
   * The person's Stop: the server ends the run, and the request still gets its terminal event.
   * Left out, the app only drops its connection and the run goes on at the server.
   */
  stop?: boolean
}
export type AskUniOkResult = { ok: true } | AskUniFailure

export interface AskUniFlags {
  /** the Mind flag (`ask_uni_agent`, or `ask_uni_stream` from an old server); false when unknown */
  streamEnabled: boolean
  /** the server says Mind is off: nothing asks, not the old pane either */
  mindOff?: boolean
}

// REST (main: S2)

export interface AskUniModelOption {
  key: Exclude<AskUniModel, ''>
  speed: number
  intelligence: number
  cost: number
  enabled: boolean
}
export interface AskUniCapabilities {
  enabled: boolean
  models: AskUniModelOption[]
  /** the model key Auto resolves to; '' when none */
  autoModel: string
  /** absent when the server says nothing about proposals */
  actions?: AskUniActionsState
}
/** where a conversation was last asked from: the server takes it from the session */
export type AskUniSurface = 'web' | 'app'

export interface AskUniConversation {
  /** absent for a conversation from before the server kept it */
  lastSurface?: AskUniSurface
  id: string
  title: string
  createdAt: string
  updatedAt: string
  /** the conversation read text the asker did not write */
  tainted?: boolean
}
export type AskUniFeedbackRating = 'up' | 'down'
export type AskUniFeedbackReason = 'wrong_facts' | 'missing_sources' | 'not_helpful' | 'other'

export interface AskUniWorkspaceRequest {
  workspaceId: string
}
export interface AskUniConversationRequest {
  conversationId: string
}
export interface AskUniRenameRequest {
  conversationId: string
  /** 1-ASKUNI_MAX_TITLE characters after trimming */
  title: string
}
export interface AskUniFeedbackRequest {
  conversationId: string
  messageId: string
  rating: AskUniFeedbackRating
  reason?: AskUniFeedbackReason
  /** at most ASKUNI_MAX_FEEDBACK_NOTE characters */
  note?: string
}
export interface AskUniFeedbackClearRequest {
  conversationId: string
  messageId: string
}
export interface AskUniLookupRequest {
  workspaceId: string
  kind: AskUniObjectKind
  query: string
}
export interface AskUniLookupItem {
  kind: AskUniObjectKind
  id: string
  title: string
  subtitle?: string
}

export type AskUniCapabilitiesResult = ({ ok: true } & AskUniCapabilities) | AskUniFailure
export type AskUniConversationsResult =
  { ok: true; conversations: AskUniConversation[] } | AskUniFailure
export type AskUniMessagesResult = { ok: true; messages: AskUniMessage[] } | AskUniFailure
/** at most ASKUNI_MAX_LOOKUP_RESULTS items */
export type AskUniLookupResult = { ok: true; items: AskUniLookupItem[] } | AskUniFailure

/** renderer-facing v2 methods on window.aiOffice */
export interface AskUniV2Bridge {
  /** starts a streamed answer; events arrive through onAskUniStreamEvent with this requestId */
  askUniStream(req: AskUniStreamRequest): Promise<AskUniStreamStart>
  askUniStreamCancel(req: AskUniStreamCancelRequest): Promise<AskUniOkResult>
  /** returns the unsubscribe */
  onAskUniStreamEvent(cb: (ev: AskUniStreamEvent) => void): () => void
  askUniFlags(): Promise<AskUniFlags>
  askUniCapabilities(req: AskUniWorkspaceRequest): Promise<AskUniCapabilitiesResult>
  askUniConversations(req: AskUniWorkspaceRequest): Promise<AskUniConversationsResult>
  askUniMessages(req: AskUniConversationRequest): Promise<AskUniMessagesResult>
  askUniRename(req: AskUniRenameRequest): Promise<AskUniOkResult>
  askUniDelete(req: AskUniConversationRequest): Promise<AskUniOkResult>
  askUniFeedbackSet(req: AskUniFeedbackRequest): Promise<AskUniOkResult>
  askUniFeedbackClear(req: AskUniFeedbackClearRequest): Promise<AskUniOkResult>
  askUniLookup(req: AskUniLookupRequest): Promise<AskUniLookupResult>
  askUniProposalApply(req: AskUniProposalDecision): Promise<AskUniProposalResult>
  askUniProposalReject(req: AskUniProposalDecision): Promise<AskUniProposalResult>
  askUniProposalUndo(req: AskUniProposalPress): Promise<AskUniProposalResult>
  askUniProposalEdit(req: AskUniProposalEditRequest): Promise<AskUniProposalResult>
  askUniProposalApplyMany(req: AskUniApplyManyRequest): Promise<AskUniProposalResult>
  askUniProposalUndoMany(req: AskUniUndoManyRequest): Promise<AskUniProposalResult>
  askUniModeSet(req: { mode: AskUniWriteMode }): Promise<AskUniModeResult>
}

// v2 validators the preload runs on every main reply / pushed event

const V2_CODES: ReadonlySet<string> = new Set<AskUniV2ErrorCode>([
  ...(ASKUNI_ERROR_CODES as ReadonlySet<AskUniErrorCode>),
  'provider_error',
  'provider_timeout',
  'cancelled',
  'output_invalid',
  'refused',
  'tool_not_allowed',
  'stream_ended',
  'not_bound',
])
const OBJECT_KINDS: ReadonlySet<string> = new Set<AskUniObjectKind>([
  ...ASKUNI_FOCUS_KINDS,
  ...ASKUNI_MENTION_KINDS,
])
const MODEL_KEYS: ReadonlySet<string> = new Set(['haiku', 'sonnet', 'opus'])
const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

function asRetry(v: unknown): { retryAfterSeconds?: number } {
  return isCount(v) ? { retryAfterSeconds: Math.min(ASKUNI_MAX_RETRY_AFTER_SEC, v) } : {}
}

/** a failure reply, or null when `raw` is not one */
function asFailure(raw: Record<string, unknown>): AskUniFailure | null {
  if (raw.ok !== false) return null
  const error = isStr(raw.error) && V2_CODES.has(raw.error) ? raw.error : 'error'
  return { ok: false, error: error as AskUniV2ErrorCode, ...asRetry(raw.retryAfterSeconds) }
}

const BAD: AskUniFailure = { ok: false, error: 'error' }

export function asAskUniMessage(raw: unknown): AskUniMessage | null {
  if (!isObj(raw)) return null
  if (!isStr(raw.id) || !isStr(raw.content) || !isStr(raw.createdAt)) return null
  if (raw.role !== 'user' && raw.role !== 'assistant') return null
  const proposals = asAskUniProposals(raw.proposals)
  const steps = asAskUniSteps(raw.steps)
  const skillNames = Array.isArray(raw.skillNames) ? raw.skillNames.filter(isStr) : []
  const fileNames = Array.isArray(raw.fileNames) ? raw.fileNames.filter(isStr) : []
  return {
    id: raw.id,
    role: raw.role,
    content: raw.content,
    ...(skillNames.length > 0 ? { skillNames } : {}),
    ...(fileNames.length > 0 ? { fileNames } : {}),
    ...(proposals.length > 0 ? { proposals } : {}),
    ...(steps.length > 0 ? { steps } : {}),
    citations: Array.isArray(raw.citations)
      ? raw.citations.map(asAskUniCitation).filter((c): c is AskUniCitation => c !== null)
      : [],
    ...(isStr(raw.notice) && ASKUNI_V2_NOTICES.has(raw.notice)
      ? { notice: raw.notice as AskUniV2Notice }
      : {}),
    createdAt: raw.createdAt,
  }
}

function asUsage(raw: unknown): AskUniStreamUsage | undefined {
  if (!isObj(raw)) return undefined
  const n = (v: unknown): number => (isCount(v) ? v : 0)
  return {
    inputTokens: n(raw.inputTokens),
    outputTokens: n(raw.outputTokens),
    cacheReadTokens: n(raw.cacheReadTokens),
    cacheWriteTokens: n(raw.cacheWriteTokens),
  }
}

export function asAskUniStreamStart(raw: unknown): AskUniStreamStart {
  if (!isObj(raw)) return BAD
  if (raw.ok === true && isStr(raw.requestId) && raw.requestId) {
    return { ok: true, requestId: raw.requestId }
  }
  return asFailure(raw) ?? BAD
}

/** the preload's check of a pushed event: null (dropped) when it is not one */
export function asAskUniStreamEvent(raw: unknown): AskUniStreamEvent | null {
  if (!isObj(raw) || !isStr(raw.requestId) || !raw.requestId) return null
  const requestId = raw.requestId
  switch (raw.type) {
    case 'run':
      return isStr(raw.conversationId) && isStr(raw.runId)
        ? { type: 'run', requestId, conversationId: raw.conversationId, runId: raw.runId }
        : null
    case 'step': {
      if (!isCount(raw.round) || (raw.phase !== 'tool' && raw.phase !== 'retry')) return null
      const counts: Record<string, number> = {}
      if (isObj(raw.counts)) {
        for (const [k, v] of Object.entries(raw.counts)) if (isCount(v)) counts[k] = v
      }
      return {
        type: 'step',
        requestId,
        round: raw.round,
        phase: raw.phase,
        tool: isStr(raw.tool) ? raw.tool : '',
        counts,
        ...(isStr(raw.label) && raw.label ? { label: raw.label } : {}),
        ...(isStr(raw.note) && raw.note ? { note: raw.note } : {}),
        ...(Array.isArray(raw.pages) && raw.pages.length > 0
          ? { pages: raw.pages.filter(isCount) }
          : {}),
        ...(isStr(raw.ref) && raw.ref ? { ref: raw.ref } : {}),
        ...(isStr(raw.range) && raw.range ? { range: raw.range } : {}),
      }
    }
    case 'proposal':
      return Array.isArray(raw.proposals)
        ? { type: 'proposal', requestId, proposals: asAskUniProposals(raw.proposals) }
        : null
    case 'reasoning':
      return isStr(raw.text)
        ? { type: 'reasoning', requestId, text: raw.text.slice(0, ASKUNI_MAX_THOUGHT) }
        : null
    case 'delta':
      return isStr(raw.text) ? { type: 'delta', requestId, text: raw.text } : null
    case 'citations':
      return Array.isArray(raw.citations)
        ? {
            type: 'citations',
            requestId,
            citations: raw.citations
              .map(asAskUniCitation)
              .filter((c): c is AskUniCitation => c !== null),
          }
        : null
    case 'done': {
      const message = asAskUniMessage(raw.message)
      if (!message) return null
      const usage = asUsage(raw.usage)
      return { type: 'done', requestId, message, ...(usage ? { usage } : {}) }
    }
    case 'error': {
      const code = isStr(raw.code) && V2_CODES.has(raw.code) ? raw.code : 'error'
      return {
        type: 'error',
        requestId,
        code: code as AskUniV2ErrorCode,
        ...asRetry(raw.retryAfterSeconds),
        ...(raw.unconfirmed === true ? { unconfirmed: true } : {}),
      }
    }
    default:
      return null
  }
}

export function asAskUniFlags(raw: unknown): AskUniFlags {
  return {
    streamEnabled: isObj(raw) && raw.streamEnabled === true,
    ...(isObj(raw) && raw.mindOff === true ? { mindOff: true } : {}),
  }
}

export function asAskUniOkResult(raw: unknown): AskUniOkResult {
  if (!isObj(raw)) return BAD
  if (raw.ok === true) return { ok: true }
  return asFailure(raw) ?? BAD
}

export function asAskUniCapabilitiesResult(raw: unknown): AskUniCapabilitiesResult {
  if (!isObj(raw)) return BAD
  if (raw.ok !== true) return asFailure(raw) ?? BAD
  if (typeof raw.enabled !== 'boolean' || !Array.isArray(raw.models)) return BAD
  const models = raw.models.flatMap((m): AskUniModelOption[] => {
    if (!isObj(m) || !isStr(m.key) || !MODEL_KEYS.has(m.key)) return []
    if (!isCount(m.speed) || !isCount(m.intelligence) || !isCount(m.cost)) return []
    if (typeof m.enabled !== 'boolean') return []
    return [
      {
        key: m.key as AskUniModelOption['key'],
        speed: m.speed,
        intelligence: m.intelligence,
        cost: m.cost,
        enabled: m.enabled,
      },
    ]
  })
  const actions = raw.actions
  return {
    ok: true,
    enabled: raw.enabled,
    models,
    autoModel: isStr(raw.autoModel) ? raw.autoModel : '',
    ...(isObj(actions)
      ? {
          actions: {
            enabled: actions.enabled === true,
            ceiling: isStr(actions.ceiling) ? actions.ceiling : '',
            mode: isStr(actions.mode) ? actions.mode : '',
          },
        }
      : {}),
  }
}

export function asAskUniConversationsResult(raw: unknown): AskUniConversationsResult {
  if (!isObj(raw)) return BAD
  if (raw.ok !== true) return asFailure(raw) ?? BAD
  if (!Array.isArray(raw.conversations)) return BAD
  const conversations = raw.conversations.flatMap((c): AskUniConversation[] =>
    isObj(c) && isStr(c.id) && isStr(c.title) && isStr(c.createdAt) && isStr(c.updatedAt)
      ? [
          {
            id: c.id,
            title: c.title,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
            ...(c.tainted === true ? { tainted: true } : {}),
            ...(c.lastSurface === 'web' || c.lastSurface === 'app'
              ? { lastSurface: c.lastSurface }
              : {}),
          },
        ]
      : [],
  )
  return { ok: true, conversations }
}

export function asAskUniMessagesResult(raw: unknown): AskUniMessagesResult {
  if (!isObj(raw)) return BAD
  if (raw.ok !== true) return asFailure(raw) ?? BAD
  if (!Array.isArray(raw.messages)) return BAD
  const messages = raw.messages.map(asAskUniMessage).filter((m): m is AskUniMessage => m !== null)
  return { ok: true, messages }
}

export function asAskUniLookupResult(raw: unknown): AskUniLookupResult {
  if (!isObj(raw)) return BAD
  if (raw.ok !== true) return asFailure(raw) ?? BAD
  if (!Array.isArray(raw.items)) return BAD
  const items = raw.items
    .flatMap((i): AskUniLookupItem[] =>
      isObj(i) && isStr(i.kind) && OBJECT_KINDS.has(i.kind) && isStr(i.id) && isStr(i.title)
        ? [
            {
              kind: i.kind as AskUniObjectKind,
              id: i.id,
              title: i.title,
              ...(isStr(i.subtitle) ? { subtitle: i.subtitle } : {}),
            },
          ]
        : [],
    )
    .slice(0, ASKUNI_MAX_LOOKUP_RESULTS)
  return { ok: true, items }
}

// ---------------------------------------------------------------------------
// Ask UNI in the editor AI panels: `uniwork:askuni-doc:*`. Main derives the
// workspace and the document from the asking tab's own bound file, so the
// editor request carries no workspace, focus or mention; conversations and
// feedback only reach ids main saw in a `run` event of that same editor.
// ---------------------------------------------------------------------------

export const ASKUNI_DOC_CHANNELS = {
  /** handle: AskUniDocStreamRequest -> AskUniStreamStart */
  stream: 'uniwork:askuni-doc:stream',
  /** handle: { requestId } -> AskUniOkResult (own requests only) */
  streamCancel: 'uniwork:askuni-doc:stream-cancel',
  /** main -> the asking editor only: AskUniStreamEvent */
  streamEvent: 'uniwork:askuni-doc:stream-event',
  /** handle: { conversationId } -> AskUniMessagesResult (this editor's conversations only) */
  messages: 'uniwork:askuni-doc:messages',
  feedbackSet: 'uniwork:askuni-doc:feedback-set',
  feedbackClear: 'uniwork:askuni-doc:feedback-clear',
  /** handle: () -> AskUniDocFlags */
  flags: 'uniwork:askuni-doc:flags',
} as const

/** the window key the editor preloads expose the bridge under */
export const ASKUNI_DOC_BRIDGE_KEY = 'uniworkAskUniDoc'

export interface AskUniDocStreamRequest {
  question: string
  /** the server's default (en) when absent */
  locale?: AskUniLocale
  model?: AskUniModel
  effort?: AskUniEffort
  conversationId?: string
}

/**
 * What the asking tab shows: `document` = a UniWork document (Ask UNI works),
 * `local` = a local file (save it to UniWork first), `hidden` = another
 * account's copy, `signed_out` = no UniWork session.
 */
export type AskUniDocBound = 'document' | 'local' | 'hidden' | 'signed_out'

export interface AskUniDocFlags {
  streamEnabled: boolean
  bound: AskUniDocBound
}

/** window.uniworkAskUniDoc in an editor renderer */
export interface AskUniDocBridge {
  askUniDocStream(req: AskUniDocStreamRequest): Promise<AskUniStreamStart>
  askUniDocStreamCancel(req: AskUniStreamCancelRequest): Promise<AskUniOkResult>
  /** returns the unsubscribe */
  onAskUniDocStreamEvent(cb: (ev: AskUniStreamEvent) => void): () => void
  askUniDocMessages(req: AskUniConversationRequest): Promise<AskUniMessagesResult>
  askUniDocFeedbackSet(req: AskUniFeedbackRequest): Promise<AskUniOkResult>
  askUniDocFeedbackClear(req: AskUniFeedbackClearRequest): Promise<AskUniOkResult>
  askUniDocFlags(): Promise<AskUniDocFlags>
}

const DOC_BOUND: ReadonlySet<string> = new Set<AskUniDocBound>([
  'document',
  'local',
  'hidden',
  'signed_out',
])

/** anything not shaped like AskUniDocFlags is "off, signed out" */
export function asAskUniDocFlags(raw: unknown): AskUniDocFlags {
  if (!isObj(raw)) return { streamEnabled: false, bound: 'signed_out' }
  return {
    streamEnabled: raw.streamEnabled === true,
    bound:
      isStr(raw.bound) && DOC_BOUND.has(raw.bound) ? (raw.bound as AskUniDocBound) : 'signed_out',
  }
}

/** the ipcRenderer surface the editor bridge uses (a test hands a fake) */
export interface AskUniDocIpc {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  on(channel: string, listener: (event: unknown, payload: unknown) => void): unknown
  removeListener(channel: string, listener: (event: unknown, payload: unknown) => void): unknown
}

/** the editor bridge over an ipcRenderer: only contract fields cross, every reply is validated */
export function createUniworkAskUniDocBridge(ipc: AskUniDocIpc): AskUniDocBridge {
  const C = ASKUNI_DOC_CHANNELS
  return {
    async askUniDocStream(req) {
      const r = (req ?? {}) as Partial<AskUniDocStreamRequest>
      return asAskUniStreamStart(
        await ipc.invoke(C.stream, {
          question: r.question,
          ...(r.locale !== undefined ? { locale: r.locale } : {}),
          ...(r.model !== undefined ? { model: r.model } : {}),
          ...(r.effort !== undefined ? { effort: r.effort } : {}),
          ...(r.conversationId !== undefined ? { conversationId: r.conversationId } : {}),
        }),
      )
    },
    async askUniDocStreamCancel(req) {
      const sent = { requestId: req?.requestId, ...(req?.stop === true ? { stop: true } : {}) }
      return asAskUniOkResult(await ipc.invoke(C.streamCancel, sent))
    },
    onAskUniDocStreamEvent(cb) {
      const listener = (_event: unknown, raw: unknown) => {
        const ev = asAskUniStreamEvent(raw)
        if (ev) cb(ev)
      }
      ipc.on(C.streamEvent, listener)
      return () => void ipc.removeListener(C.streamEvent, listener)
    },
    async askUniDocMessages(req) {
      return asAskUniMessagesResult(
        await ipc.invoke(C.messages, { conversationId: req?.conversationId }),
      )
    },
    async askUniDocFeedbackSet(req) {
      return asAskUniOkResult(
        await ipc.invoke(C.feedbackSet, {
          conversationId: req?.conversationId,
          messageId: req?.messageId,
          rating: req?.rating,
          ...(req?.reason !== undefined ? { reason: req.reason } : {}),
          ...(req?.note !== undefined ? { note: req.note } : {}),
        }),
      )
    },
    async askUniDocFeedbackClear(req) {
      return asAskUniOkResult(
        await ipc.invoke(C.feedbackClear, {
          conversationId: req?.conversationId,
          messageId: req?.messageId,
        }),
      )
    },
    async askUniDocFlags() {
      return asAskUniDocFlags(await ipc.invoke(C.flags))
    },
  }
}

/**
 * Called once from each editor preload with its electron objects (this
 * package imports no electron): exposes window.uniworkAskUniDoc, and the
 * document's Mind (window.uniworkMindDoc).
 */
export function installUniworkAskUniDocBridge(deps: {
  contextBridge: { exposeInMainWorld(key: string, api: unknown): void }
  ipcRenderer: AskUniDocIpc
}): void {
  const { ipcRenderer } = deps
  installMindDocBridge(deps)
  deps.contextBridge.exposeInMainWorld(
    ASKUNI_DOC_BRIDGE_KEY,
    createUniworkAskUniDocBridge({
      invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
      on: (channel, listener) => ipcRenderer.on(channel, listener),
      removeListener: (channel, listener) => ipcRenderer.removeListener(channel, listener),
    }),
  )
}

// the document Mind of the editors in the app
export * from './mind-doc'
