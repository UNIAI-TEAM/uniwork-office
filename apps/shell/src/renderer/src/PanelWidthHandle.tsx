import { useRef, useState } from 'react'

/** Persist a device layout preference independently of the space available in the current window. */
export function usePanelWidth(key: string, fallback: number, normalize: (n: number) => number) {
  const [width, setWidth] = useState(() => {
    try {
      const n = Number(localStorage.getItem(key))
      if (Number.isFinite(n) && n > 0) return normalize(n)
    } catch {
      /* storage may be unavailable */
    }
    return fallback
  })
  return [
    width,
    (n: number) => {
      const value = normalize(n)
      setWidth(value)
      try {
        localStorage.setItem(key, String(value))
      } catch {
        /* session only */
      }
    },
  ] as const
}

export function PanelWidthHandle({
  className,
  controls,
  label,
  width,
  min,
  max,
  step,
  growsLeft,
  widthAt,
  onResize,
}: {
  className: string
  controls: string
  label: string
  width: number
  min: number
  max: number
  step: number
  growsLeft: boolean
  widthAt: (clientX: number) => number
  onResize: (width: number) => void
}) {
  const pointer = useRef<number | null>(null)
  return (
    <div
      className={className}
      role="separator"
      aria-orientation="vertical"
      aria-controls={controls}
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0 || pointer.current !== null) return
        pointer.current = e.pointerId
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (pointer.current === e.pointerId) onResize(widthAt(e.clientX))
      }}
      onLostPointerCapture={(e) => {
        if (pointer.current === e.pointerId) pointer.current = null
      }}
      onKeyDown={(e) => {
        const direction = growsLeft ? -1 : 1
        if (e.key === 'ArrowRight') onResize(width + direction * step)
        else if (e.key === 'ArrowLeft') onResize(width - direction * step)
        else if (e.key === 'Home') onResize(min)
        else if (e.key === 'End') onResize(max)
        else return
        e.preventDefault()
      }}
    />
  )
}
