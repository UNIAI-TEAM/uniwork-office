/** The selection that goes with a question, as both AI panels draw it */
import { useState } from 'react'
import type { ReactElement } from 'react'
import { useI18n, type TFunc } from '../i18n/locale'
import type { PdfAiDeps } from './tools'
import { pagesLabel, selectionPages } from './selection-scope'

export type PdfSelection = NonNullable<ReturnType<PdfAiDeps['selection']>>

// Word-parity count (same as docs/markdown): Asian chars one by one + non-Asian words
const ASIAN_RE =
  /[ᄀ-ᇿ⺀-⿟、-\u303f぀-ヿ㄀-ㄯ㄰-㆏ㇰ-ㇿ㐀-䶿一-鿿가-힯豈-﫿！-｠￠-￦]|[\uD840-\uD87F][\uDC00-\uDFFF]/g
const NON_ASIAN_WORD_RE = /[A-Za-z0-9À-ɏ]+(?:['-][A-Za-z0-9À-ɏ]+)*/g

export function countWords(text: string): number {
  return (text.match(ASIAN_RE) ?? []).length + (text.match(NON_ASIAN_WORD_RE) ?? []).length
}

/** the selection holds something to send: words, or a dragged region */
export const holdsScope = (sel: PdfSelection | null | undefined): boolean =>
  !!sel && (sel.text.trim().length > 0 || !!sel.region)

/**
 * The chip's words: a text selection's page and size, or the region's page. `picture`: a region
 * with no text goes as a picture
 */
export function scopeLabel(t: TFunc, sel: PdfSelection, picture: boolean): string {
  const page = pagesLabel(selectionPages(sel))
  if (sel.region) {
    return t('aiRegionChip', { page }) + (picture && sel.region.picture ? t('aiRegionPicture') : '')
  }
  return t('aiScopeSelection', { page, words: countWords(sel.text) })
}

export function ScopeChips({
  selection,
  label,
  only,
  onToggleOnly,
  onClear,
}: {
  selection: PdfSelection
  label: string
  only: boolean
  onToggleOnly: () => void
  onClear: () => void
}): ReactElement {
  const { t } = useI18n()
  const [preview, setPreview] = useState(false)
  return (
    <div className="ai-scope-row">
      <span className="ai-scope-hint">
        <button
          type="button"
          className="ai-scope-label"
          onClick={() => setPreview((v) => !v)}
          aria-expanded={preview}
          data-tip={t('aiScopeSelectionTip')}
        >
          {label}
        </button>
        <button
          type="button"
          className="ai-scope-clear"
          onClick={() => {
            setPreview(false)
            onClear()
          }}
          data-tip={t('aiScopeClearTitle')}
          aria-label={t('aiScopeClearTitle')}
        >
          <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden>
            <path
              d="M4 4l8 8M12 4l-8 8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </span>
      <button
        type="button"
        className={`ai-scope-only-btn${only ? ' on' : ''}`}
        onClick={onToggleOnly}
        aria-pressed={only}
        data-tip={`${t(only ? 'aiScopeOnlyOnTitle' : 'aiScopeOnlyOffTitle')} · ${t('aiScopeOnlyLimit')}`}
      >
        <span className="ai-scope-only-dot" aria-hidden />
        <span>{t('aiScopeOnly')}</span>
      </button>
      {preview && selection.text.trim() && (
        <div className="ai-scope-preview">
          {selection.text.length > 400 ? `${selection.text.slice(0, 400)}…` : selection.text}
        </div>
      )}
    </div>
  )
}
