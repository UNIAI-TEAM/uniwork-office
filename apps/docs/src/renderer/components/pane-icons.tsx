// The tab glyphs of Format Picture and Format Text Effects, drawn in the text
// colour on a 22px grid like the rest of our chrome.
import type { ReactNode } from 'react'

const GLYPHS = {
  // a tipped bucket and its drop
  paneFill: (
    <>
      <path d="M8.5 3.5l7 7-6 6-7-7zM6 6l5-1" />
      <path d="M18.5 13c1.3 1.9 2 3.1 2 4a2 2 0 0 1-4 0c0-.9.7-2.1 2-4z" />
    </>
  ),
  // size and place: a box inside its frame marks
  paneLayout: (
    <>
      <path d="M3.5 7V3.5H7M15 3.5h3.5V7M18.5 15v3.5H15M7 18.5H3.5V15" />
      <rect x="7" y="7" width="8" height="8" />
    </>
  ),
  panePicture: (
    <>
      <rect x="2.5" y="4.5" width="17" height="13" />
      <path d="M2.5 15l5-5 4 4 3-3 5 5" />
      <circle cx="14.5" cy="8.5" r="1.3" />
    </>
  ),
  paneTextFill: (
    <>
      <path d="M6 15L11 3.5 16 15M8 11h6" />
      <path d="M3.5 19h15" strokeWidth="2.6" />
    </>
  ),
  paneTextEffects: (
    <>
      <path d="M6 12.5L11 3l5 9.5M8 9h6" />
      <path d="M6 15l2.4 4M16 15l-2.4 4M8.6 16h4.8" opacity="0.45" />
    </>
  ),
} satisfies Record<string, ReactNode>

export type PaneIconName = keyof typeof GLYPHS

export function PaneIcon({ name, size = 22 }: { name: PaneIconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 22 22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {GLYPHS[name]}
    </svg>
  )
}
