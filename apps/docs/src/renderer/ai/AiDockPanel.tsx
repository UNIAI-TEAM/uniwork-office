/** What the AI dock holds: the document's Mind where this frame has it, else the earlier panel. */
import { lazy, Suspense } from 'react'
import type { MindDocumentHost } from '@genoffice/ui'

import { AiPanel, type AiPanelProps } from './AiPanel'

// Loaded when a frame turns out to have Mind: its thread, cards and texts in every
// language would otherwise be a good part of the web build's first load. A chunk that
// cannot be fetched leaves the dock empty and the document open.
const DocsMindPanel = lazy(() =>
  import('./DocsMindPanel').then(
    ({ DocsMindPanel }) => ({ default: DocsMindPanel }),
    () => ({ default: () => null }),
  ),
)

export function AiDockPanel({
  mind,
  documentName,
  ...props
}: AiPanelProps & {
  /** from `useMindHost`: undefined for the earlier panel, null while not known */
  mind: MindDocumentHost | null | undefined
  documentName: string
}): React.JSX.Element | null {
  if (mind === undefined) return <AiPanel {...props} />
  return mind ? (
    <Suspense fallback={null}>
      <DocsMindPanel {...props} host={mind} documentName={documentName} />
    </Suspense>
  ) : null
}
