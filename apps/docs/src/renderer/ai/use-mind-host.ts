/**
 * Which AI panel this frame has. Only a web frame whose host grants the document's Mind gets it
 * (`desktop.mindHost`); everything else keeps the earlier panel.
 */
import { useEffect, useState } from 'react'
import type { MindDocumentHost } from '@genoffice/ui'

/** undefined: the earlier panel; null: not known yet. `path`: the open file */
export function useMindHost(path: string | null): MindDocumentHost | null | undefined {
  const [known, setKnown] = useState<{ path: string | null; host?: MindDocumentHost } | null>(null)
  useEffect(() => {
    if (path === null) return
    let current = true
    void window.desktop?.mindHost?.(path).then(
      (made) => {
        if (current) setKnown({ path, host: (made as MindDocumentHost | null) ?? undefined })
      },
      () => {
        if (current) setKnown({ path })
      },
    )
    return () => {
      current = false
    }
  }, [path])
  if (!window.desktop?.mindHost) return undefined
  // never the host of another file, not even for the render before this one's is known
  return known && known.path === path ? known.host : null
}
