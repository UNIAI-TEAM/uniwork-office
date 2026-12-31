// The selection of a Documents list is UI state: a set of document ids. These helpers
// turn it into the rows the bulk bar acts on and keep it from naming rows that left.
import {
  useCallback,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
  type SetStateAction,
} from 'react'
import type { DocumentsHomeDoc } from '../uniwork-home/documents-home-model'

/**
 * The row a Shift-click ranges from: the last box toggled, in the list or the grid (web
 * documents/doclist/selection.ts). The screen keeps it beside its selection.
 */
export type RangeAnchor = MutableRefObject<string | null>

/**
 * A screen's ticked rows and their anchor. An empty set handed in is a clear (Bỏ chọn, Esc,
 * another screen, folder or filter), so nothing is left to range from; a box that empties the
 * selection puts its own row back right after.
 */
export function useDocSelection() {
  const [selected, setState] = useState<ReadonlySet<string>>(() => new Set())
  const anchor = useRef<string | null>(null)
  const setSelected = useCallback((next: SetStateAction<ReadonlySet<string>>) => {
    if (typeof next !== 'function' && next.size === 0) anchor.current = null
    setState(next)
  }, [])
  return [selected, setSelected, anchor] as const
}

/**
 * The selection after a box was clicked: `on` is the box's new state, and with `from` every row
 * of `shown` (the boxes on screen, in their order) from the anchor to this one takes it.
 */
export function toggleRange(
  selected: ReadonlySet<string>,
  shown: readonly string[],
  id: string,
  on: boolean,
  from: string | null,
): Set<string> {
  const start = from === null ? -1 : shown.indexOf(from)
  const end = shown.indexOf(id)
  const span =
    start < 0 || end < 0 ? [id] : shown.slice(Math.min(start, end), Math.max(start, end) + 1)
  const next = new Set(selected)
  for (const each of span) {
    if (on) next.add(each)
    else next.delete(each)
  }
  return next
}

/** the key handler of a list with ticked rows: Esc clears; a portalled menu keeps its own Esc */
export function clearOnEscape(count: number, clear: () => void) {
  return (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape' || count === 0) return
    if (!event.currentTarget.contains(event.target as Node)) return
    event.preventDefault()
    event.stopPropagation()
    clear()
  }
}

/** the selected rows that are loaded, in list order (an id that left the list is ignored) */
export function selectedDocsOf(
  items: readonly DocumentsHomeDoc[],
  selected: ReadonlySet<string>,
): DocumentsHomeDoc[] {
  if (selected.size === 0) return []
  return items.filter((doc) => selected.has(doc.id))
}

/** the selection without the rows that left the loaded list; the same set when nothing left */
export function pruneSelection(
  selected: ReadonlySet<string>,
  items: readonly DocumentsHomeDoc[],
): ReadonlySet<string> {
  if (selected.size === 0) return selected
  const present = new Set(items.map((doc) => doc.id))
  const next = new Set([...selected].filter((id) => present.has(id)))
  return next.size === selected.size ? selected : next
}
