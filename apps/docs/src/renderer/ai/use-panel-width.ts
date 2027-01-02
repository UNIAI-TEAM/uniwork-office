/**
 * The AI dock's width: the person's own, kept across opens, and dragged by its inner edge. Both
 * panels the dock can hold use it. The `.ai-dock` wrapper owns the animated width and reads it
 * from `--ai-panel-width`.
 */
import { useEffect, useRef, useState } from 'react'
import {
  AI_PANEL_WIDTH_DEFAULT,
  aiPanelWidthAtPointer,
  clampAiPanelWidth,
  loadAiPanelWidth,
  saveAiPanelWidth,
} from '@genoffice/ui'

const PANEL_WIDTH_KEY = 'docs-ai-panel-width'

export function usePanelWidth(
  open: boolean,
  asideRef: React.RefObject<HTMLElement | null>,
): { resizing: boolean; startResize(e: React.PointerEvent<HTMLDivElement>): void } {
  // preferred = the user's chosen width (the only value persisted); width = what fits the current
  // window. Deriving the display width from the preference means a transiently small window never
  // permanently shrinks the panel.
  const preferredRef = useRef(loadAiPanelWidth(PANEL_WIDTH_KEY) ?? AI_PANEL_WIDTH_DEFAULT)
  const [width, setWidth] = useState(() => clampAiPanelWidth(preferredRef.current))
  const [resizing, setResizing] = useState(false)

  // `open` dep: the aside ref only exists while expanded
  useEffect(() => {
    const dock = asideRef.current?.closest('.ai-dock') as HTMLElement | null
    dock?.style.setProperty('--ai-panel-width', `${width}px`)
  }, [width, open, asideRef])

  // max is 60% of the window; growing the window back restores the preferred width
  useEffect(() => {
    const onResize = () => setWidth(clampAiPanelWidth(preferredRef.current))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const cleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => cleanupRef.current?.(), [])

  /** drag the inner panel edge to resize from the selected window side */
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const resizer = e.currentTarget
    setResizing(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const onMove = (ev: PointerEvent) => {
      const next = clampAiPanelWidth(aiPanelWidthAtPointer(ev.clientX))
      preferredRef.current = next
      setWidth(next)
    }
    let done = false
    const cleanup = () => {
      if (done) return
      done = true
      cleanupRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', cleanup)
      window.removeEventListener('pointercancel', cleanup)
      resizer.removeEventListener('lostpointercapture', cleanup)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setResizing(false)
      saveAiPanelWidth(PANEL_WIDTH_KEY, preferredRef.current)
    }
    cleanupRef.current = cleanup
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', cleanup)
    window.addEventListener('pointercancel', cleanup)
    // lostpointercapture also fires if the resizer is unmounted mid-drag (panel collapse)
    resizer.addEventListener('lostpointercapture', cleanup)
    resizer.setPointerCapture(e.pointerId)
  }

  return { resizing, startResize }
}
