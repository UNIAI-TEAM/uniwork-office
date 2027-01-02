/** The sample Word draws in its dialogs: a picture of the dialog's present values, nothing to operate. */
import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import { useI18n } from '../i18n/locale'
import {
  NEIGHBOUR_LENGTH,
  paragraphSampleStyle,
  repeatPhrase,
  type ParagraphSample,
} from './dialog-preview'

/** Whole lines rarely fill the box: what is left over goes above and below in equal parts. */
function centerLines(box: HTMLElement, lines: HTMLElement) {
  lines.style.translate = ''
  const { left, right } = box.getBoundingClientRect()
  const { top, bottom } = lines.getBoundingClientRect()
  const range = document.createRange()
  const shown = Array.from(lines.querySelectorAll('p')).flatMap((p) => {
    // the text alone: the box of a paragraph that goes on reaches down to the edge
    if (p.firstChild) range.selectNodeContents(p.firstChild)
    // a line that did not fit stands in the next column, outside the box
    return Array.from(range.getClientRects?.() ?? []).filter(
      (r) => r.width > 0 && r.right > left && r.left < right && r.top >= top - 1,
    )
  })
  if (!shown.length) return
  const above = Math.min(...shown.map((r) => r.top)) - top
  const below = bottom - Math.max(...shown.map((r) => r.bottom))
  if (below > above) lines.style.translate = `0 ${(below - above) / 2}px`
}

/** the paragraph in its own words between grey neighbours */
export function ParagraphPreview({
  sample,
  text,
  look,
  alone,
  className = '',
}: {
  sample: ParagraphSample
  /** what the paragraph says; an empty one shows sample text */
  text?: string
  /** its font and color */
  look?: CSSProperties
  /** without its neighbours: the sample is about the characters */
  alone?: boolean
  className?: string
}) {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const lines = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (box.current && lines.current) centerLines(box.current, lines.current)
  })
  return (
    <div
      ref={box}
      className={`dlg-sheet para-preview ${className}`}
      role="img"
      aria-label={t('ribbonPbPreview')}
    >
      <div ref={lines} className="para-preview-lines" aria-hidden="true">
        {!alone && (
          <div className="para-preview-near para-preview-above">
            <p>{repeatPhrase(t('appSamplePrevious'), NEIGHBOUR_LENGTH.above)}</p>
          </div>
        )}
        <p
          dir={sample.rtl ? 'rtl' : undefined}
          style={{ ...look, ...paragraphSampleStyle(sample) }}
        >
          {text || repeatPhrase(t('appSampleText'), NEIGHBOUR_LENGTH.above)}
        </p>
        {!alone && (
          <p className="para-preview-near">
            {repeatPhrase(t('appSampleFollowing'), NEIGHBOUR_LENGTH.below)}
          </p>
        )}
      </div>
    </div>
  )
}
