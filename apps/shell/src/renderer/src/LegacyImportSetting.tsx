import { useEffect, useState } from 'react'
import { useI18n } from './locale'

/** Uses the existing General Settings switch and persists before showing the new state. */
export function LegacyImportSetting() {
  const { t } = useI18n()
  const [on, setOn] = useState(false)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    const get = window.aiOffice.getLegacyImportPrompt
    if (get)
      void get()
        .then((value) => {
          if (alive) {
            setOn(value)
            setReady(true)
          }
        })
        .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  return (
    <div className="set-field">
      <div className="set-field-text">
        <div className="set-field-stack">
          <div className="set-field-label">{t('setLegacyImportPrompt')}</div>
          <div className="set-field-desc">{t('setLegacyImportPromptDesc')}</div>
        </div>
      </div>
      <button
        className="set-switch"
        role="switch"
        aria-checked={on}
        aria-label={t('setLegacyImportPrompt')}
        disabled={!ready || busy}
        onClick={() => {
          setBusy(true)
          void window.aiOffice
            .setLegacyImportPrompt(!on)
            .then(setOn)
            .catch(() => undefined)
            .finally(() => setBusy(false))
        }}
      />
    </div>
  )
}
