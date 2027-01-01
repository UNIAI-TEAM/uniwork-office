import { useState } from 'react'
import { useI18n } from '../i18n/locale'
import { defaultRedactLabel, useRedactLabelField } from '@genoffice/ui'
import { useModalKeys } from '../components/modal-keys'

interface Props {
  /** the name the selection is already hidden under, when it is hidden again */
  storedLabel?: string | null
  /** every name hidden content already has in the file */
  usedLabels: readonly string[]
  onSubmit: (label: string) => void
  onCancel: () => void
}

/**
 * Asks what the withheld span stands for. The label is the only part the model
 * ever sees, so the dialog shows the resulting marker as it is typed: the
 * reader should know exactly what is about to be exposed before committing.
 *
 * The words themselves stay in the document either way — withholding a span
 * marks the real text rather than replacing it, so cancelling loses nothing.
 */
export function RedactDialog({ storedLabel, usedLabels, onSubmit, onCancel }: Props) {
  const { t, lang } = useI18n()
  const [seed] = useState(() => storedLabel || defaultRedactLabel(lang, usedLabels))
  const field = useRedactLabelField(seed, onSubmit, onCancel)
  const modalKeys = useModalKeys(onCancel)

  return (
    <div
      className="modal-backdrop"
      ref={modalKeys.ref}
      onKeyDown={modalKeys.onKeyDown}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label={t('redactMenuLabel')}>
        {/* the action is the heading; the explanation is the sentence under it */}
        <h2>{t('redactMenuLabel')}</h2>
        <p className="redact-desc">{t('redactDialogDesc')}</p>
        {/* the claim above is about this app's AI; the file still has the words */}
        <p className="redact-desc">{t('redactDialogScope')}</p>
        <div className="redact-preview">{field.marker}</div>
        <input
          ref={field.inputRef}
          value={field.value}
          maxLength={field.maxLength}
          aria-label={t('redactDialogPlaceholder')}
          placeholder={t('redactDialogPlaceholder')}
          onChange={(e) => field.setValue(e.target.value)}
          onCompositionStart={field.onCompositionStart}
          onCompositionEnd={field.onCompositionEnd}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') field.onKeyDown(e)
          }}
        />
        <div className="modal-actions">
          <button type="button" onClick={onCancel}>
            {t('redactCancel')}
          </button>
          <button
            type="button"
            className="primary"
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
