/**
 * Which AI panel this frame has. Only a web frame whose host grants the document's Mind gets it
 * (`desktop.mindHost`); everything else keeps the earlier panel.
 */
import { useEffect, useState } from 'react'
import type { MindDocumentHost } from '@genoffice/ui'

/** undefined: the earlier panel; null: not known yet */
export function useMindHost(): MindDocumentHost | null | undefined {
  const [host, setHost] = useState<MindDocumentHost | null | undefined>(() =>
    window.desktop?.mindHost ? null : undefined,
  )
  useEffect(() => {
    void window.desktop?.mindHost?.().then(
      (made) => setHost((made as MindDocumentHost | null) ?? undefined),
      () => setHost(undefined),
    )
  }, [])
  return host
}
