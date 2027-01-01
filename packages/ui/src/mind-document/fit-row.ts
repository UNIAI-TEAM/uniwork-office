/**
 * The keys under the words, fitted to the room there is: with their words, then with the editor's
 * control as its mark, then on two lines. Nothing in the row is squeezed below its content, so a
 * row that does not fit says so by overflowing (mind-document.css).
 */
import { useLayoutEffect } from 'react'
import type { RefObject } from 'react'

const FITS = ['words', 'mark', 'wrap'] as const

function fit(panel: HTMLElement): void {
  const row = panel.querySelector<HTMLElement>('.mind-box-row')
  if (!row) return
  for (const next of FITS) {
    row.dataset['fit'] = next
    if (row.scrollWidth <= row.clientWidth) return
  }
}

export function useFitRow(panel: RefObject<HTMLElement | null>): void {
  // no dependencies: any render may change what the row holds, the counter or Stop
  useLayoutEffect(() => {
    const el = panel.current
    if (!el) return
    fit(el)
    if (typeof ResizeObserver === 'undefined') return
    // and without a render of this panel: a dragged dock, a model name that arrives. Each key is
    // watched itself, as a side that has a line of its own keeps its width whatever they do
    const seen = new ResizeObserver(() => fit(el))
    el.querySelectorAll('.mind-box-row, .mind-box-start > *, .mind-box-end > *').forEach((key) =>
      seen.observe(key),
    )
    return () => seen.disconnect()
  })
}
