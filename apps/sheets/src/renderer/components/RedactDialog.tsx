import { useState } from 'react'
import { defaultRedactLabel, useRedactLabelField } from '@genoffice/ui'

import { useI18n } from '../i18n/locale'
import { useModalDialog } from '../modal-dialog'

interface Props {
  /** the name the selection is already hidden under, when it is hidden again */
  storedLabel?: string | null
  /** every name hidden content already has in the file */
  usedLabels: readonly string[]
  /** A1-style summary of what is about to be withheld, so the scope is never a surprise */
  rangeLabel: string
  onSubmit: (label: string) => void
  onCancel: () => void
}

/**
 * Asks what the withheld cells stand for.
 *
 * The label is the only part of the mark the model ever sees, so the resulting
 * `{{placeholder}}` is shown as it is typed: the reader should know exactly
 * what is about to be exposed before committing. The range is shown for the
 * same reason — a mark can cover a whole column, and that is not a decision
 * anyone should make by accident.
 *
 * It wears the app's own `.modal-backdrop` / `.modal` chrome rather than the
 * markdown app's `.redact-dialog-card`, for the reason the slides dialog
 * records: same behaviour, this app's own CSS.
 *
 * The cells themselves are not touched by this dialog. A mark is a label over
 * the reader's own data, never a replacement for it.
 */
export function RedactDialog({ storedLabel, usedLabels, rangeLabel, onSubmit, onCancel }: Props) {
  const { t, lang } = useI18n()
  const [seed] = useState(() => storedLabel || defaultRedactLabel(lang, usedLabels))
  const field = useRedactLabelField(seed, onSubmit, onCancel)
  const modal = useModalDialog(onCancel)

  return (
    <div
      className="modal-backdrop redact-dialog"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div className="modal" role="dialog" {...modal} aria-label={t('redactMenuLabel')}>
        <h2>{t('redactMenuLabel')}</h2>
        <label className="redact-dialog-desc" htmlFor="gx-redact-label">
          {t('redactDialogDesc')}
          {/* the claim above is about this app's AI; the file still has the words */}
          <span className="redact-dialog-scope">{t('redactDialogScope')}</span>
        </label>
        <p className="redact-dialog-range">{rangeLabel}</p>
        <div className="redact-dialog-preview" aria-live="polite">
          {field.marker}
        </div>
        <input
          id="gx-redact-label"
          ref={field.inputRef}
          value={field.value}
          maxLength={field.maxLength}
          placeholder={t('redactDialogPlaceholder')}
          onChange={(e) => field.setValue(e.target.value)}
          onCompositionStart={field.onCompositionStart}
          onCompositionEnd={field.onCompositionEnd}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') field.onKeyDown(e)
          }}
        />
        <div className="modal-actions">
          <button className="btn-ghost" onClick={onCancel}>
            {t('redactCancel')}
          </button>
          <button
            className="btn-primary"
            disabled={field.empty}
            onClick={() => onSubmit(field.label)}
          >
            {t('redactInsert')}
          </button>
        </div>
      </div>
    </div>
  )
}
