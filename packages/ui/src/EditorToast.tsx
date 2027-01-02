import { useEffect, useState } from 'react'

interface Toast {
  text: string
  kind: 'success' | 'error' | 'info'
}

interface EditorToastProps {
  subscribe: (notify: (toast: Toast) => void) => () => void
}

/** An error that explains what to do needs time to be read; a short one stays as long as ever. */
const errorDuration = (text: string) => Math.min(15_000, Math.max(4000, text.length * 60))

/** Each editor supplies its own bus and styles the rendered status pill. */
export function EditorToast({ subscribe }: EditorToastProps) {
  const [toast, setToast] = useState<Toast | null>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    // A replaced subscription cancels its timers; do not leave its last pill on screen.
    setToast(null)
    let hideTimer: number | undefined
    let clearTimer: number | undefined
    let frame: number | undefined
    const cancelPending = () => {
      window.clearTimeout(hideTimer)
      window.clearTimeout(clearTimer)
      if (frame !== undefined) window.cancelAnimationFrame(frame)
    }
    const unsubscribe = subscribe((next) => {
      cancelPending()
      setToast(next)
      setVisible(false)
      // Paint the hidden pill before transitioning it into view.
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => setVisible(true))
      })
      const duration =
        next.kind === 'error' ? errorDuration(next.text) : next.kind === 'info' ? 3000 : 2000
      hideTimer = window.setTimeout(() => setVisible(false), duration)
      clearTimer = window.setTimeout(() => setToast(null), duration + 200)
    })
    return () => {
      unsubscribe()
      cancelPending()
    }
  }, [subscribe])
  if (!toast) return null
  return (
    <div className={`app-toast ${toast.kind}${visible ? ' show' : ''}`} role="status">
      <svg
        className="app-toast-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <circle cx="12" cy="12" r="9" />
        {toast.kind === 'success' ? (
          <path d="m8.2 12.3 2.6 2.6 5-5" />
        ) : toast.kind === 'info' ? (
          <>
            <path d="M12 11v5.4" />
            <path d="M12 7.6v.1" />
          </>
        ) : (
          <>
            <path d="M12 7.5v5.3" />
            <path d="M12 16.4v.1" />
          </>
        )}
      </svg>
      {toast.text}
    </div>
  )
}
