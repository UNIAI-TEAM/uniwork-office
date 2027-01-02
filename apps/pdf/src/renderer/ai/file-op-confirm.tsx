/** The confirmation card of the irreversible file operations, for both AI panels */
import { useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { useI18n } from '../i18n/locale'
import type { FileOpConfirm } from './tools'

export function useFileOpConfirm() {
  /** one card at a time: a second request is refused */
  const [active, setActive] = useState<FileOpConfirm | null>(null)
  const pendingRef = useRef<((ok: boolean) => void) | null>(null)
  const ref = useRef({
    request(req: FileOpConfirm, signal?: AbortSignal): Promise<boolean> {
      return new Promise((resolve) => {
        if (pendingRef.current || signal?.aborted) {
          resolve(false)
          return
        }
        const settle = (ok: boolean): void => {
          if (pendingRef.current !== settle) return
          pendingRef.current = null
          setActive(null)
          resolve(ok)
        }
        pendingRef.current = settle
        setActive(req)
        signal?.addEventListener('abort', () => settle(false), { once: true })
      })
    },
    settle(ok: boolean): void {
      pendingRef.current?.(ok)
    },
  })
  return { active, ...ref.current }
}

export function FileOpConfirmCard({
  req,
  onSettle,
}: {
  req: FileOpConfirm
  onSettle: (ok: boolean) => void
}): ReactElement {
  const { t } = useI18n()
  return (
    <div className="ai-confirm-card" role="group" aria-label={t('aiFileOpConfirmTitle')}>
      <div className="ai-confirm-title">{t('aiFileOpConfirmTitle')}</div>
      <div className="ai-confirm-summary">{req.summary}</div>
      {req.detail && <div className="ai-confirm-detail">{req.detail}</div>}
      <div className="ai-confirm-warning">
        {t(req.inPlace ? 'aiFileOpInPlaceWarning' : 'aiFileOpConfirmWarning', {
          name: req.name,
          file: req.file,
        })}
      </div>
      <div className="ai-confirm-actions">
        <button type="button" className="pdf-modal-btn" onClick={() => onSettle(false)}>
          {t('cancel')}
        </button>
        <button type="button" className="pdf-modal-btn primary" onClick={() => onSettle(true)}>
          {t('aiFileOpConfirm')}
        </button>
      </div>
    </div>
  )
}
