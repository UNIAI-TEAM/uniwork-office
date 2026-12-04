import { useEffect, useRef, useState } from 'react'
import type { TemplateEntry } from '../../shared/ipc'
import { useI18n } from '../i18n/locale'
import { useModalKeys } from './modal-keys'

/** A single guarded activation owns the gallery until open or replacement confirmation settles. */
export function TemplateGalleryDialog({
  onCreate,
  onBrowse,
  onClose,
}: {
  onCreate: (name: string) => Promise<unknown>
  onBrowse: () => Promise<unknown>
  onClose: () => void
}) {
  const { t } = useI18n()
  const [entries, setEntries] = useState<TemplateEntry[] | null>(null)
  const [picked, setPicked] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const close = () => {
    if (!busyRef.current) onClose()
  }
  const keys = useModalKeys(close)
  const run = async (action: () => Promise<unknown>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      await action()
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    let live = true
    void (window.desktop.listTemplates?.() ?? Promise.resolve([]))
      .catch(() => [])
      .then((list) => {
        if (!live) return
        setEntries(list)
        setPicked(list[0]?.name ?? '')
      })
    return () => {
      live = false
    }
  }, [])
  return (
    <div
      className="modal-backdrop"
      ref={keys.ref}
      onKeyDown={keys.onKeyDown}
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <form
        className="modal template-gallery-dialog"
        role="dialog"
        aria-label={t('appTemplateGalleryTitle')}
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault()
          if (picked) void run(() => onCreate(picked))
        }}
      >
        <h2>{t('appTemplateGalleryTitle')}</h2>
        <div className="template-gallery" role="listbox" aria-label={t('appTemplateGalleryTitle')}>
          {entries?.length === 0 && <p>{t('appTemplateGalleryEmpty')}</p>}
          {entries?.map((entry) => (
            <button
              key={entry.name}
              type="button"
              role="option"
              className="template-tile"
              data-template={entry.name}
              aria-selected={picked === entry.name}
              disabled={busy}
              onClick={() => setPicked(entry.name)}
              onDoubleClick={() => void run(() => onCreate(entry.name))}
            >
              {entry.thumbnail && <img src={entry.thumbnail} alt="" />}
              <span>{entry.name.replace(/\.[^.]+$/, '')}</span>
            </button>
          ))}
        </div>
        <div className="modal-actions">
          <button type="button" name="browse" disabled={busy} onClick={() => void run(onBrowse)}>
            {t('appTemplateGalleryBrowse')}
          </button>
          <button type="button" name="cancel" disabled={busy} onClick={close}>
            {t('appCancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !picked}>
            {t('appTemplateGalleryCreate')}
          </button>
        </div>
      </form>
    </div>
  )
}
