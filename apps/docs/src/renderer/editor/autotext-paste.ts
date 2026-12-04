type Attributes = Record<string, unknown>
let notes: Map<string, Attributes> | null = null
let lists: Set<string> | null = null

/** Only this in-process paste may restore note and list ids allocated for its destination. */
export function withAutoTextPaste<T>(
  allocated: Map<string, Attributes>,
  paste: () => T,
  listIds = new Set<string>(),
): T {
  const previous = notes
  const previousLists = lists
  notes = allocated
  lists = listIds
  try {
    return paste()
  } finally {
    notes = previous
    lists = previousLists
  }
}

/** Ordinary external clipboard HTML cannot supply an arbitrary document numbering id. */
export function autoTextListId(element: HTMLElement): string | null {
  const id = element.getAttribute('data-num')
  return id && lists?.has(id) ? id : null
}

export function autoTextNoteAttrs(element: HTMLElement): Attributes | null {
  return (
    notes?.get(
      `${element.getAttribute('data-note-kind')}:${element.getAttribute('data-note-ref')}`,
    ) ?? null
  )
}
