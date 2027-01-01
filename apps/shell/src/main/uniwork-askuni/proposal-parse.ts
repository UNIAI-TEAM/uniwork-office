import {
  asAskUniProposals,
  asAskUniSteps,
  type AskUniProposal,
  type AskUniStep,
} from '../../shared/askuni-api'

/**
 * UNI-3062: the server's proposal rows and steps (snake_case) under the app's names, then through
 * the shared parser that bounds them (packages/ai-provider/src/askuni-proposals.ts).
 */

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
const obj = (v: unknown): Record<string, unknown> => (isObj(v) ? v : {})

function renamed(raw: unknown): unknown {
  if (!isObj(raw)) return null
  const preview = obj(raw.preview)
  const audience = obj(preview.audience)
  const result = obj(raw.result)
  return {
    id: raw.id,
    messageId: raw.message_id,
    position: raw.position,
    tool: raw.tool,
    level: raw.level,
    mode: raw.mode,
    status: raw.status,
    canUndo: raw.can_undo,
    errorCode: raw.error_code,
    updatedAt: raw.updated_at,
    preview: {
      target: preview.target,
      targets: preview.targets,
      fields: preview.fields,
      body: preview.body,
      bodyTruncated: preview.body_truncated,
      refs: preview.refs,
      sensitivity: preview.sensitivity,
      irreversible: preview.irreversible,
      device: preview.device,
      audience: {
        visibility: audience.visibility,
        roomMembers: audience.room_members,
        notifies: audience.notifies,
        notifiesMore: audience.notifies_more,
      },
      special: !!(preview.units || preview.process || preview.miniapp),
    },
    result: {
      objectId: result.object_id,
      href: result.href,
      note: result.note,
      skipped: result.skipped,
      changed: Array.isArray(result.changes) ? result.changes.length : 0,
    },
  }
}

/** the rows of a `proposal` event, a stored message or a command's answer; unreadable rows are dropped */
export const proposalsOf = (raw: unknown): AskUniProposal[] =>
  asAskUniProposals(Array.isArray(raw) ? raw.map(renamed) : [])

/** a stored message's steps: the server's names are the app's */
export const stepsOf = (raw: unknown): AskUniStep[] => asAskUniSteps(raw)
