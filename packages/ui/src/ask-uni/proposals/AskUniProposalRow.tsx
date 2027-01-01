import { useState } from 'react'
import type { ReactElement } from 'react'
import type { Lang } from '@genoffice/i18n'
import type { AskUniCitationKind, AskUniProposal } from '@genoffice/ai-provider/askuni'
import { KindIcon } from '../AskUniCitation'
import type { AskUniProposalApi } from './api'
import { AskUniProposalEdit } from './AskUniProposalEdit'
import { Icon, type IconName } from './icons'
import {
  applyLabelKey,
  attachedBefore,
  drawable,
  fieldLabel,
  formatValue,
  hasEditable,
  inAppHref,
  noTargets,
  toolName,
  type ProposalText,
} from './values'

/**
 * One change Mind proposes, as the web draws it (ask-uni-proposal-row.tsx). Presentational: the
 * card owns the calls. Every text from the model shows as plain text. A settled row folds into one
 * line with its details a click away; a plan step is approved from the card's footer.
 */

const SETTLED: Record<string, { icon: IconName; tone: string }> = {
  applied: { icon: 'done', tone: 'is-success' },
  rejected: { icon: 'skipped', tone: '' },
  undone: { icon: 'undo', tone: '' },
  expired: { icon: 'clock', tone: '' },
}
const RUNNING: Record<string, true> = { applying: true, undoing: true }
const STATUSES: Record<string, true> = {
  pending: true,
  applying: true,
  applied: true,
  rejected: true,
  failed: true,
  undoing: true,
  undone: true,
  expired: true,
  unknown: true,
}
const SAFE_CODE = /^[a-z_]+$/

export interface ProposalRowProps {
  proposal: AskUniProposal
  t: ProposalText
  lang: Lang
  /** a plan step that the footer approves */
  selectable: boolean
  selected: boolean
  /** actions are off: the row is history, with no button or checkbox */
  readOnly: boolean
  /** a call of the card is in flight */
  busy: boolean
  /** the words of the last refused call on this row */
  error: string
  lookup: AskUniProposalApi['lookup']
  /** "Sửa" is open: the card holds its batch buttons meanwhile */
  editing: boolean
  onEditing: (open: boolean) => void
  onToggle: () => void
  onApply: () => void
  onReject: () => void
  onUndo: () => void
  onEdit: (changes: Record<string, string | null>) => Promise<string | null>
  /** opens an in-app path of the server; resolves false when it did not open */
  onOpen: (p: AskUniProposal) => void
  onOpenWeb: () => void
}

/** where the row stands: a refusal, a call in flight, an unknown outcome or its settled state */
function StatusLine({
  proposal,
  t,
  error,
}: {
  proposal: AskUniProposal
  t: ProposalText
  error: string
}): ReactElement | null {
  const { status } = proposal
  let refused = error
  if (!refused && status === 'failed') {
    // a stored failure; an immediate one comes already worded by the card
    // putting a plugin's record back reads it again, so it is seldom somebody's edit that stops it
    const code =
      proposal.errorCode === 'undo_unavailable' && proposal.tool === 'unlink_app_object'
        ? 'undo_unavailable_object'
        : proposal.errorCode
    const text = SAFE_CODE.test(code) ? t(`error.${code}`) : ''
    refused = text && text !== `error.${code}` ? text : t('error.default')
  }
  if (refused) {
    return (
      <p role="alert" className="askuni-p-status askuni-p-refused">
        <Icon name="alert" />
        {refused}
      </p>
    )
  }
  if (RUNNING[status]) {
    return (
      <p role="status" className="askuni-p-status">
        <span className="askuni-p-spinner" aria-hidden="true" />
        {t(status)}
      </p>
    )
  }
  if (status === 'unknown' || !STATUSES[status]) {
    return (
      <p className="askuni-p-status">
        <Icon name="warning" className="is-warning" />
        {t(status === 'unknown' ? 'unknown' : 'unknown_status')}
      </p>
    )
  }
  const settled = SETTLED[status]
  if (!settled) return null
  return (
    <p className="askuni-p-status">
      <Icon name={settled.icon} className={settled.tone} />
      {t(`status.${status}`)}
    </p>
  )
}

/** what the row changes: the steps it uses, its fields, the words it posts and who sees them */
function Details({
  proposal,
  t,
  lang,
}: {
  proposal: AskUniProposal
  t: ProposalText
  lang: Lang
}): ReactElement {
  const { preview, tool } = proposal
  const assign = tool === 'assign_meeting_action_items'
  // a row that makes a new object has no old value; neither has a page edit's mode
  const creates =
    tool.startsWith('create_') || tool === 'schedule_meeting' || attachedBefore(proposal)
  const items = preview.targets.length > 0 ? preview.targets : [preview.target]
  const audience = preview.audience
  const listsVisibility = preview.fields.some((f) => f.field === 'visibility')
  const whoKey = `audience.${audience.visibility}`
  const whoText = t(whoKey, { count: audience.roomMembers })
  const who = !listsVisibility && SAFE_CODE.test(audience.visibility) && whoText !== whoKey
  const names = listsVisibility
    ? ''
    : audience.notifies
        .map((n) => n.title)
        .filter(Boolean)
        .join(', ')
  const notifies = names
    ? t(audience.notifiesMore ? 'notifies_more' : 'notifies', { names })
    : !listsVisibility && audience.notifiesMore
      ? t('notifies_others')
      : ''
  return (
    <>
      {preview.refs.length > 0 ? (
        <p className="askuni-p-quiet">
          {preview.refs.map((n) => t('uses_step', { n })).join(' · ')}
        </p>
      ) : null}
      {assign ? (
        <ul className="askuni-p-assign">
          {items.map((item, i) => {
            const who = preview.fields[2 * i]?.to
            const due = preview.fields[2 * i + 1]?.to
            return (
              <li key={`${item.id}-${i}`}>
                <span className="askuni-p-assign-title">{item.title}</span>
                {typeof who === 'string' && who ? (
                  <span>
                    <span className="askuni-v2-sr">{fieldLabel(t, 'assignee_id')}: </span>
                    {who}
                  </span>
                ) : null}
                {due ? (
                  <span className="askuni-p-chip">
                    <span className="askuni-v2-sr">{fieldLabel(t, 'due_date')}: </span>
                    {formatValue(due, 'date', 'due_date', t, lang, tool)}
                  </span>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : (
        <>
          {preview.targets.length > 0 ? (
            <ul className="askuni-p-targets">
              {preview.targets.map((target, i) => (
                <li key={`${target.id}-${i}`}>{target.title}</li>
              ))}
            </ul>
          ) : null}
          {preview.fields.length > 0 ? (
            <dl className="askuni-p-fields">
              {preview.fields.map((f, i) => (
                <div key={`${f.field}-${i}`}>
                  <dt>{fieldLabel(t, f.field, tool)}</dt>
                  <dd>
                    {creates || f.field === 'mode' ? null : (
                      <>
                        <span
                          className={
                            f.from === null || f.from === ''
                              ? 'askuni-p-old'
                              : 'askuni-p-old is-struck'
                          }
                        >
                          {formatValue(f.from, f.type, f.field, t, lang, tool)}
                        </span>
                        <Icon name="arrow" size={12} className="askuni-p-arrow" />
                        <span className="askuni-v2-sr">→ </span>
                      </>
                    )}
                    <span>{formatValue(f.to, f.type, f.field, t, lang, tool)}</span>
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </>
      )}
      {/* verbatim and inert: the words that will be posted, never parsed as markdown or html */}
      {preview.body !== '' ? <p className="askuni-p-body">{preview.body}</p> : null}
      {who || notifies ? (
        <p className="askuni-p-quiet">
          {t('audience_title')}: {[who ? whoText : '', notifies].filter(Boolean).join(' · ')}
        </p>
      ) : null}
    </>
  )
}

/** what a row needs said before Apply: its level-3 group, and that nothing undoes it */
function Notes({
  proposal,
  t,
}: {
  proposal: AskUniProposal
  t: ProposalText
}): ReactElement | null {
  const { sensitivity, irreversible } = proposal.preview
  const key = `sensitivity.${sensitivity}`
  const named = SAFE_CODE.test(sensitivity) && t(key) !== key ? t(key) : ''
  // a level-3 row always says why it waits, even with a group this app does not know
  const group = proposal.level === 'l3' ? named || t('sensitive_generic') : ''
  const never = irreversible && t('irreversible') !== group ? t('irreversible') : ''
  if (!group && !never) return null
  return (
    <p className="askuni-p-notes">
      {[group, never].filter(Boolean).map((text) => (
        <span key={text}>
          <Icon name="shield" className="is-warning" />
          {text}
        </span>
      ))}
    </p>
  )
}

/** the kind of a row's target, where the app already draws an icon for it: a project has none */
function targetKind(tool: string): AskUniCitationKind | null {
  if (tool === 'add_comment' || tool.includes('task')) return 'task'
  if (tool.includes('meeting')) return 'meeting'
  if (tool.includes('document')) return 'document'
  return tool === 'send_chat_message' ? 'chat' : null
}

function Target(props: { className: string; tool: string; title: string }): ReactElement {
  const kind = targetKind(props.tool)
  return (
    <span className={props.className}>
      {kind ? <KindIcon kind={kind} /> : null}
      {props.title}
    </span>
  )
}

export function AskUniProposalRow(props: ProposalRowProps): ReactElement {
  const { proposal, t, lang, readOnly, busy, error, editing } = props
  const [open, setOpen] = useState(false)
  const { preview, status } = proposal
  const shown = drawable(proposal)
  const assign = proposal.tool === 'assign_meeting_action_items'
  const bulk = assign ? 0 : preview.targets.length
  const name = toolName(t, lang, proposal)
  const pending = status === 'pending' && !readOnly
  const settled = SETTLED[status]
  // a link only to an in-app path: the href is data from the server
  const link = inAppHref(proposal.result.href)
  const openButton =
    link && (status === 'applied' || status === 'unknown') ? (
      <button
        type="button"
        className="askuni-p-icon-button"
        aria-label={t('open')}
        title={t('open')}
        onClick={() => props.onOpen(proposal)}
      >
        <Icon name="open" />
      </button>
    ) : null
  const webButton = (
    <button type="button" className="askuni-p-quiet-button" onClick={props.onOpenWeb}>
      <Icon name="open" />
      {t('app.open_web')}
    </button>
  )
  // an undo only puts back what was there, so a row this app cannot draw keeps it too
  const undoButton =
    status === 'applied' &&
    proposal.canUndo &&
    !preview.irreversible &&
    !preview.device &&
    !readOnly ? (
      <button
        type="button"
        className="askuni-p-icon-button"
        aria-label={t('undo')}
        title={t('undo')}
        disabled={busy}
        onClick={props.onUndo}
      >
        <Icon name="undo" />
      </button>
    ) : null

  if (settled) {
    const faded = status !== 'applied'
    return (
      <li className={faded ? 'askuni-p-row is-settled is-faded' : 'askuni-p-row is-settled'}>
        <div className="askuni-p-line">
          <Icon name={settled.icon} size={16} className={settled.tone} />
          <p className="askuni-p-line-name">
            <span className="askuni-p-tool">{name}</span>
            {preview.target.title && bulk === 0 && !assign && !preview.device ? (
              <Target
                className="askuni-p-target"
                tool={proposal.tool}
                title={preview.target.title}
              />
            ) : null}
          </p>
          <span className="askuni-p-quiet">{t(`status.${status}`)}</span>
          {shown ? openButton : null}
          {undoButton}
          {shown && !assign ? (
            <button
              type="button"
              className="askuni-p-icon-button"
              aria-label={t('details')}
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
            >
              <Icon name="chevron" className="askuni-p-chevron" />
            </button>
          ) : null}
        </div>
        {proposal.result.skipped.length > 0 && (status === 'applied' || status === 'undone') ? (
          <Skipped proposal={proposal} t={t} />
        ) : null}
        {attachedBefore(proposal) ? <p className="askuni-p-quiet">{t('already_linked')}</p> : null}
        {error ? <StatusLine proposal={proposal} t={t} error={error} /> : null}
        {shown && (assign || open) ? <Details proposal={proposal} t={t} lang={lang} /> : null}
        {shown ? null : (
          <>
            <p className="askuni-p-quiet">
              {t('app.unsupported')} {t('app.unsupported_next')}
            </p>
            <div className="askuni-p-actions">{webButton}</div>
          </>
        )}
      </li>
    )
  }

  if (!shown) {
    return (
      <li className="askuni-p-row">
        <p className="askuni-p-head">
          <span className="askuni-p-tool">{name}</span>
          {preview.target.title ? (
            <Target className="askuni-p-chip" tool={proposal.tool} title={preview.target.title} />
          ) : null}
        </p>
        <StatusLine proposal={proposal} t={t} error={error} />
        <p className="askuni-p-quiet">
          {t('app.unsupported')} {t('app.unsupported_next')}
        </p>
        <div className="askuni-p-actions">{webButton}</div>
      </li>
    )
  }

  const unreviewable = noTargets(proposal)
  return (
    <li className="askuni-p-row">
      {props.selectable && pending ? (
        <input
          type="checkbox"
          className="askuni-p-check"
          checked={props.selected}
          onChange={props.onToggle}
          aria-label={t('select_step', { n: proposal.position })}
        />
      ) : null}
      <div className="askuni-p-row-body">
        <p className="askuni-p-head">
          {props.selectable ? (
            <span className="askuni-p-quiet">{t('step_n', { n: proposal.position })}</span>
          ) : null}
          <span className="askuni-p-tool">{name}</span>
          {preview.target.title && bulk === 0 && !assign ? (
            <Target className="askuni-p-chip" tool={proposal.tool} title={preview.target.title} />
          ) : null}
        </p>
        <Notes proposal={proposal} t={t} />
        <Details proposal={proposal} t={t} lang={lang} />
        {attachedBefore(proposal) ? <p className="askuni-p-quiet">{t('already_linked')}</p> : null}
        <StatusLine proposal={proposal} t={t} error={error} />
        {unreviewable && pending ? (
          <p role="alert" className="askuni-p-refused">
            {t('no_targets')}
          </p>
        ) : null}
        {editing && pending ? (
          <AskUniProposalEdit
            proposal={proposal}
            t={t}
            lang={lang}
            busy={busy}
            lookup={props.lookup}
            onSave={props.onEdit}
            onDone={() => props.onEditing(false)}
          />
        ) : null}
        <div className="askuni-p-actions">
          {pending && !editing ? (
            <>
              {/* a plan step is approved with the plan; only a row of its own applies alone */}
              {props.selectable || unreviewable ? null : (
                <button
                  type="button"
                  className="askuni-p-primary"
                  disabled={busy}
                  onClick={props.onApply}
                >
                  <Icon name="check" />
                  {t(applyLabelKey(proposal))}
                </button>
              )}
              {hasEditable(proposal) ? (
                <button
                  type="button"
                  className="askuni-p-quiet-button"
                  disabled={busy}
                  onClick={() => props.onEditing(true)}
                >
                  <Icon name="pencil" />
                  {t('edit')}
                </button>
              ) : null}
              <button
                type="button"
                className="askuni-p-quiet-button"
                disabled={busy}
                onClick={props.onReject}
              >
                <Icon name="close" />
                {t('reject')}
              </button>
            </>
          ) : null}
          {/* no result yet: the object it names when there is a path, else the web's history */}
          {status === 'unknown' ? (openButton ?? webButton) : null}
        </div>
      </div>
    </li>
  )
}

/** what an applied or undone bulk row left alone, each with its reason */
function Skipped({ proposal, t }: { proposal: AskUniProposal; t: ProposalText }): ReactElement {
  const { status, result, preview } = proposal
  const total = status === 'applied' ? preview.targets.length : result.changed
  const list = result.skipped
    .map((k) => {
      const key = `skipped.reason.${k.code}`
      const reason = SAFE_CODE.test(k.code) && t(key) !== key ? t(key) : t('skipped.reason.default')
      return t('skipped.item', { title: k.title, reason })
    })
    .join(', ')
  return (
    <p className="askuni-p-status">
      <Icon name="warning" className="is-warning" />
      {t(`skipped.${status}`, {
        done: Math.max(total - result.skipped.length, 0),
        total,
        list,
      })}
    </p>
  )
}
