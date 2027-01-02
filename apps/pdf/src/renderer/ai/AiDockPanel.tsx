/** What the AI dock holds: the document's Mind where this window has it, else the earlier panel. */
import { lazy, Suspense } from 'react'
import { mindHostKey, type MindDocumentHost } from '@genoffice/ui'

import { AiPanel, type AiPanelProps } from './AiPanel'

// Loaded when a window turns out to have Mind: its thread, cards and texts in every
// language would otherwise be a good part of the web build's first load. A chunk that
// cannot be fetched leaves the dock empty and the document open.
const PdfMindPanel = lazy(() =>
  import('./PdfMindPanel').then(
    ({ PdfMindPanel }) => ({ default: PdfMindPanel }),
    () => ({ default: () => null }),
  ),
)

export function AiDockPanel({
  mind,
  ...props
}: AiPanelProps & {
  /** from `useMindHost`: undefined for the earlier panel, null while not known */
  mind: MindDocumentHost | null | undefined
}): React.JSX.Element | null {
  if (mind === undefined) return <AiPanel {...props} />
  return mind ? (
    <Suspense fallback={null}>
      <PdfMindPanel key={mindHostKey(mind)} {...props} host={mind} />
    </Suspense>
  ) : null
}
