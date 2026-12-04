import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { PanelWidthHandle, usePanelWidth } from './PanelWidthHandle'
import { useI18n } from './locale'

const MIN = 180
const MAX = 480
const DEFAULT = 272
const clamp = (n: number) => Math.min(MAX, Math.max(MIN, Math.round(n)))

export function HomeSidebar({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const sidebar = useRef<HTMLElement>(null)
  const [preferred, resize] = usePanelWidth('home.sidebarWidth', DEFAULT, clamp)
  const [maximum, setMaximum] = useState(MAX)
  useLayoutEffect(() => {
    const frame = sidebar.current?.parentElement
    if (!frame || typeof ResizeObserver === 'undefined') return
    const measure = () => setMaximum(clamp(Math.floor(frame.clientWidth * 0.45)))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [])
  const width = Math.min(preferred, maximum)
  const rtl = document.documentElement.dir === 'rtl'
  return (
    <>
      <aside className="sidebar" id="home-sidebar" ref={sidebar} style={{ width }}>
        {children}
      </aside>
      <PanelWidthHandle
        className="home-sidebar-handle"
        controls="home-sidebar"
        label={t('discussionResizeLabel')}
        width={width}
        min={MIN}
        max={maximum}
        step={16}
        growsLeft={rtl}
        widthAt={(x) => {
          const el = sidebar.current!
          const rect = el.getBoundingClientRect()
          return ((rtl ? rect.right - x : x - rect.left) * el.offsetWidth) / rect.width
        }}
        onResize={(n) => resize(Math.min(maximum, n))}
      />
    </>
  )
}
