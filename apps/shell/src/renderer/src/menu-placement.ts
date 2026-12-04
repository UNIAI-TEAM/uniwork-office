// Placement of the row "…" popups. A module of its own with no imports, so the browser e2e
// (e2e/home-row-menu-layout.spec.ts) can run the production function against real layout.

/** gap between the "…" button and its popup, and the least distance the popup keeps from the window edge */
const MENU_GAP = 4
const MENU_EDGE = 8

/**
 * The popup is portalled to the body and placed with fixed coordinates, so no
 * scrollable list or clipped dialog can cut it off. It drops below the button
 * and flips upward when the room below is smaller than it is (and larger above).
 */
export function placeMenu(button: HTMLElement, menu: HTMLElement) {
  placeMenuAt(buttonMenuAnchor(button), menu)
}

export function buttonMenuAnchor(button: HTMLElement) {
  const rect = button.getBoundingClientRect()
  return {
    x: rect.right,
    y: rect.bottom + MENU_GAP,
    above: rect.top - MENU_GAP,
    align: 'end' as const,
  }
}

export type MenuAnchor = { x: number; y: number; above: number; align: 'start' | 'end' }

export function placeMenuAt(anchor: MenuAnchor, menu: HTMLElement) {
  const { clientWidth, clientHeight } = document.documentElement
  const width = menu.offsetWidth
  const height = menu.offsetHeight
  const below = clientHeight - anchor.y - MENU_EDGE
  const above = anchor.above - MENU_EDGE
  const up = height > below && above > below
  const top = up ? anchor.above - height : anchor.y
  const left = anchor.align === 'end' ? anchor.x - width : anchor.x
  menu.style.top = `${Math.max(MENU_EDGE, Math.min(top, clientHeight - height - MENU_EDGE))}px`
  menu.style.left = `${Math.max(MENU_EDGE, Math.min(left, clientWidth - width - MENU_EDGE))}px`
  menu.dataset.placement = up ? 'up' : 'down'
}
