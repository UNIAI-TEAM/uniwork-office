import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type { Lang } from '@genoffice/i18n'
import { Icon } from './icons'
import { plural, type ProposalText } from './values'

/** how long the batch's one undo is offered (the web's) */
export const BATCH_UNDO_MS = 5000

/**
 * The dark bar after "apply all": one undo for the rows the server can put back while its time runs,
 * standing still while the pointer or the focus is on it.
 */
export function BatchUndoBar({
  applied,
  undoable,
  busy,
  t,
  lang,
  onUndo,
  onExpire,
}: {
  applied: number
  undoable: number
  busy: boolean
  t: ProposalText
  lang: Lang
  onUndo: () => void
  onExpire: () => void
}): ReactElement {
  const [held, setHeld] = useState({ pointer: false, focus: false })
  const paused = held.pointer || held.focus
  const left = useRef(BATCH_UNDO_MS)
  const expire = useRef(onExpire)
  expire.current = onExpire
  useEffect(() => {
    if (paused) return
    const from = Date.now()
    const timer = setTimeout(() => expire.current(), left.current)
    return () => {
      clearTimeout(timer)
      left.current = Math.max(0, left.current - (Date.now() - from))
    }
  }, [paused])
  const text = plural(t, lang, 'applied_all', applied)
  return (
    <div
      role="status"
      className="askuni-p-bar"
      onPointerEnter={() => setHeld((h) => ({ ...h, pointer: true }))}
      onPointerLeave={() => setHeld((h) => ({ ...h, pointer: false }))}
      onFocus={() => setHeld((h) => ({ ...h, focus: true }))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setHeld((h) => ({ ...h, focus: false }))
      }}
    >
      <span className={paused ? 'askuni-p-ring is-paused' : 'askuni-p-ring'} aria-hidden="true" />
      <span className="askuni-p-bar-text">{text}</span>
      <button
        type="button"
        aria-label={plural(t, lang, 'undo_all', undoable)}
        aria-disabled={busy || undefined}
        onClick={busy ? undefined : onUndo}
      >
        <Icon name="undo" />
        {t('undo')}
      </button>
    </div>
  )
}
