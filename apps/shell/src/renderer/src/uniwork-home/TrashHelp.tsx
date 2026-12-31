import { useEffect, useId, useRef, useState } from 'react'
import { useI18n } from '../locale'

/**
 * The "?" beside the Thùng rác title, as the web: the 30-day rule and who may restore are behind
 * it instead of a standing banner. Esc and a click elsewhere close it.
 */
export function TrashHelp() {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const id = useId()
  const box = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <span className="dh-help" ref={box}>
      <button
        type="button"
        className="dh-help-btn"
        aria-label={t('uhTrashHelp')}
        title={t('uhTrashHelp')}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3" />
          <path d="M12 17h.01" />
        </svg>
      </button>
      {open && (
        <span id={id} className="dh-help-pop" role="note">
          <span>{t('dlTrashBanner30')}</span>
          <span>{t('uhTrashNote')}</span>
        </span>
      )}
    </span>
  )
}
