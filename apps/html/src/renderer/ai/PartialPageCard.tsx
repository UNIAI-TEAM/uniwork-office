/** A page whose writing stopped part way: the person keeps it or throws it away. */
import { useI18n } from '../i18n/locale'

export function PartialPageCard({
  lines,
  onDecide,
}: {
  lines: number
  onDecide(keep: boolean): void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <div className="brief-card ai-partial-card" role="group" aria-label={t('aiPartialTitle')}>
      <div className="ai-partial-title">{t('aiPartialTitle')}</div>
      <div className="ai-partial-body">{t('aiPartialBody', { lines })}</div>
      <div className="brief-actions">
        <button type="button" className="brief-btn" onClick={() => onDecide(false)}>
          {t('aiPartialDiscard')}
        </button>
        <button type="button" className="brief-btn primary" onClick={() => onDecide(true)}>
          {t('aiPartialAdopt')}
        </button>
      </div>
    </div>
  )
}
