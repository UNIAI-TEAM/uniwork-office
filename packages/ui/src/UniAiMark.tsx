import { useId } from 'react'

// The web's Mind mark (dev-uniwork packages/ui/brand/mind-mark.tsx, `MindIcon`): paths after lucide
// `brain-circuit` (ISC License, https://lucide.dev), with round nodes at the circuit ends.
const LINES = [
  'M6 18a4 4 0 01-2-7.465',
  'M6.004 5.125a4 4 0 00-2.526 5.77',
  'M6.294 6.294A3 3 0 1112 5v13a4 4 0 11-7.967-.518',
  'M12 9a4.17 4.17 0 01-3 4',
  'M12 13h4',
  'M12 18h6a2 2 0 012 2v1',
  'M12 8h8',
  'M16 8V5a2 2 0 012-2',
]
const NODES: ReadonlyArray<readonly [number, number]> = [
  [16, 13],
  [20, 21],
  [20, 8],
  [18, 3],
]

function MindArt({ paint, width }: { paint: string; width: number }) {
  return (
    <g stroke={paint} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
      {LINES.map((d) => (
        <path key={d} d={d} />
      ))}
      {NODES.map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={1.35} fill={paint} stroke="none" />
      ))}
    </g>
  )
}

/**
 * Mind's mark, drawn as the web draws it. The component keeps its old name for its callers.
 *
 * - `tile`: the white mark on the logo's ribbon (`--mind-1/2/3`): avatars, panel titles, AI entry
 *   points.
 * - `glyph`: the same lines in `currentColor`, for tinted or disabled inline spots.
 * - `ribbon`: the same lines painted with the ribbon, without a tile: the large mark of an opening
 *   screen.
 *
 * Without `size` the SVG fills its box, for containers that size their own logo.
 */
export function UniAiMark({
  variant = 'tile',
  size,
  className,
  title,
}: {
  variant?: 'tile' | 'glyph' | 'ribbon'
  size?: number
  className?: string
  /** accessible name; omitted, the mark is decorative (the label sits next to it) */
  title?: string
}) {
  // per-instance gradient id: a shared id breaks once its first owner is display:none
  const gradientId = `mind-mark-${useId().replace(/:/g, '')}`
  const a11y = title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true as const }

  if (variant === 'glyph') {
    return (
      <svg
        className={className}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        {...a11y}
      >
        <MindArt paint="currentColor" width={2} />
      </svg>
    )
  }

  if (variant === 'ribbon') {
    return (
      <svg
        className={className}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        {...a11y}
      >
        <defs>
          <linearGradient
            id={gradientId}
            x1="2"
            y1="22"
            x2="22"
            y2="2"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0" stopColor="var(--mind-1)" />
            <stop offset="0.55" stopColor="var(--mind-2)" />
            <stop offset="1" stopColor="var(--mind-3)" />
          </linearGradient>
        </defs>
        <MindArt paint={`url(#${gradientId})`} width={1.8} />
      </svg>
    )
  }

  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" {...a11y}>
      <defs>
        <linearGradient
          id={gradientId}
          x1="0"
          y1="0"
          x2="24"
          y2="24"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="var(--mind-1)" />
          <stop offset="0.6" stopColor="var(--mind-2)" />
          <stop offset="1" stopColor="var(--mind-3)" />
        </linearGradient>
      </defs>
      <rect width="24" height="24" rx="7.2" fill={`url(#${gradientId})`} />
      {/* the art at 72% of the box, white on the ribbon in both themes (artwork, like the logo) */}
      <g transform="translate(3.36 3.36) scale(0.72)">
        <MindArt paint="#fff" width={2.4} />
      </g>
    </svg>
  )
}
