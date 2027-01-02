/**
 * Which AI panel this host has. Only one that grants the document's Mind (`markdownApi.mindHost`)
 * gets it, on the web as in the app; everything else keeps the earlier panel.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { MindDocumentHost } from '@genoffice/ui'

/**
 * undefined: the earlier panel; null: not known yet. `path`: the open file's, null for a document
 * without one, undefined while there is no document
 */
export function useMindHost(path: string | null | undefined): MindDocumentHost | null | undefined {
  const [known, setKnown] = useState<{ key: string; host?: MindDocumentHost } | null>(null)
  // a rename gives the same file another path: its host, and the panel's turn, stay
  const key = useMemo(
    () => (path ? (window.markdownApi?.mindKey?.(path) ?? path) : undefined),
    [path],
  )
  const pathRef = useRef(path)
  pathRef.current = path
  useEffect(() => {
    if (!key) return
    let current = true
    void window.markdownApi?.mindHost?.(pathRef.current!).then(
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
  if (!window.markdownApi?.mindHost || path === null) return undefined
  // never the host of another file, not even for the render before this one's is known
  return known && known.key === key ? known.host : null
}
