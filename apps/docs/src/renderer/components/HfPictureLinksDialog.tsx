import { useEffect, useRef, useState } from 'react'
import type { HfPictureLink } from '@genoffice/docx-engine'
import { pickStorablePicture } from '../editor/pick-picture'
import type { HfPictureLinkRow } from '../hf-sections'
import { useI18n } from '../i18n/locale'
import { useModalKeys } from './modal-keys'

const rowKey = (row: HfPictureLinkRow) => [row.si, row.kind, row.variant, row.drawing].join(':')

export function HfPictureLinksDialog({
  rows,
  onChange,
  onClose,
}: {
  rows: HfPictureLinkRow[]
  onChange: (row: HfPictureLinkRow, change: HfPictureLink) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const modal = useModalKeys(onClose)
  const [key, setKey] = useState(() => rowKey(rows[0]!))
  const row = rows.find((item) => rowKey(item) === key) ?? rows[0]!
  const [source, setSource] = useState(row.target)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const active = useRef(false)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const choose = (key: string) => {
    const next = rows.find((item) => rowKey(item) === key)
    if (!next) return
    setKey(key)
    setSource(next.target)
    setFailed(false)
  }
  const updatePicture = async () => {
    setBusy(true)
    setFailed(false)
    try {
      const picture = await pickStorablePicture(() => setFailed(true))
      if (picture && active.current)
        onChange(row, {
          target: source.trim(),
          bytes: { base64: picture.base64, mime: picture.mime },
        })
    } catch {
      if (active.current) setFailed(true)
    } finally {
      if (active.current) setBusy(false)
    }
  }
  return (
    <div className="modal-backdrop" {...modal}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="hf-links-title">
        <h2 id="hf-links-title">{t('ribbonLinksTitle')}</h2>
        <label>
          {t('ribbonPicture')}
          <select value={rowKey(row)} disabled={busy} onChange={(e) => choose(e.target.value)}>
            {rows.map((item) => (
              <option key={rowKey(item)} value={rowKey(item)}>
                {t(item.kind === 'header' ? 'ribbonHeader' : 'ribbonFooter')} · {item.target}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('ribbonLinksSource')}
          <input value={source} disabled={busy} onChange={(e) => setSource(e.target.value)} />
        </label>
        {failed && <p role="alert">{t('ribbonImageLoadFail')}</p>}
        <div className="modal-actions">
          <button disabled={busy} onClick={() => onChange(row, { target: null })}>
            {t('ribbonLinksBreak')}
          </button>
          <button disabled={busy || !source.trim()} onClick={() => void updatePicture()}>
            {t('ribbonReplacePicture')}
          </button>
          <button
            disabled={busy || !source.trim() || source.trim() === row.target}
            onClick={() => onChange(row, { target: source.trim() })}
          >
            {t('ribbonOk')}
          </button>
          <button onClick={onClose}>{t('ribbonCancel')}</button>
        </div>
      </div>
    </div>
  )
}
