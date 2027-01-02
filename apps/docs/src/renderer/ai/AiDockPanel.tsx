/** What the AI dock holds: the document's Mind where this frame has it, else the earlier panel. */
import { mindHostKey, type MindDocumentHost } from '@genoffice/ui'

import { AiPanel, type AiPanelProps } from './AiPanel'
import { DocsMindPanel } from './DocsMindPanel'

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
    <DocsMindPanel key={mindHostKey(mind)} {...props} host={mind} documentName={documentName} />
  ) : null
}
