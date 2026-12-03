import { IconGallery } from '@genoffice/ui/icon-gallery'
import { useI18n } from './i18n/locale'
import { useModalDialog } from './modal-dialog'

export function IconsDialog({
  onInsert,
  onClose,
}: {
  readonly onInsert: (dataUrl: string, size: number, name: string) => void
  readonly onClose: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const modal = useModalDialog(onClose)
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="format-cells-dialog icons-dialog"
        role="dialog"
        {...modal}
        aria-label={t('dlgIconsTitle')}
        onClick={(event) => event.stopPropagation()}
      >
        <header>{t('dlgIconsTitle')}</header>
        <IconGallery
          t={t}
          onPick={(dataUrl, name) => {
            onInsert(dataUrl, 128, name)
            onClose()
          }}
        />
        <div className="dialog-actions">
          <button className="secondary" onClick={onClose}>
            {t('dlgClose')}
          </button>
        </div>
      </div>
    </div>
  )
}
