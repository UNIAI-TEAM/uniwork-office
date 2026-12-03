import { IconGallery } from '@genoffice/ui/icon-gallery'
import { useI18n } from '../i18n/locale'
import { useModalKeys } from './modal-keys'

export function ReplacePictureIconDialog({
  onPick,
  onClose,
}: {
  onPick: (url: string) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const keys = useModalKeys(onClose)
  return (
    <div
      className="modal-backdrop"
      {...keys}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="modal icons-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('dlgIconsTitle')}
      >
        <h2>{t('dlgIconsTitle')}</h2>
        <IconGallery t={t} onPick={onPick} />
        <div className="modal-actions">
          <button onClick={onClose}>{t('ribbonCancel')}</button>
        </div>
      </div>
    </div>
  )
}
