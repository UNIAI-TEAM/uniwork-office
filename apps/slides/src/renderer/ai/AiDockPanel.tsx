/** What the AI dock holds: the document's Mind where this frame has it, else the earlier panel. */
import type { MindDocumentHost } from '@genoffice/ui'

import { AiPanel, type AiPanelProps } from './AiPanel'
import { SlidesMindPanel } from './SlidesMindPanel'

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
    <SlidesMindPanel
      {...props}
      host={mind}
      documentName={documentName}
      onClearSelection={onClearSelection}
    />
  ) : null
}
