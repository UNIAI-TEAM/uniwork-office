/** Word ▸ Preferences ▸ General: measurement units (the only setting so far). */
import { useI18n } from '../i18n/locale'
import { MEASUREMENT_UNITS, setMeasurementUnit, isMeasurementUnit } from '../units'
import { UNIT_NAME_KEYS, useMeasurementUnit } from '../use-measurement'
import { useModalKeys } from './modal-keys'

export function PreferencesDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const modalKeys = useModalKeys(onClose)
  const unit = useMeasurementUnit()

  return (
    <div className="modal-backdrop" ref={modalKeys.ref} onKeyDown={modalKeys.onKeyDown}>
      <div
        className="modal dlg review-dlg protect-dialog preferences-dialog"
        role="dialog"
        aria-label={t('appPrefsTitle')}
      >
        <h2>{t('appPrefsTitle')}</h2>
        <div className="dlg-body review-fields">
          <label className="fld prefs-field dlg-field">
            <span className="dlg-label">{t('appPrefsUnitsLabel')}</span>
            <select
              value={unit}
              aria-label={t('appPrefsUnitsLabel')}
              onChange={(e) => {
                if (isMeasurementUnit(e.target.value)) setMeasurementUnit(e.target.value)
              }}
            >
              {MEASUREMENT_UNITS.map((u) => (
                <option key={u} value={u}>
                  {t(UNIT_NAME_KEYS[u])}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="modal-actions">
          <button className="btn-primary" onClick={onClose}>
            {t('appClose')}
          </button>
        </div>
      </div>
    </div>
  )
}
