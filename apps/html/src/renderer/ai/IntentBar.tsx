/** On a blank document: a designed page, or written content. */
import { useI18n } from '../i18n/locale'
import type { PageIntent } from './intent'

export function IntentBar({
  intent,
  onPick,
}: {
  intent: PageIntent
  onPick(kind: PageIntent): void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <div className="ai-intent-bar">
      <div className="ai-intent-label">{t('aiIntentLabel')}</div>
      <div className="ai-intent-cards" role="radiogroup" aria-label={t('aiIntentLabel')}>
        {(
          [
            ['design', 'aiIntentDesign', 'aiIntentDesignDesc'],
            ['write', 'aiIntentWrite', 'aiIntentWriteDesc'],
          ] as const
        ).map(([kind, title, desc]) => (
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={intent === kind}
            className={`ai-intent-card${intent === kind ? ' selected' : ''}`}
            data-tip={t(desc)}
            onClick={() => onPick(kind)}
          >
            <span className="ai-intent-card-icon" aria-hidden>
              {kind === 'design' ? (
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none">
                  <rect x="2.5" y="2.5" width="15" height="15" rx="2.5" />
                  <path d="M2.5 7.5h15M7.5 7.5v10" />
                </svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none">
                  <path d="M4 15.5h12M4 4.5h12M4 8.2h12M4 11.8h8" />
                </svg>
              )}
            </span>
            <span className="ai-intent-card-title">{t(title)}</span>
            {intent === kind && (
              <span className="ai-intent-card-check" aria-hidden>
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                  <path d="M2 5.2l2.2 2.2L8 3" />
                </svg>
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}
