import { useEffect, useRef, useState } from 'react'
import {
  aiPanelWidthAtPointer,
  clampAiPanelWidth,
  loadAiPanelWidth,
  saveAiPanelWidth,
} from '@genoffice/ui'

const PANEL_WIDTH_KEY = 'sheets-ai-panel-width'

/**
 * The AI dock's width: the person's own, kept across opens, and dragged by its inner edge. Shared
 * by both panels the dock can hold.
 */
export function usePanelWidth(
  isOpen: boolean,
  asideRef: React.RefObject<HTMLElement | null>,
): { resizing: boolean; startResize(e: React.PointerEvent<HTMLDivElement>): void } {
  const [resizing, setResizing] = useState(false)
  // preferred = the user's chosen width (the only value persisted); the CSS var
  // gets the clamped display width. Deriving the display width from the
  // preference means a transiently small window never permanently shrinks the panel.
  const preferredWidthRef = useRef<number | null>(null)

  // Restore the persisted panel width (the grid column tracks --copilot-width on .sheet-body)
  useEffect(() => {
    if (!isOpen) return
    const saved = loadAiPanelWidth(PANEL_WIDTH_KEY)
    if (saved === null) return
    preferredWidthRef.current = saved
    const area = asideRef.current?.closest('.sheet-body') as HTMLElement | null
    area?.style.setProperty('--copilot-width', `${clampAiPanelWidth(saved)}px`)
  }, [isOpen])

  // Re-derive the display width on window resize (max is 60% of the window);
  // growing the window back restores the preferred width
  useEffect(() => {
    if (!isOpen) return
    const onResize = (): void => {
      const area = asideRef.current?.closest('.sheet-body') as HTMLElement | null
      const preferred = preferredWidthRef.current
      if (!area || preferred === null) return
      area.style.setProperty('--copilot-width', `${clampAiPanelWidth(preferred)}px`)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [isOpen])

  const resizeCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => resizeCleanupRef.current?.(), [])

  /** Drag the inner panel edge to resize from the selected window side. */
  const startResize = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const area = asideRef.current?.closest('.sheet-body') as HTMLElement | null
    if (!area) return
    const resizer = e.currentTarget
    setResizing(true)
    area.style.transition = 'none'
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    let width = 0
    const onMove = (ev: PointerEvent): void => {
      width = clampAiPanelWidth(aiPanelWidthAtPointer(ev.clientX))
      preferredWidthRef.current = width
      area.style.setProperty('--copilot-width', `${width}px`)
    }
    let done = false
    const cleanup = (): void => {
      if (done) return
      done = true
      resizeCleanupRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', cleanup)
      window.removeEventListener('pointercancel', cleanup)
      resizer.removeEventListener('lostpointercapture', cleanup)
      area.style.transition = ''
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setResizing(false)
      if (width > 0) saveAiPanelWidth(PANEL_WIDTH_KEY, width)
    }
    resizeCleanupRef.current = cleanup
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', cleanup)
    window.addEventListener('pointercancel', cleanup)
    // lostpointercapture also fires if the resizer is unmounted mid-drag (panel collapse)
    resizer.addEventListener('lostpointercapture', cleanup)
    resizer.setPointerCapture(e.pointerId)
  }

  return { resizing, startResize }
}
