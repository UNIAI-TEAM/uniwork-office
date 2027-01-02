import { useDeferredValue, useMemo } from 'react'
import { useI18n } from '../i18n/locale'
import { collectSites } from './web-sites'

/**
 * The note above the preview of a blocked file (UNI-3062): the sites the page's source loads
 * from and the person has not allowed, and the button that allows exactly those. Nothing to name,
 * nothing to say.
 */
export function WebBlockNote({
  text,
  allowed,
  onAllow,
}: {
  text: string
  allowed: readonly string[]
  onAllow: (sites: string[]) => void
}) {
  const { t } = useI18n()
  // a large page is not parsed again before each keystroke lands
  const source = useDeferredValue(text)
  const found = useMemo(() => collectSites(source), [source])
  const waiting = found.filter((site) => !allowed.includes(site))
  if (waiting.length === 0) return null
  return (
    <div className="preview-limit-note web-block-note" role="note">
      <span className="preview-limit-text">
        {t('webBlockedNote')}
        <span className="web-block-sites" id="web-block-sites">
          {waiting.join(', ')}
        </span>
      </span>
      <button
        type="button"
        className="preview-limit-action"
        aria-describedby="web-block-sites"
        onClick={() => onAllow(waiting)}
      >
        {t('webBlockedAllow')}
      </button>
    </div>
  )
}
