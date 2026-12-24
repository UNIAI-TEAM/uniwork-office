import { useState, type ReactElement } from 'react'
import { useImeEnterGuard } from './ime-enter'

export interface EditQueueActions {
  busy: boolean
  onEditInstruction: (id: string, instruction: string) => void
  onRemove: (id: string) => void
  onDiscardAll: () => void
  onSend: () => void
  onFocus: (id: string) => void
}

interface Row {
  id: string
  instruction: string
  live: boolean
  summary: string
  page?: string
}

type Message =
  | 'aiQueueTitle'
  | 'aiQueueHint'
  | 'aiQueueRowEdit'
  | 'aiQueueSend'
  | 'aiQueueDiscard'
  | 'aiQueueDiscardConfirm'

interface Props extends EditQueueActions {
  count: number
  countLabel: string
  maxLength: number
  t: (key: Message, params?: { count: number }) => string
  removeLabel: string
  cancelLabel: string
  orphanLabel?: string
  rows: () => Row[]
  /** Slides submits all rows. Other editors count live targets without constructing hidden rows. */
  sendable: 'all' | (() => number)
}

/** State belongs to one mounted card. Re-read the editor on render, even when its object identity is stable. */
export function EditQueueView({
  count,
  countLabel,
  maxLength,
  t,
  removeLabel,
  cancelLabel,
  orphanLabel,
  rows,
  sendable,
  busy,
  onEditInstruction,
  onRemove,
  onDiscardAll,
  onSend,
  onFocus,
}: Props): ReactElement | null {
  /** null = follow the length-based default; set once the user clicks the chevron */
  const [manualFold, setManualFold] = useState<boolean | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const ime = useImeEnterGuard()
  const [draft, setDraft] = useState('')
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  if (count === 0) return null
  const folded = manualFold ?? count >= 4
  const visible = folded ? [] : rows()
  const sendCount =
    sendable === 'all' ? count : folded ? sendable() : visible.filter((r) => r.live).length

  return (
    <div className="ai-queue">
      <div className="ai-queue-head">
        <span className="ai-queue-title">{t('aiQueueTitle')}</span>
        <span className="ai-queue-count">{countLabel}</span>
        <button
          className={`ai-queue-fold${folded ? ' folded' : ''}`}
          onClick={() => setManualFold(!folded)}
          aria-expanded={!folded}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
            <path
              d="M4 6l4 4 4-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
      {!folded && (
        <>
          <div className="ai-queue-hint">{t('aiQueueHint')}</div>
          <ol className="ai-queue-list">
            {visible.map((item, i) => (
              <li
                key={item.id}
                className={`ai-queue-row${item.live ? '' : ' stale'}`}
                data-tip={item.live ? undefined : orphanLabel}
                onClick={() => {
                  if (editingId !== item.id && item.live) onFocus(item.id)
                }}
              >
                <span className="ai-queue-ord">{i + 1}</span>
                {item.page !== undefined && <span className="ai-queue-page">{item.page}</span>}
                {editingId === item.id ? (
                  <input
                    className="ai-queue-edit-input"
                    value={draft}
                    autoFocus
                    maxLength={maxLength}
                    onChange={(e) => setDraft(e.target.value)}
                    onCompositionStart={ime.handleCompositionStart}
                    onCompositionEnd={ime.handleCompositionEnd}
                    onBlur={() => {
                      const next = draft.trim()
                      if (next) onEditInstruction(item.id, next)
                      setEditingId(null)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !ime.isImeConfirm(e.nativeEvent)) {
                        e.preventDefault()
                        e.currentTarget.blur()
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        setEditingId(null)
                      }
                    }}
                  />
                ) : (
                  <span className="ai-queue-text" title={item.instruction}>
                    {item.summary && <span className="ai-queue-target">{item.summary}</span>}
                    {item.instruction}
                  </span>
                )}
                <span className="ai-queue-row-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    className="ai-queue-row-btn"
                    data-tip={t('aiQueueRowEdit')}
                    aria-label={t('aiQueueRowEdit')}
                    disabled={busy}
                    onClick={() => {
                      setDraft(item.instruction)
                      setEditingId(item.id)
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
                      <path
                        d="M11.2 2.8l2 2L5.6 12.4l-2.6.6.6-2.6z"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.3"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                  <button
                    className="ai-queue-row-btn"
                    data-tip={removeLabel}
                    aria-label={removeLabel}
                    disabled={busy}
                    onClick={() => onRemove(item.id)}
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
                      <path
                        d="M4 4l8 8M12 4l-8 8"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.3"
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
      <div className="ai-queue-foot">
        {confirmDiscard ? (
          <>
            <span className="ai-queue-confirm">{t('aiQueueDiscardConfirm', { count })}</span>
            <button className="ai-queue-discard" onClick={() => setConfirmDiscard(false)}>
              {cancelLabel}
            </button>
            <button
              className="ai-queue-send"
              onClick={() => {
                setConfirmDiscard(false)
                onDiscardAll()
              }}
            >
              {t('aiQueueDiscard')}
            </button>
          </>
        ) : (
          <>
            <button
              className="ai-queue-discard"
              disabled={busy}
              onClick={() => setConfirmDiscard(true)}
            >
              {t('aiQueueDiscard')}
            </button>
            <button className="ai-queue-send" disabled={busy || sendCount === 0} onClick={onSend}>
              {t('aiQueueSend', { count: sendCount })}
            </button>
          </>
        )}
      </div>
    </div>
  )
}
