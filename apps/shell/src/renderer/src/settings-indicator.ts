import { useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * Sliding highlight: returns a ref for an absolutely positioned indicator that
 * sits over the container's child matching `activeSelector` and glides to the
 * next one when `activeKey` changes. The container must be position: relative.
 */
export function useSlidingIndicator(
  container: RefObject<HTMLElement | null>,
  activeSelector: string,
  activeKey: unknown,
): RefObject<HTMLSpanElement | null> {
  const indicator = useRef<HTMLSpanElement | null>(null)
  useLayoutEffect(() => {
    const box = container.current
    const pill = indicator.current
    if (!box || !pill) return
    const place = (): void => {
      const active = box.querySelector<HTMLElement>(activeSelector)
      if (!active) {
        pill.style.opacity = '0'
        return
      }
      pill.style.opacity = '1'
      pill.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`
      pill.style.width = `${active.offsetWidth}px`
      pill.style.height = `${active.offsetHeight}px`
    }
    place()
    // first placement is instant; only later moves animate
    const raf =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => pill.setAttribute('data-ready', ''))
        : 0
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    ro?.observe(box)
    return () => {
      if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf)
      ro?.disconnect()
    }
  }, [container, activeSelector, activeKey])
  return indicator
}
