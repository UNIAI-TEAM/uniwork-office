/**
 * The document's Mind in the PDF frame: the capability its host's grant turns on, and what the
 * renderer asks the host about it (modules/shared/ai/mind-client.ts).
 */
import type { Capabilities } from '../../docs/protocol/types'
import type { ModuleBridgeContext } from '../../docs/bridge/module-bridge'
import { idFromPath } from '../../docs/bridge/webapi'
import { frameAiRun } from '../shared/ai-run'
import { frameMindHost } from '../shared/ai/mind-client'
import { aiHostGrants } from '../shared/ai/web-ai'

/** the panel opens with `ai`; this says which panel it is */
export const pdfMindGrant = (granted: Capabilities | undefined): boolean =>
  aiHostGrants(granted).ai === true && granted?.mindDocument === true

export function pdfMindMembers(port: ModuleBridgeContext['client']) {
  const mindHost = frameMindHost(port)
  let opened: string | undefined
  return {
    // the Mind of the document the frame was opened for, not of one saved as inside it
    mindHost: async (path: string) => {
      opened = (await port.whenInitialized()).documentId
      return idFromPath(path) === opened ? mindHost() : null
    },
    // what Mind's own read tool opens this document by, once the panel is the document's
    mindReadRef: (path: string) =>
      opened && idFromPath(path) === opened ? `document:${opened}` : null,
    mindKey: idFromPath,
    mindRun: (running: boolean, stop?: () => void) => {
      if (running) frameAiRun.begin('mind', stop)
      else frameAiRun.end('mind')
    },
  }
}
