/**
 * PDF and print export park the editor subtree (.app.pv-exporting): no geometry
 * read or frame polling per printed chunk. `resume` runs once the exporter has
 * taken the class off, in the frame phase a connected retry reads line boxes in.
 * Returns the cancel, or null when the view is not parked.
 */
export function afterExport(dom: HTMLElement, resume: () => void): (() => void) | null {
  const root = dom.closest('.app.pv-exporting')
  if (!root) return null
  let frame = 0
  const parked = new MutationObserver(() => {
    if (dom.closest('.app.pv-exporting')) return
    parked.disconnect()
    frame = requestAnimationFrame(resume)
  })
  parked.observe(root, { attributes: true, attributeFilter: ['class'] })
  return () => {
    parked.disconnect()
    if (frame) cancelAnimationFrame(frame)
  }
}
