/**
 * The keys under the words, fitted to the room there is: with their words, then the editor's
 * control as its mark, then the model picker as its mark, then the mode button, last, then on two
 * lines. Each step keeps those before it. Nothing in the row is squeezed below its content, so a
 * row that does not fit says so by overflowing (mind-document.css).
 */
import { useLayoutEffect } from 'react'
import type { RefObject } from 'react'

const FITS = ['words', 'mark', 'model', 'mode', 'wrap'] as const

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
    // and without a render of this panel: a dragged dock, a model picker that arrives. Each key
    // is watched itself, as a side that has a line of its own keeps its width whatever they do
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => fit(el))
    const watch = (): void => {
      sized?.disconnect()
      el.querySelectorAll('.mind-box-row, .mind-box-start > *, .mind-box-end > *').forEach((key) =>
        sized?.observe(key),
      )
    }
    const keys = new MutationObserver(() => {
      watch()
      fit(el)
    })
    el.querySelectorAll('.mind-box-start, .mind-box-end').forEach((side) =>
      keys.observe(side, { childList: true }),
    )
    watch()
    return () => {
      keys.disconnect()
      sized?.disconnect()
    }
  })
}
