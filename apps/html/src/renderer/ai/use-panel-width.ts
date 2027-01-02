/**
 * The AI dock's width, as the earlier panel keeps it: the person's own, dragged by its inner edge.
 * The `.ai-dock` wrapper reads it from `--ai-panel-width`.
 */
import { useEffect, useRef, useState } from 'react'
import {
  AI_PANEL_WIDTH_DEFAULT,
  aiPanelWidthAtPointer,
  clampAiPanelWidth,
  loadAiPanelWidth,
  saveAiPanelWidth,
} from '@genoffice/ui'

const PANEL_WIDTH_KEY = 'html-ai-panel-width'

export function usePanelWidth(asideRef: React.RefObject<HTMLElement | null>): {
  resizing: boolean
  startResize(e: React.PointerEvent<HTMLDivElement>): void
} {
  // the chosen width is what is kept; what fits the window now is what is drawn
  const preferredRef = useRef(loadAiPanelWidth(PANEL_WIDTH_KEY) ?? AI_PANEL_WIDTH_DEFAULT)
  const [width, setWidth] = useState(() => clampAiPanelWidth(preferredRef.current))
  const [resizing, setResizing] = useState(false)

  useEffect(() => {
    const dock = asideRef.current?.closest('.ai-dock') as HTMLElement | null
    dock?.style.setProperty('--ai-panel-width', `${width}px`)
  }, [width, asideRef])

  useEffect(() => {
    const onResize = (): void => setWidth(clampAiPanelWidth(preferredRef.current))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const cleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => cleanupRef.current?.(), [])

  const startResize = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const resizer = e.currentTarget
    setResizing(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const onMove = (ev: PointerEvent): void => {
      preferredRef.current = clampAiPanelWidth(aiPanelWidthAtPointer(ev.clientX))
      setWidth(preferredRef.current)
    }
    let done = false
    const cleanup = (): void => {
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
    resizer.addEventListener('lostpointercapture', cleanup)
    resizer.setPointerCapture(e.pointerId)
  }

  return { resizing, startResize }
}
