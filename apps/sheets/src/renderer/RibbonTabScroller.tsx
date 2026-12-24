import { RibbonTabScroller as SharedRibbonTabScroller } from '@genoffice/ui/ribbon-tab-scroller'
import type { ReactNode } from 'react'

export function RibbonTabScroller(props: { activeKey: string; children: ReactNode }) {
  return <SharedRibbonTabScroller {...props} showCues={false} />
}
