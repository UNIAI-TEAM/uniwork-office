import { useEffect, useLayoutEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { useI18n } from './locale'
import './transfer-bars.css'

const GUTTER = 16
const MAX_WIDTH = 380

/** The two stacks sit at opposite physical edges of the library pane, sharing narrow panes. */
export function TransferBarStack({
  edge,
  active,
  shared,
  label,
  children,
}: {
  edge: 'left' | 'right'
  active: boolean
  shared: boolean
  label: string
  children: ReactNode
}) {
  const [style, setStyle] = useState<CSSProperties>()
  useLayoutEffect(() => {
    if (!active) return
    const pane = document.querySelector<HTMLElement>('.dh-main')
    if (!pane) {
      setStyle(undefined)
      return
    }
    const measure = () => {
      const box = pane.getBoundingClientRect()
      if (box.width <= 0) {
        setStyle(undefined)
        return
      }
      const width = shared
        ? Math.min(MAX_WIDTH, (box.width - 3 * GUTTER) / 2)
        : Math.min(MAX_WIDTH, box.width - 2 * GUTTER)
      setStyle(
        edge === 'left'
          ? { left: box.left + GUTTER, width }
          : { left: box.right - GUTTER - width, right: 'auto', width },
      )
    }
    measure()
    window.addEventListener('resize', measure)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(pane)
    return () => {
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [active, edge, shared])

  return active ? (
    <div className="transfer-bars" data-edge={edge} style={style} role="region" aria-label={label}>
      {children}
    </div>
  ) : null
}

export interface TransferBarView {
  tone: 'progress' | 'ok' | 'info' | 'warn' | 'error'
  text: string
  percent: number | null
  clock: number | null
}

export function TransferBar({
  bar,
  testId,
  phase,
  action,
  onClose,
  children,
}: {
  bar: TransferBarView
  testId: string
  phase: string
  action?: { label: string; onClick: () => void } | null
  onClose: () => void
  children?: ReactNode
}) {
  const { t } = useI18n()
  const { text, tone, percent, clock } = bar
  useEffect(() => {
    if (clock === null) return
    const timer = window.setTimeout(onClose, clock)
    return () => window.clearTimeout(timer)
    // Each run has its own key; incidental renders must not restart its dismissal clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clock, text])
  return (
    <div className={`transfer-bar transfer-bar-${tone}`} data-testid={testId} data-phase={phase}>
      <div className="transfer-bar-line">
        <span className="transfer-bar-text">{text}</span>
        {action && (
          <button type="button" className="transfer-bar-action" onClick={action.onClick}>
            {action.label}
          </button>
        )}
        {tone !== 'progress' && (
          <button
            type="button"
            className="transfer-bar-close"
            aria-label={t('uwPickClose')}
            onClick={onClose}
          >
            <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
              <path
                d="M3 3l8 8M11 3l-8 8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}
      </div>
      {children}
      {tone === 'progress' && (
        <progress
          className="transfer-bar-meter"
          max={100}
          value={percent ?? undefined}
          aria-label={text}
        />
      )}
    </div>
  )
}
