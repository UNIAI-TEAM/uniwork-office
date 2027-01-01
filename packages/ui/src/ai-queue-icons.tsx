import type { ReactNode } from 'react'

/*
 * The queue strip wears the web's icons, which are Lucide's (ISC): brush-cleaning, chevron-down,
 * corner-down-right, grip-vertical, list-end, pause, play and trash. 12px as the web's extra-small
 * buttons draw them; ai-queue-strip.css keeps the stroke 1.5px at every size.
 */
function Svg({ size = 12, children }: { size?: number; children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  )
}

type Props = { size?: number }

/** a waiting message: lines with a return under them */
export const IconQueued = (props: Props) => (
  <Svg {...props}>
    <path d="M16 5H3M16 12H3M9 19H3M16 16l-3 3 3 3M21 5v12a2 2 0 0 1-2 2h-6" />
  </Svg>
)

/** six dots: the handle a queued message is moved by */
export const IconGrip = (props: Props) => (
  <Svg {...props}>
    {[9, 15].flatMap((cx) =>
      [5, 12, 19].map((cy) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1" />),
    )}
  </Svg>
)

/** down then right: send a queued message now */
export const IconSendNow = (props: Props) => (
  <Svg {...props}>
    <path d="m15 10 5 5-5 5" />
    <path d="M4 4v7a4 4 0 0 0 4 4h12" />
  </Svg>
)

export const IconTrash = (props: Props) => (
  <Svg {...props}>
    <path d="M10 11v6M14 11v6M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </Svg>
)

/** a broom: clear the queue */
export const IconBroom = (props: Props) => (
  <Svg {...props}>
    <path d="m16 22-1-4M8 22l1-4" />
    <path d="M19 14a1 1 0 0 0 1-1v-1a2 2 0 0 0-2-2h-3a1 1 0 0 1-1-1V4a2 2 0 0 0-4 0v5a1 1 0 0 1-1 1H6a2 2 0 0 0-2 2v1a1 1 0 0 0 1 1" />
    <path d="M19 14H5l-1.973 6.767A1 1 0 0 0 4 22h16a1 1 0 0 0 .973-1.233z" />
  </Svg>
)

export const IconChevronDown = (props: Props) => (
  <Svg {...props}>
    <path d="m6 9 6 6 6-6" />
  </Svg>
)

export const IconPause = (props: Props) => (
  <Svg {...props}>
    <rect x="14" y="3" width="5" height="18" rx="1" />
    <rect x="5" y="3" width="5" height="18" rx="1" />
  </Svg>
)

export const IconPlay = (props: Props) => (
  <Svg {...props}>
    <path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z" />
  </Svg>
)
