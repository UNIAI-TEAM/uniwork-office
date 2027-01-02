/** What the AI dock holds: the document's Mind where this window has it, else the earlier panel. */
import type { MindDocumentHost } from '@genoffice/ui'

import { AiPanel, type AiPanelProps } from './AiPanel'
import { PdfMindPanel } from './PdfMindPanel'

export function AiDockPanel({
  mind,
  ...props
}: AiPanelProps & {
  /** from `useMindHost`: undefined for the earlier panel, null while not known */
  mind: MindDocumentHost | null | undefined
}): React.JSX.Element | null {
  if (mind === undefined) return <AiPanel {...props} />
  return mind ? <PdfMindPanel {...props} host={mind} /> : null
}
