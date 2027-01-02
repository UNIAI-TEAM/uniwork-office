/** What the AI dock holds: the document's Mind where this frame has it, else the earlier panel. */
import { lazy, Suspense, type ComponentType } from 'react'
import { mindHostKey, type MindDocumentHost } from '@genoffice/ui'

import { AiPanel, type AiPanelProps } from './AiPanel'
import type { SlidesMindPanelProps } from './SlidesMindPanel'

// Loaded when a frame turns out to have Mind: its thread, cards and texts in every language
// would otherwise weigh on the web build. A chunk that cannot be fetched leaves the dock
// empty and the deck open.
const SlidesMindPanel = lazy((): Promise<{ default: ComponentType<SlidesMindPanelProps> }> =>
  import('./SlidesMindPanel').then(
    ({ SlidesMindPanel }) => ({ default: SlidesMindPanel }),
    () => ({ default: () => null }),
  ),
)

export function AiDockPanel({
  mind,
  documentName,
  onClearSelection,
  ...props
}: AiPanelProps & {
  /** from `useMindHost`: undefined for the earlier panel, null while not known */
  mind: MindDocumentHost | null | undefined
  documentName: string
  onClearSelection: () => void
}): React.JSX.Element | null {
  if (mind === undefined) return <AiPanel {...props} />
  return mind ? (
    <Suspense fallback={null}>
      <SlidesMindPanel
        key={mindHostKey(mind)}
        {...props}
        host={mind}
        documentName={documentName}
        onClearSelection={onClearSelection}
      />
    </Suspense>
  ) : null
}
