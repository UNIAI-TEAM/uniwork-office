/** A modal dialog is open over the window. Find and Replace is a dialog too, but not a modal one. */
// the Mind panel docked over a narrow window has dialog semantics but leaves the slide usable
export const isModalOpen = (): boolean =>
  document.querySelector('[aria-modal="true"]:not([data-overlay-dock])') !== null

/** Opens Find and Replace, from the shortcut, the menu or the ribbon: never under a modal dialog */
export function openFindPanel(setFindOpen: (open: boolean) => void): void {
  if (!isModalOpen()) setFindOpen(true)
}
