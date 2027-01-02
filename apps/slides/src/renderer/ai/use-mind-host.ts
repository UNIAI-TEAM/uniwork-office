/**
 * Which AI panel this editor has. The app has the document's Mind; a web frame has it where its
 * host grants it (`slidesApi.mindHost`), and keeps the earlier panel otherwise.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppMindHost, type MindDocumentHost } from '@genoffice/ui'

/**
 * undefined: the earlier panel; null: not known yet. `path`: the open deck's, empty for a deck
 * that was never saved, which has Mind in the app and none in a web frame. `ready`: the deck is
 * there
 */
export function useMindHost(
  path: string | null,
  ready = true,
): MindDocumentHost | null | undefined {
  // in the app the main process knows the file, and every deck has a panel of Mind
  const app = useAppMindHost(ready ? path : undefined)
  const [known, setKnown] = useState<{ key: string; host?: MindDocumentHost } | null>(null)
  // a rename gives the same file another path: its host, and the panel's turn, stay
  const key = useMemo(
    () => (path ? (window.slidesApi?.mindKey?.(path) ?? path) : undefined),
    [path],
  )
  const pathRef = useRef(path)
  pathRef.current = path
  useEffect(() => {
    if (!key) return
    let current = true
    void window.slidesApi?.mindHost?.(pathRef.current!).then(
      (made) => {
        if (current) setKnown({ key, host: (made as MindDocumentHost | null) ?? undefined })
      },
      () => {
        if (current) setKnown({ key })
      },
    )
    return () => {
      current = false
    }
  }, [key])
  /** the earlier panel is what is on screen */
  const earlier = useRef(false)
  if (app !== undefined) return app
  if (!window.slidesApi?.mindHost || !path) {
    earlier.current = true
    return undefined
  }
  if (known && known.key === key) {
    earlier.current = !known.host
    return known.host
  }
  // the earlier panel keeps its chat while a deck's first path is asked about; a Mind host is
  // never another file's, not even for the render before this one's is known
  return earlier.current ? undefined : null
}
