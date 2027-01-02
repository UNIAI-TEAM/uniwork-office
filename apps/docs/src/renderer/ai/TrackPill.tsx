/**
 * The Track changes pill of both AI panels. Under tracked-changes protection it is on and locked:
 * aria-disabled (not disabled) keeps it in the Tab order, and the reason is an in-panel tip that
 * opens on hover and on keyboard focus (the global ScreenTip overflowed the panel).
 */
import { useState, type ReactNode } from 'react'

import { useI18n } from '../i18n/locale'

export function TrackPill({
  on,
  forced,
  onToggle,
  mark,
}: {
  on: boolean
  forced: boolean
  onToggle: () => void
  /** what stands for the words where Mind's box is too narrow for them */
  mark?: ReactNode
}): React.JSX.Element {
  const { t } = useI18n()
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  return (
    <span
      className={`ai-track-wrap${forced ? ' forced' : ''}`}
      onMouseEnter={forced ? () => setHover(true) : undefined}
      onMouseLeave={forced ? () => setHover(false) : undefined}
    >
      <button
        className={`mind-pill ai-track-btn${on ? ' on' : ''}${forced ? ' locked' : ''}`}
        onClick={onToggle}
        aria-disabled={forced ? true : undefined}
        aria-describedby={forced ? 'ai-track-forced-reason' : undefined}
        onFocus={forced ? () => setFocus(true) : undefined}
        onBlur={forced ? () => setFocus(false) : undefined}
        onKeyDown={
          forced
            ? (e) => {
                if (e.key === 'Escape') {
                  setFocus(false)
                  setHover(false)
                }
              }
            : undefined
        }
        data-tip={forced ? undefined : on ? t('aiTrackOnTitle') : t('aiTrackOffTitle')}
      >
        {forced ? (
          <svg
            className="ai-track-lock"
            width="10"
            height="10"
            viewBox="0 0 16 16"
            fill="currentColor"
            aria-hidden
          >
            <path d="M4 7V5a4 4 0 1 1 8 0v2h.5A1.5 1.5 0 0 1 14 8.5v5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 13.5v-5A1.5 1.5 0 0 1 3.5 7H4Zm1.5 0h5V5a2.5 2.5 0 0 0-5 0v2Z" />
          </svg>
        ) : (
          <span className="ai-track-dot" aria-hidden />
        )}
        {mark}
        <span className="ai-track-label">{t('aiTrackChanges')}</span>
      </button>
      {forced && (
        <span
          id="ai-track-forced-reason"
          className="ai-track-tip"
          role="tooltip"
          data-open={hover || focus ? 'true' : 'false'}
        >
          {t('aiTrackForced')}
        </span>
      )}
    </span>
  )
}
