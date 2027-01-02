import type { ReactNode } from 'react'
import { useI18n, type StringKey } from '../i18n/locale'
import { dashArray } from '../editor/shape-svg'
import { SHAPE_ARROWS, SHAPE_DASHES, type ShapeArrows, type ShapeDash } from '../editor/shape-style'

type Pick = (
  id: 'shape-fill-picture' | 'shape-outline-dash' | 'shape-outline-arrows',
  payload?: string,
) => void

const DASH_LABELS: Record<ShapeDash, StringKey> = {
  solid: 'ribbonPenSingle',
  sysDot: 'ribbonShapeRoundDot',
  sysDash: 'ribbonShapeSquareDot',
  dash: 'ribbonPenDashed',
  dashDot: 'ribbonPenDotDash',
  lgDash: 'ribbonShapeLongDash',
  lgDashDot: 'ribbonShapeLongDashDot',
  lgDashDotDot: 'ribbonShapeLongDashDotDot',
}
const ARROW_LABELS: Record<ShapeArrows, StringKey> = {
  none: 'ribbonShapeArrowNone',
  end: 'ribbonShapeArrowEnd',
  start: 'ribbonShapeArrowStart',
  both: 'ribbonShapeArrowBoth',
}

const SAMPLE = { width: 120, height: 12 }

function Flyout({
  name,
  label,
  disabled,
  children,
}: {
  name: string
  label: string
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <div
      className="chart-menu-family"
      data-flyout={name}
      tabIndex={disabled ? -1 : 0}
      role="menuitem"
      aria-haspopup="menu"
      aria-disabled={disabled || undefined}
    >
      <span className="chart-menu-label">{label}</span>
      <span className="chart-menu-arrow" aria-hidden>
        ▶
      </span>
      {!disabled && (
        <div className="chart-submenu" role="menu">
          {children}
        </div>
      )}
    </div>
  )
}

/** Shape Fill, under the colours: Picture */
export function ShapeFillRows({ pick }: { pick: Pick }) {
  const { t } = useI18n()
  return <button onClick={() => pick('shape-fill-picture')}>{t('ribbonPicture')}…</button>
}

const line = (dash?: string) => (
  <path
    d={`M4 6H${SAMPLE.width - 4}`}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeDasharray={dash && dash !== 'solid' ? dashArray(dash, 1.5) : undefined}
  />
)

/** Shape Outline, under the colours: Dashes and Arrows, each choice drawn as it looks */
export function ShapeOutlineRows({
  dash,
  arrows,
  hasOutline,
  hasEnds,
  pick,
}: {
  dash: string
  arrows: ShapeArrows
  hasOutline: boolean
  /** arrows go on lines only */
  hasEnds: boolean
  pick: Pick
}) {
  const { t } = useI18n()
  return (
    <>
      <Flyout name="dashes" label={t('ribbonShapeDashes')} disabled={!hasOutline}>
        {SHAPE_DASHES.map((id) => (
          <button
            key={id}
            className={id === dash ? 'active' : ''}
            data-dash={id}
            data-tip={t(DASH_LABELS[id])}
            aria-label={t(DASH_LABELS[id])}
            onClick={() => pick('shape-outline-dash', id)}
          >
            <svg {...SAMPLE} aria-hidden="true">
              {line(id)}
            </svg>
          </button>
        ))}
      </Flyout>
      <Flyout name="arrows" label={t('ribbonIconCatArrows')} disabled={!hasOutline || !hasEnds}>
        {SHAPE_ARROWS.map((id) => (
          <button
            key={id}
            className={id === arrows ? 'active' : ''}
            data-arrows={id}
            data-tip={t(ARROW_LABELS[id])}
            aria-label={t(ARROW_LABELS[id])}
            onClick={() => pick('shape-outline-arrows', id)}
          >
            <svg {...SAMPLE} aria-hidden="true">
              {line()}
              {(id === 'end' || id === 'both') && (
                <path d={`M${SAMPLE.width - 9} 2l7 4-7 4z`} fill="currentColor" />
              )}
              {(id === 'start' || id === 'both') && <path d="M9 2 2 6l7 4z" fill="currentColor" />}
            </svg>
          </button>
        ))}
      </Flyout>
    </>
  )
}
