import { useState } from 'react'
import type { ReactElement } from 'react'
import type { Lang } from '@genoffice/i18n'
import type { AskUniProposal, AskUniProposalResult } from '@genoffice/ai-provider/askuni'
import { askUniText } from '../../strings-ask-uni'
import { UniAiMark } from '../../UniAiMark'
import type { AskUniProposalApi } from './api'
import { BatchUndoBar } from './AskUniProposalBatch'
import { AskUniProposalRow } from './AskUniProposalRow'
import { Icon } from './icons'
import type { ProposalPatches } from './use-proposal-patches'
import {
  applicable,
  inAppHref,
  newer,
  ownApply,
  plural,
  proposalText,
  type ProposalText,
} from './values'
import './ask-uni-proposals.css'

/**
 * The rows Mind proposes for one answer, on one card, as the web draws them
 * (ask-uni-proposal-card.tsx). Ask mode: each row applies on its own, two or more waiting add
 * "apply all". Plan mode: rows start ticked and one button approves the ticked ones. A level-3 row
 * is never part of either. Every press waits for the server and the rows are repainted from its
 * answer; nothing is shown as done before that.
 */

/** the card's words for a failed press on a row of `tool` */
function refusal(t: ProposalText, lang: Lang, code: string, tool = ''): string {
  if (code === 'unknown_outcome') return t('unknown')
  if (code === 'signed_out') return askUniText(lang, 'askUniSignedOut')
  // "busy": another command of the row is still running, and this one was not sent
  if (code === 'error' || code === 'busy') return t('generic_error')
  // putting a plugin's record back reads it again, so it is seldom somebody's edit that stops it
  const named =
    code === 'undo_unavailable' && tool === 'unlink_app_object' ? 'undo_unavailable_object' : code
  const key = `error.${named}`
  return t(key) === key ? t('error.default') : t(key)
}

/** where an unanswered press left nothing to say: the row read again is decided */
const DECIDED: Record<string, true> = { applied: true, rejected: true, undone: true, failed: true }
/** a row that reached one of these since a press has moved past what that press was refused for */
const SUPERSEDES: Record<string, true> = { applied: true, rejected: true, undone: true }

export function AskUniProposalCard({
  conversationId,
  messageId,
  proposals,
  patches,
  api,
  readOnly,
  lang,
  onOpen,
}: {
  conversationId: string
  messageId: string
  /** the rows as the stream or the stored answer told them */
  proposals: AskUniProposal[]
  patches: ProposalPatches
  /** left out: this host decides nothing, it says where to */
  api: AskUniProposalApi | undefined
  /** actions are off for this person (or not read yet): the rows are history, with no button */
  readOnly: boolean
  lang: Lang
  /** opens what an applied row made or changed */
  onOpen: (p: AskUniProposal) => void
}): ReactElement {
  const t = proposalText(lang)
  const told = new Set(proposals.map((p) => p.id))
  // a row added to this answer elsewhere comes with a press's rows: it belongs on the card too
  const added = Object.values(patches.rows).filter(
    (p) => p.messageId === messageId && !told.has(p.id),
  )
  const rows = [...proposals.map((p) => newer(p, patches.rows[p.id])), ...added].sort(
    (a, b) => a.position - b.position,
  )
  const at = { conversationId, messageId }

  // one call at a time: every button waits
  const [busy, setBusy] = useState(false)
  // what each row's last press was refused with, and the status it was pressed in
  const [errors, setErrors] = useState<Record<string, { code: string; was: string }>>({})
  const [cardError, setCardError] = useState('')
  const [webFailed, setWebFailed] = useState(false)
  // plan rows are ticked until unticked here
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set())
  // rows with "Sửa" open: what is typed there is not what a batch would run
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set())
  // the last apply-all that applied every row, and whether its undo is still offered
  const [batch, setBatch] = useState<string[]>([])
  const [batchOpen, setBatchOpen] = useState(false)
  const [barShown, setBarShown] = useState(false)

  if (!api) {
    return (
      <p className="askuni-p-elsewhere">
        <Icon name="open" />
        {t('app.editor_next')}
      </p>
    )
  }

  const openWeb = () => {
    setWebFailed(false)
    api.openWeb().then(
      (ok) => setWebFailed(!ok),
      () => setWebFailed(true),
    )
  }

  /** a press: its rows repaint from the answer, which comes back for what failed */
  const send = async (call: () => Promise<AskUniProposalResult>): Promise<AskUniProposalResult> => {
    try {
      const result = await call()
      patches.put(result.rows)
      return result
    } catch {
      return { ok: false, error: 'unknown_outcome', rows: [] }
    }
  }
  /** the code to show for a row's press, or null: done, decided anyway, or another account's */
  const onRow = async (
    pressed: AskUniProposal,
    call: () => Promise<AskUniProposalResult>,
  ): Promise<string | null> => {
    setErrors((e) => ({ ...e, [pressed.id]: { code: '', was: pressed.status } }))
    setCardError('')
    setBusy(true)
    const result = await send(call)
    setBusy(false)
    // another account since the press: nothing of it is shown
    if (result.ok || result.error === 'cancelled') return null
    if (result.error !== 'unknown_outcome') return result.error
    const now = result.rows.find((r) => r.id === pressed.id)
    const settled = now && now.status !== pressed.status && DECIDED[now.status]
    return settled ? null : result.error
  }
  const press = async (pressed: AskUniProposal, call: () => Promise<AskUniProposalResult>) => {
    const code = await onRow(pressed, call)
    if (code) setErrors((e) => ({ ...e, [pressed.id]: { code, was: pressed.status } }))
  }
  /** nothing once the row was decided another way, told by a later command or by the history */
  const errorOf = (p: AskUniProposal): string => {
    const e = errors[p.id]
    if (!e) return ''
    // a lost answer is settled by any decision, a failed one too: the row says why it failed. A
    // refusal the server worded stays beside a failed row
    const past = e.code === 'unknown_outcome' ? DECIDED : SUPERSEDES
    return e.was !== p.status && past[p.status] ? '' : e.code
  }

  const pending = rows.filter((r) => r.status === 'pending')
  // position 0 is a "create a document" row of its own: it is not part of the batch
  const steps = pending.filter((r) => r.position >= 1 && !ownApply(r))
  const plan = !readOnly && rows.find((r) => r.position >= 1)?.mode === 'plan'
  // approving a plan drops the rows left unticked, so a step this app cannot run closes it here
  const planOnWeb = plan && steps.some((r) => !applicable(r))
  const ticked = steps.filter((r) => !unticked.has(r.id))
  const applyAll = plan || readOnly ? [] : steps.filter(applicable)
  const unsaved = pending.some((r) => editing.has(r.id))

  const approve = async (ids: string[], all: boolean) => {
    setCardError('')
    setBusy(true)
    const shown = rows.map((r) => ({ id: r.id, updatedAt: r.updatedAt }))
    const result = await send(() => api.applyMany({ ...at, ids, shown }))
    setBusy(false)
    const applied = (id: string) => result.rows.some((r) => r.id === id && r.status === 'applied')
    // a lost answer whose rows all read as applied did what was pressed
    if (!result.ok && !(result.error === 'unknown_outcome' && ids.every(applied))) {
      if (result.error !== 'cancelled') setCardError(result.error)
      return
    }
    if (all && ids.every(applied)) {
      setBatch(ids)
      setBatchOpen(false)
      setBarShown(true)
    }
  }

  const batchRows = rows.filter((r) => batch.includes(r.id))
  // a row undone, or gone from the answer, ends the fold and the bar: the rows say what happened
  const foldable =
    batch.length > 0 &&
    batchRows.length === batch.length &&
    batchRows.every((r) => r.status === 'applied')
  const undoable = batchRows.filter((r) => r.canUndo && !r.preview.irreversible)
  // main undoes them one after another under the account that pressed; a refusal shows on its row
  const undoBatch = async () => {
    setBusy(true)
    const ids = undoable.map((r) => r.id)
    const result = await send(() => api.undoMany({ ...at, ids }))
    if (!result.ok && result.error !== 'cancelled') {
      const undone = (id: string) => result.rows.some((r) => r.id === id && r.status === 'undone')
      // a row whose lost answer reads as undone has nothing to warn about
      const refused = (result.refused ?? ids.map((id) => ({ id, code: result.error }))).filter(
        (r) => !(r.code === 'unknown_outcome' && undone(r.id)),
      )
      if (refused.length > 0) {
        const said = refused.map((r) => [r.id, { code: r.code, was: 'applied' }] as const)
        setErrors((e) => ({ ...e, ...Object.fromEntries(said) }))
        setBatchOpen(true)
      }
    }
    setBusy(false)
    setBarShown(false)
  }

  const renderRow = (p: AskUniProposal) => (
    <AskUniProposalRow
      key={p.id}
      proposal={p}
      t={t}
      lang={lang}
      selectable={plan && !planOnWeb && p.position >= 1 && !ownApply(p)}
      selected={!unticked.has(p.id)}
      // a waiting step of a plan the web approves has no button of its own here either
      readOnly={readOnly || (planOnWeb && p.status === 'pending' && !ownApply(p))}
      busy={busy}
      error={errorOf(p) ? refusal(t, lang, errorOf(p), p.tool) : ''}
      lookup={api.lookup}
      editing={editing.has(p.id)}
      onEditing={(open) =>
        setEditing((s) => {
          const next = new Set(s)
          if (open) next.add(p.id)
          else next.delete(p.id)
          return next
        })
      }
      onToggle={() =>
        setUnticked((s) => {
          const next = new Set(s)
          if (!next.delete(p.id)) next.add(p.id)
          return next
        })
      }
      onApply={() =>
        void press(p, () => api.apply({ ...at, proposalId: p.id, seenUpdatedAt: p.updatedAt }))
      }
      onReject={() =>
        void press(p, () => api.reject({ ...at, proposalId: p.id, seenUpdatedAt: p.updatedAt }))
      }
      onUndo={() => void press(p, () => api.undo({ ...at, proposalId: p.id }))}
      onEdit={async (changes) => {
        const code = await onRow(p, () => api.edit({ ...at, proposalId: p.id, changes }))
        if (!code) return null
        return code === 'invalid_args' || code === 'invalid_request'
          ? t('edit_invalid')
          : refusal(t, lang, code, p.tool)
      }}
      onOpen={onOpen}
      onOpenWeb={openWeb}
    />
  )

  const applied = rows.filter((r) => r.status === 'applied').length
  const header =
    plan && steps.length > 0
      ? 'header_plan'
      : pending.length > 0 && !readOnly
        ? rows.every((r) => r.tool === 'change_units')
          ? 'header_review'
          : 'header_ask'
        : pending.length === 0 && applied > 0
          ? 'done_title'
          : 'header_done'
  const folded = foldable && !batchOpen
  const loose = rows.filter((r) => !foldable || !batch.includes(r.id))
  return (
    <section aria-label={t(header)} className="askuni-p">
      <h3 className="askuni-p-title">
        <UniAiMark size={20} />
        {t(header)}
        {header === 'done_title' ? (
          <span className="askuni-p-chip">{plural(t, lang, 'done_count', applied)}</span>
        ) : null}
      </h3>
      <div className="askuni-p-surface">
        {foldable ? (
          <>
            <button
              type="button"
              className="askuni-p-fold"
              aria-expanded={!folded}
              onClick={() => setBatchOpen((o) => !o)}
            >
              <Icon name="done" size={20} className="is-success" />
              <span>{plural(t, lang, 'applied_all', batch.length)}</span>
              <Icon name="chevron" className="askuni-p-chevron" />
            </button>
            <ul className="askuni-p-rows" hidden={folded}>
              {batchRows.map(renderRow)}
            </ul>
          </>
        ) : null}
        {loose.length > 0 ? <ul className="askuni-p-rows">{loose.map(renderRow)}</ul> : null}
        {plan && steps.length > 0 ? (
          planOnWeb ? (
            <div className="askuni-p-foot">
              <span className="askuni-p-quiet">{t('app.plan_on_web')}</span>
              <button type="button" className="askuni-p-quiet-button" onClick={openWeb}>
                <Icon name="open" />
                {t('app.open_web')}
              </button>
            </div>
          ) : (
            <div className="askuni-p-foot">
              <button
                type="button"
                className="askuni-p-primary"
                disabled={ticked.length === 0 || busy || unsaved}
                onClick={() =>
                  void approve(
                    ticked.map((r) => r.id),
                    false,
                  )
                }
              >
                <Icon name="listChecks" />
                {plural(t, lang, 'approve_plan', ticked.length)}
              </button>
              <span className="askuni-p-quiet">{t('plan_skip_note')}</span>
            </div>
          )
        ) : null}
        {applyAll.length >= 2 ? (
          <div className="askuni-p-foot">
            <button
              type="button"
              className="askuni-p-primary"
              disabled={busy || unsaved}
              onClick={() =>
                void approve(
                  applyAll.map((r) => r.id),
                  true,
                )
              }
            >
              <Icon name="checkCheck" />
              {t('apply_all')}
            </button>
          </div>
        ) : null}
      </div>
      {barShown && foldable && undoable.length > 0 ? (
        <BatchUndoBar
          applied={batch.length}
          undoable={undoable.length}
          busy={busy}
          t={t}
          lang={lang}
          onUndo={() => void undoBatch()}
          onExpire={() => setBarShown(false)}
        />
      ) : null}
      {cardError ? (
        <p role="alert" className="askuni-p-refused">
          {refusal(t, lang, cardError)}
        </p>
      ) : null}
      {webFailed ? <p className="askuni-v2-note">{askUniText(lang, 'askUniOpenFailed')}</p> : null}
    </section>
  )
}

/** the citation kinds the opener knows; a row's target of another kind opens on the web */
export const openKindOf = (kind: string): 'document' | 'task' | 'meeting' | 'chat' | 'other' =>
  kind === 'document' || kind === 'page'
    ? 'document'
    : kind === 'task' || kind === 'meeting' || kind === 'chat'
      ? kind
      : 'other'

/** what "Mở" opens for an applied row: nothing without an in-app path */
export const openTargetOf = (p: AskUniProposal) =>
  inAppHref(p.result.href) ? { kind: openKindOf(p.preview.target.kind), href: p.result.href } : null
