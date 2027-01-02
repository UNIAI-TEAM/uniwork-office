/**
 * Which AI panel this frame has. Only a web frame whose host grants the document's Mind gets it
 * (`desktop.mindHost`); everything else keeps the earlier panel.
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
  const key = useMemo(() => (path ? (window.desktop?.mindKey?.(path) ?? path) : undefined), [path])
  const pathRef = useRef(path)
  pathRef.current = path
  useEffect(() => {
    if (!key) return
    let current = true
    void window.desktop?.mindHost?.(pathRef.current!).then(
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
  if (!window.desktop?.mindHost || path === null) return undefined
  // never the host of another file, not even for the render before this one's is known
  return known && known.key === key ? known.host : null
}
