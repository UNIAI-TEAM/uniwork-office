/** A write that stopped early: keep the draft that is in the document, or take it out. */
import { useI18n } from '../i18n/locale'

export function PartialDraftCard({
  blocks,
  onDecide,
}: {
  blocks: number
  onDecide: (keep: boolean) => void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <div className="ai-queue ai-partial-card" role="group" aria-label={t('aiPartialTitle')}>
      <div className="ai-queue-head">
        <span className="ai-queue-title">{t('aiPartialTitle')}</span>
      </div>
      <div className="ai-queue-hint">{t('aiPartialBody', { blocks })}</div>
      <div className="ai-queue-foot">
        <button type="button" className="ai-queue-discard" onClick={() => onDecide(false)}>
          {t('aiPartialDiscard')}
        </button>
        <button type="button" className="ai-queue-send" onClick={() => onDecide(true)}>
          {t('aiPartialAdopt')}
        </button>
      </div>
    </div>
  )
}
