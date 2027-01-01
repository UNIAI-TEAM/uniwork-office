import { useId, useState } from 'react'
import { defaultRedactLabel, useRedactLabelField } from '@genoffice/ui'
import { useI18n } from '../i18n/locale'

/**
 * Asks what a withheld span stands for, and shows the marker that results from
 * the answer as it is typed.
 *
 * The live preview is the point of the dialog. The label is the only part of a
 * withheld span a model ever sees, so the reader should know exactly what is
 * about to stand in for their words before they commit to it.
 *
 * Chrome is this app's own — a mask and a card, the shape of the image dialogs
 * this app already opens — rather than the slides app's `.modal-backdrop` set,
 * which does not exist in this stylesheet.
 */
interface Props {
  /** the name the selection is already hidden under, when it is hidden again */
  storedLabel?: string | null
  /** every name hidden content already has in the file */
  usedLabels: readonly string[]
  onSubmit: (label: string) => void
  onCancel: () => void
}

export function RedactDialog({ storedLabel, usedLabels, onSubmit, onCancel }: Props) {
  const { t, lang } = useI18n()
  const [seed] = useState(() => storedLabel || defaultRedactLabel(lang, usedLabels))
  const field = useRedactLabelField(seed, onSubmit, onCancel)
  const titleId = useId()

  return (
    <div
      className="redact-dialog-mask"
      onClick={onCancel}
      onKeyDown={(e) => {
        // Escape is handled here rather than by a document listener so the app's
        // own shortcuts see a dialog that is already closing
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onCancel()
        }
      }}
    >
      <div
        className="redact-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="redact-dialog-title" id={titleId}>
          {t('redactMenuLabel')}
        </h2>
        <p className="redact-dialog-desc">{t('redactDialogDesc')}</p>
        {/* the claim above is about this app's AI; the file still has the words */}
        <p className="redact-dialog-scope">{t('redactDialogScope')}</p>
        <div className="redact-dialog-preview" aria-live="polite">
          {field.marker}
        </div>
        <input
          ref={field.inputRef}
          className="redact-dialog-input"
          type="text"
          value={field.value}
          maxLength={field.maxLength}
          autoFocus
          placeholder={t('redactDialogPlaceholder')}
          onChange={(e) => field.setValue(e.target.value)}
          onCompositionStart={field.onCompositionStart}
          onCompositionEnd={field.onCompositionEnd}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') field.onKeyDown(e)
          }}
        />
        <div className="redact-dialog-actions">
          <button className="redact-dialog-btn" onClick={onCancel}>
            {t('redactCancel')}
          </button>
          <button
            className="redact-dialog-btn primary"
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
