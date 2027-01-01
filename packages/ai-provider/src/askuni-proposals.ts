/**
 * UNI-3062: what Mind proposes to change and the steps it took, as they cross main -> preload ->
 * renderer. One parser for both boundaries: main feeds it the server's rows (renamed to these
 * names), the preload feeds it main's. A row that does not fit is marked `clipped`, never cut in
 * silence, so a card shows exactly what would be applied or offers no button.
 */

export type AskUniWriteMode = 'ask' | 'plan' | 'auto'
export const ASKUNI_WRITE_MODES: readonly AskUniWriteMode[] = ['ask', 'plan', 'auto']
export const asAskUniWriteMode = (v: unknown): AskUniWriteMode | null =>
  ASKUNI_WRITE_MODES.find((m) => m === v) ?? null

/** the capabilities' `actions`: whether Mind may propose changes, the organization's ceiling, the clamped mode */
export interface AskUniActionsState {
  enabled: boolean
  /** off | ask | plan | auto; "" when the server says nothing */
  ceiling: string
  mode: string
}

export interface AskUniProposalRef {
  kind: string
  id: string
  title: string
}

export interface AskUniProposalField {
  field: string
  type: string
  /** plain JSON, bounded */
  from: unknown
  to: unknown
  options: string[]
}

export interface AskUniProposalPreview {
  target: AskUniProposalRef
  targets: AskUniProposalRef[]
  fields: AskUniProposalField[]
  body: string
  bodyTruncated: boolean
  refs: number[]
  sensitivity: string
  irreversible: boolean
  device: boolean
  audience: {
    visibility: string
    roomMembers: number
    notifies: AskUniProposalRef[]
    notifiesMore: boolean
  }
  /** the row carries a card of its own (units, process, plugin) */
  special: boolean
}

export interface AskUniProposal {
  id: string
  messageId: string
  position: number
  tool: string
  /** l0..l3 */
  level: string
  mode: string
  status: string
  canUndo: boolean
  errorCode: string
  /** RFC 3339 as the server wrote it: sent back untouched as `seen_updated_at` */
  updatedAt: string
  preview: AskUniProposalPreview
  result: {
    objectId: string
    href: string
    note: string
    skipped: { title: string; code: string }[]
    /** how many fields the apply changed */
    changed: number
  }
  /** a part did not fit the bounds: this app does not show the whole row */
  clipped: boolean
}

/** one tool step of a turn (kind "think": the thinking before the answer) */
export interface AskUniStep {
  tool: string
  label: string
  counts: Record<string, number>
  note: string
  thought: string
  kind: string
  pages: number[]
  ref: string
  range: string
}

export const ASKUNI_MAX_PROPOSALS = 100
export const ASKUNI_MAX_STEPS = 200
export const ASKUNI_MAX_THOUGHT = 20_000
const MAX_BODY = 20_000
const MAX_VALUE_TEXT = 4_000
const MAX_TITLE = 500
const MAX_ITEMS = 100
const MAX_KEYS = 20
const MAX_DEPTH = 3
const ID = /^[A-Za-z0-9_-]{1,128}$/

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
const obj = (v: unknown): Record<string, unknown> => (isObj(v) ? v : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const count = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0

/** a field's value as bounded JSON; `fit.clipped` is set when something had to be left out */
function value(v: unknown, fit: { clipped: boolean }, depth: number): unknown {
  if (v === null || v === undefined || typeof v === 'boolean') return v ?? null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string') {
    if (v.length > MAX_VALUE_TEXT) fit.clipped = true
    return v.slice(0, MAX_VALUE_TEXT)
  }
  if (depth >= MAX_DEPTH || typeof v !== 'object') {
    fit.clipped = true
    return null
  }
  if (Array.isArray(v)) {
    if (v.length > MAX_ITEMS) fit.clipped = true
    return v.slice(0, MAX_ITEMS).map((x) => value(x, fit, depth + 1))
  }
  const entries = Object.entries(v)
  if (entries.length > MAX_KEYS) fit.clipped = true
  return Object.fromEntries(
    entries.slice(0, MAX_KEYS).map(([k, x]) => [k, value(x, fit, depth + 1)]),
  )
}

/** text the card must show whole: cutting it marks the row */
const whole = (v: unknown, max: number, fit: { clipped: boolean }): string => {
  if (typeof v === 'string' && v.length > max) fit.clipped = true
  return text(v, max)
}

const refOf = (raw: unknown, fit: { clipped: boolean }): AskUniProposalRef => {
  const r = obj(raw)
  return { kind: text(r.kind, 32), id: text(r.id, 128), title: whole(r.title, MAX_TITLE, fit) }
}

/** null drops the row: without an id no button could name it */
export function asAskUniProposal(raw: unknown): AskUniProposal | null {
  const r = obj(raw)
  if (typeof r.id !== 'string' || !ID.test(r.id)) return null
  const p = obj(r.preview)
  const a = obj(p.audience)
  const res = obj(r.result)
  const fit = { clipped: r.clipped === true }
  const bounded = <T>(items: unknown[], map: (x: unknown) => T): T[] => {
    if (items.length > MAX_ITEMS) fit.clipped = true
    return items.slice(0, MAX_ITEMS).map(map)
  }
  const ref = (x: unknown) => refOf(x, fit)
  const preview: AskUniProposalPreview = {
    target: ref(p.target),
    targets: bounded(list(p.targets), ref),
    fields: bounded(list(p.fields), (x) => {
      const f = obj(x)
      return {
        field: whole(f.field, 64, fit),
        type: text(f.type, 32),
        from: value(f.from, fit, 0),
        to: value(f.to, fit, 0),
        options: bounded(list(f.options), (o) => whole(o, 128, fit)),
      }
    }),
    body: whole(p.body, MAX_BODY, fit),
    bodyTruncated: p.bodyTruncated === true,
    refs: bounded(list(p.refs), count),
    sensitivity: text(p.sensitivity, 64),
    irreversible: p.irreversible === true,
    device: p.device === true,
    audience: {
      visibility: text(a.visibility, 32),
      roomMembers: count(a.roomMembers),
      notifies: bounded(list(a.notifies), ref),
      notifiesMore: a.notifiesMore === true,
    },
    special: p.special === true,
  }
  return {
    id: r.id,
    messageId: text(r.messageId, 128),
    position: count(r.position),
    tool: text(r.tool, 64),
    level: text(r.level, 8),
    mode: text(r.mode, 8),
    status: text(r.status, 32),
    canUndo: r.canUndo === true,
    errorCode: text(r.errorCode, 64),
    updatedAt: text(r.updatedAt, 64),
    preview,
    result: {
      objectId: text(res.objectId, 128),
      href: text(res.href, 2000),
      note: text(res.note, 64),
      skipped: bounded(list(res.skipped), (x) => {
        const s = obj(x)
        return { title: text(s.title, MAX_TITLE), code: text(s.code, 64) }
      }),
      changed: count(res.changed),
    },
    clipped: fit.clipped,
  }
}

export const asAskUniProposals = (raw: unknown): AskUniProposal[] =>
  list(raw)
    .slice(0, ASKUNI_MAX_PROPOSALS)
    .map(asAskUniProposal)
    .filter((p): p is AskUniProposal => p !== null)

export function asAskUniStep(raw: unknown): AskUniStep | null {
  if (!isObj(raw)) return null
  const counts: Record<string, number> = {}
  for (const [k, v] of Object.entries(obj(raw.counts)).slice(0, MAX_KEYS)) {
    if (k.length <= 32) counts[k] = count(v)
  }
  return {
    tool: text(raw.tool, 64),
    label: text(raw.label, MAX_TITLE),
    counts,
    note: text(raw.note, MAX_VALUE_TEXT),
    thought: text(raw.thought, ASKUNI_MAX_THOUGHT),
    kind: text(raw.kind, 32),
    pages: list(raw.pages).slice(0, MAX_ITEMS).map(count),
    ref: text(raw.ref, 32),
    range: text(raw.range, 64),
  }
}

export const asAskUniSteps = (raw: unknown): AskUniStep[] =>
  list(raw)
    .slice(0, ASKUNI_MAX_STEPS)
    .map(asAskUniStep)
    .filter((s): s is AskUniStep => s !== null)

/** which answer the pressed row is in: main reads it again from there */
export interface AskUniAnswerRef {
  conversationId: string
  messageId: string
}

export interface AskUniProposalPress extends AskUniAnswerRef {
  proposalId: string
}

/** Apply and Skip name the version the card showed; the server runs no other one */
export interface AskUniProposalDecision extends AskUniProposalPress {
  seenUpdatedAt: string
}

export interface AskUniProposalEditRequest extends AskUniProposalPress {
  /** tool arguments the person changed; null clears a date */
  changes: Record<string, string | null>
}

export interface AskUniApplyManyRequest extends AskUniAnswerRef {
  ids: string[]
  /** every row the card showed, so a change to one of them stops the whole press */
  shown: { id: string; updatedAt: string }[]
}

/** undo the rows one apply-all applied, one after another, under the account that pressed */
export interface AskUniUndoManyRequest extends AskUniAnswerRef {
  ids: string[]
}

/**
 * `rows`: the rows as the server answered or as read again after a failure ([] = not read).
 * `error`: the server's proposal code, or unknown_outcome (the answer was lost: nothing is sent
 * again), signed_out, cancelled (another account or organization since the press), busy (another
 * command of the same row is running: this one was not sent), error. `refused`: of an undo of
 * several, the rows that were not put back, each with its code.
 */
export type AskUniProposalResult =
  | { ok: true; rows: AskUniProposal[] }
  | {
      ok: false
      error: string
      rows: AskUniProposal[]
      refused?: { id: string; code: string }[]
    }

const codeOrError = (v: unknown): string =>
  typeof v === 'string' && /^[a-z0-9_]{1,64}$/.test(v) ? v : 'error'

export function asAskUniProposalResult(raw: unknown): AskUniProposalResult {
  const r = obj(raw)
  const rows = asAskUniProposals(r.rows)
  if (r.ok === true) return { ok: true, rows }
  const refused = list(r.refused)
    .slice(0, ASKUNI_MAX_PROPOSALS)
    .flatMap((x) => {
      const entry = obj(x)
      return typeof entry.id === 'string' && ID.test(entry.id)
        ? [{ id: entry.id, code: codeOrError(entry.code) }]
        : []
    })
  return {
    ok: false,
    error: codeOrError(r.error),
    rows,
    ...(refused.length > 0 ? { refused } : {}),
  }
}

export type AskUniModeResult = { ok: true; mode: AskUniWriteMode } | { ok: false; error: string }

export function asAskUniModeResult(raw: unknown): AskUniModeResult {
  const r = obj(raw)
  const mode = asAskUniWriteMode(r.mode)
  if (r.ok === true && mode) return { ok: true, mode }
  return { ok: false, error: typeof r.error === 'string' ? r.error.slice(0, 64) : 'error' }
}
