import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import { ribbonOverflowOf, type RibbonOverflow } from './ribbon-collapse'
import './ribbon-tab-scroll.css'

/** Scroll the selected ribbon tab into view. Sheets uses just the fades; PDF and Slides also offer arrow buttons. */
export function RibbonTabScroller({
  activeKey,
  children,
  showCues = true,
}: {
  activeKey: string
  children: ReactNode
  showCues?: boolean
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [overflow, setOverflow] = useState<RibbonOverflow>('')
  const start = overflow === 'start' || overflow === 'both'
  const end = overflow === 'end' || overflow === 'both'
  const measure = useCallback(() => {
    const el = ref.current
    if (!el) return
    setOverflow(
      ribbonOverflowOf({
        scrollLeft: el.scrollLeft,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        rtl: getComputedStyle(el).direction === 'rtl',
      }),
    )
  }, [])

  useLayoutEffect(measure)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [measure])

  useEffect(() => {
    const active = ref.current?.querySelector<HTMLElement>('.ribbon-tab.active')
    active?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [activeKey])

  const row = (
    <div
      className="ribbon-tab-scroll"
      ref={ref}
      data-fade-start={start || undefined}
      data-fade-end={end || undefined}
      onScroll={measure}
    >
      {children}
    </div>
  )
  if (!showCues) return row
  const scrollBy = (direction: 1 | -1) => {
    const el = ref.current
    if (!el) return
    const sign = getComputedStyle(el).direction === 'rtl' ? -1 : 1
    el.scrollBy?.({
      left: direction * sign * Math.max(80, el.clientWidth * 0.6),
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    })
  }
  return (
    <div className="ribbon-tab-scroll-wrap">
      {row}
      {start && <TabCue edge="start" onClick={() => scrollBy(-1)} />}
      {end && <TabCue edge="end" onClick={() => scrollBy(1)} />}
    </div>
  )
}

/** the chevron over the clipped edge of the tab row (the pointer stays on the tab it covers) */
function TabCue({ edge, onClick }: { edge: 'start' | 'end'; onClick: () => void }) {
  return (
    <button
      type="button"
      className="ribbon-tab-cue"
      data-edge={edge}
      tabIndex={-1}
      aria-hidden="true"
      // the row keeps its focus: a click on the cue must not steal it from a control
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <path
          d="M4.5 2.5 8 6l-3.5 3.5"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  )
}
