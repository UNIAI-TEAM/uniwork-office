import { LOCALE_TAGS, type Lang, type Params } from '@genoffice/i18n'
import type { AskUniProposal, AskUniProposalField } from '@genoffice/ai-provider/askuni'
import { askUniProposalText } from '../../strings-ask-uni-proposals'

/**
 * UNI-3062: how a proposal row reads, and what this app may do with it. Ported from the web's
 * packages/views/ai/ask-uni-proposal-values.ts. Everything off the wire is data: a word becomes a
 * translation key only when it is a plain snake_case word the strings know.
 */

export type ProposalText = (key: string, params?: Params) => string

export const proposalText =
  (lang: Lang): ProposalText =>
  (key, params) =>
    askUniProposalText(lang, key, params) ?? key

/** the text of a key, or `fallback` when the strings have none */
const known = (t: ProposalText, key: string, fallback: string): string =>
  askUniProposalText('en', key) === undefined ? fallback : t(key)

/** "…_one" for the languages' singular, "…_other" for everything else */
export const plural = (t: ProposalText, lang: Lang, key: string, count: number): string =>
  t(`${key}_${new Intl.PluralRules(LOCALE_TAGS[lang]).select(count) === 'one' ? 'one' : 'other'}`, {
    count,
  })

const SAFE_WORD = /^[a-z_]+$/
/** a value of a closed list: the server writes some statuses in capitals */
const SAFE_VALUE = /^[A-Za-z_]+$/
const NAME_KEYS = ['name', 'display_name', 'title', 'label'] as const

/** tools whose card is the web's own (tables, picks, a browser setting, a hand-off to the web's editor) */
const WEB_ONLY = new Set([
  'change_units',
  'edit_process',
  'publish_process',
  'create_process_samples',
  'change_miniapp',
  'set_device_setting',
  'create_office_document',
])
const LEVELS = new Set(['l0', 'l1', 'l2', 'l3'])

/** whether a value can be shown as it is (a shape this app cannot word must not be applied blind) */
function readable(v: unknown): boolean {
  if (v === null || v === undefined) return true
  if (Array.isArray(v)) return v.every(readable)
  if (typeof v !== 'object') return true
  const o = v as Record<string, unknown>
  return NAME_KEYS.some((k) => typeof o[k] === 'string' && o[k] !== '')
}

/**
 * Whether this app shows the whole row. A row it does not is named, sends the person to the web
 * and offers no button that would run it.
 */
export function drawable(p: AskUniProposal): boolean {
  return (
    !p.clipped &&
    // the server cut the text to fit its card: what would run is longer than what can be shown
    !p.preview.bodyTruncated &&
    !p.preview.device &&
    !p.preview.special &&
    !WEB_ONLY.has(p.tool) &&
    SAFE_WORD.test(p.tool) &&
    askUniProposalText('en', `tool.${p.tool}`) !== undefined &&
    LEVELS.has(p.level) &&
    p.preview.fields.every((f) => readable(f.from) && readable(f.to))
  )
}

/** a bulk row that lists no target cannot be reviewed, so it cannot be applied */
export const noTargets = (p: AskUniProposal): boolean =>
  p.tool === 'bulk_update_tasks' && p.preview.targets.length === 0

/** whether a press here may run the row, alone or with others */
export const applicable = (p: AskUniProposal): boolean => drawable(p) && !noTargets(p)

/** rows that apply only on their own button: level 3 and device rows */
export const ownApply = (p: AskUniProposal): boolean => p.level === 'l3' || p.preview.device

export function toolName(t: ProposalText, lang: Lang, p: AskUniProposal): string {
  const bulk = p.tool === 'assign_meeting_action_items' ? 0 : p.preview.targets.length
  if (bulk > 0) return plural(t, lang, 'bulk_title', bulk)
  return known(t, SAFE_WORD.test(p.tool) ? `tool.${p.tool}` : 'tool.other', t('tool.other'))
}

export function fieldLabel(t: ProposalText, field: string, tool = ''): string {
  if (!SAFE_WORD.test(field)) return field
  const byTool = `field_by_tool.${tool}.${field}`
  return askUniProposalText('en', byTool) === undefined
    ? known(t, `field.${field}`, field)
    : t(byTool)
}

/** a word of a closed list, else the word itself */
const word = (t: ProposalText, list: string, v: string): string =>
  SAFE_VALUE.test(v) ? known(t, `${list}.${v}`, v) : v

/** task, project, meeting and a scheduled mail each have a status vocabulary of their own */
function statusLabel(t: ProposalText, v: string, tool: string): string {
  if (tool.includes('scheduled_email')) return word(t, 'value.mail_status', v)
  if (tool.includes('meeting')) return word(t, 'value.meeting_status', v)
  if (tool.includes('project')) return word(t, 'value.project_status', v)
  return word(t, 'value.task_status', v)
}

function formatDate(raw: string, time: boolean, lang: Lang): string {
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return raw
  if (time) {
    return d.toLocaleString(LOCALE_TAGS[lang], { dateStyle: 'medium', timeStyle: 'short' })
  }
  // a bare date is a calendar day, not an instant: read it in UTC so no zone shifts it
  return d.toLocaleDateString(LOCALE_TAGS[lang], {
    dateStyle: 'medium',
    ...(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? { timeZone: 'UTC' } : {}),
  })
}

const SHARE_TOOLS = new Set([
  'share_document',
  'revoke_document_share',
  'set_document_workspace_access',
  'set_folder_contents_access',
  'transfer_document_owner',
  'approve_document_access_request',
  'request_document_access',
  'send_document_to_chat',
  'share_chat_file_as_document',
])
const SHARE_FIELDS = new Set(['level', 'share_level', 'previous_owner_level', 'items'])
const CHAT_ROOM_TOOLS = new Set([
  'create_chat_channel',
  'update_chat_channel',
  'update_chat_room_member',
])

/** which list an enum value of this field and tool is a word of, or null */
function enumList(field: string, tool: string): string | null {
  if (field === 'priority') return 'value.priority'
  if (field === 'reason' && tool === 'report_chat') return 'value.report_reason'
  if (field === 'mode' && tool === 'set_folder_contents_access') return 'folder_access_mode'
  if (field === 'mode') return 'content_mode'
  if ((field === 'visibility' || field === 'role') && CHAT_ROOM_TOOLS.has(tool)) {
    return `chat_${field}`
  }
  if (field === 'group') return 'value.status_group'
  if (field === 'direction' && tool === 'sync_chat_thread_task') return 'sync_direction'
  if (field === 'type' && tool.includes('dependency')) return 'dependency_type'
  if (field === 'decision' && tool === 'review_task_output') return 'output_decision'
  if (field === 'ask_uni_mode') return 'value.mode'
  if (['visibility', 'location', 'scope_type', 'locale', 'layout'].includes(field)) return field
  return null
}

/** a field's value as plain readable text; nothing here is ever rendered as markdown or html */
export function formatValue(
  v: unknown,
  type: string,
  field: string,
  t: ProposalText,
  lang: Lang,
  tool = '',
): string {
  if (v === null || v === undefined || v === '') return t('empty_value')
  const each = (x: unknown): string => formatValue(x, '', '', t, lang, tool)
  if (Array.isArray(v) && (field === 'section_order' || field === 'shown_sections')) {
    return v.map((x) => word(t, 'home_section', String(x))).join(', ')
  }
  if (SHARE_TOOLS.has(tool) && SHARE_FIELDS.has(field)) {
    if (typeof v === 'string') return word(t, 'value.share_level', v)
    if (Array.isArray(v)) {
      return v
        .map((x) => {
          const o = (x ?? {}) as Record<string, unknown>
          return typeof o.name === 'string' && typeof o.level === 'string'
            ? `${o.name}: ${word(t, 'value.share_level', o.level)}`
            : each(x)
        })
        .join(', ')
    }
  }
  if (Array.isArray(v)) return v.map(each).join(', ')
  if (typeof v === 'string') {
    if (field === 'outcome' && tool === 'set_feedback_outcome') {
      return word(t, 'feedback_outcome', v)
    }
    if (type === 'date' || type === 'datetime') return formatDate(v, type === 'datetime', lang)
    if (type === 'enum') {
      if (field === 'status' || field === 'category') return statusLabel(t, v, tool)
      if (field === 'format') return v.toUpperCase()
      if (field === 'to' && tool === 'move_email') {
        return known(t, `value.mail_folder.${v.toLowerCase()}`, v)
      }
      const list = enumList(field, tool)
      if (list) return word(t, list, v)
    }
    // the approved material is listed whole, one source a line, as plain text
    if (type === 'markdown' && field === 'sources') return v.replaceAll('**', '')
    // whole, however long: a press sends exactly what the card shows
    return v
  }
  if (typeof v === 'boolean' && SAFE_WORD.test(field)) {
    return known(t, `bool.${field}.${String(v)}`, String(v))
  }
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  const o = v as Record<string, unknown>
  for (const k of NAME_KEYS) {
    const name = o[k]
    if (typeof name === 'string' && name !== '') return name
  }
  return t('unreadable_value')
}

export type EditKind = 'text' | 'markdown' | 'date' | 'datetime' | 'enum' | 'object'

/** the control "Sửa" gives a field, or null when it stays read-only (the web's rule) */
export function editKind(f: AskUniProposalField, tool: string): EditKind | null {
  if (f.field === 'editor_ai' || f.field === 'sources') return null
  if (f.field.endsWith('_ids') || (f.type === 'text' && f.field.endsWith('_id'))) return null
  switch (f.type) {
    case 'text':
    case 'markdown':
      return typeof f.to === 'string' ? f.type : null
    case 'date':
    case 'datetime':
      return f.type
    case 'enum':
      return (f.field === 'status' && !tool.includes('project')) || f.options.length === 0
        ? null
        : 'enum'
    case 'person':
    case 'project':
      return Array.isArray(f.to) ? null : 'object'
    default:
      return null
  }
}

/** the tool argument `preview.body` stands for */
export const bodyArg = (tool: string): string =>
  tool === 'create_document' || tool === 'update_document'
    ? 'content'
    : tool === 'cancel_meeting'
      ? 'reason'
      : 'body'

export const applyLabelKey = (p: AskUniProposal): string =>
  p.tool === 'save_attachment_template' ? 'apply_save_template' : 'apply'

/** not a body the server cut to fit the card: saving it would cut the page */
export const bodyEditable = (p: AskUniProposal): boolean =>
  p.preview.body !== '' && !p.preview.bodyTruncated

export const hasEditable = (p: AskUniProposal): boolean =>
  p.tool !== 'assign_meeting_action_items' &&
  (bodyEditable(p) || p.preview.fields.some((f) => editKind(f, p.tool) !== null))

/** a record of a plugin attached before: the server says so with a draft whose "from" is its "to" */
export function attachedBefore(p: AskUniProposal): boolean {
  if (p.tool !== 'link_app_object') return false
  if (p.status === 'applied') return p.result.note === 'already_linked'
  const field = p.preview.fields[0]
  return p.status === 'pending' && field?.from != null && field.from === field.to
}

/** an in-app path of the server: never a URL, never markup */
export const inAppHref = (href: string): boolean => /^\/(?!\/)[^\\\s]*$/.test(href)

/** digits of a second under the millisecond, which Date.parse drops */
const underMs = (at: string): string => (/\.\d{3}(\d*)/.exec(at)?.[1] ?? '').padEnd(6, '0')

/** of two versions of a row, the newer one: answers may arrive out of order */
export function newer(old: AskUniProposal, row: AskUniProposal | undefined): AskUniProposal {
  if (!row) return old
  const diff = Date.parse(row.updatedAt) - Date.parse(old.updatedAt)
  return diff < 0 || (diff === 0 && underMs(row.updatedAt) < underMs(old.updatedAt)) ? old : row
}
