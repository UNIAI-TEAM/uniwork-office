/**
 * The document's Mind in the PDF frame: the capability its host's grant turns on, and what the
 * renderer asks the host about it (modules/shared/ai/mind-client.ts).
 */
import type { MindDocumentHost } from '../../../packages/ui/src/mind-document/types'
import type { Capabilities } from '../../docs/protocol/types'
import type { ModuleBridgeContext } from '../../docs/bridge/module-bridge'
import { idFromPath } from '../../docs/bridge/webapi'
import { frameAiRun } from '../shared/ai-run'
import { frameMindHost } from '../shared/ai/mind-client'
import { aiHostGrants } from '../shared/ai/web-ai'

/** the panel opens with `ai`; this says which panel it is */
export const pdfMindGrant = (granted: Capabilities | undefined): boolean =>
  aiHostGrants(granted).ai === true && granted?.mindDocument === true

export function pdfMindMembers(
  port: ModuleBridgeContext['client'],
  /** the version of the file on screen */
  version: () => string | undefined,
) {
  const mindHost = frameMindHost(port)
  let opened: string | undefined
  let running = false
  /** the version the turn under way was asked about; none outside one, or for one joined */
  let asked: string | undefined
  // Mind's server read answers from the version a turn is started with
  const naming = (host: MindDocumentHost): MindDocumentHost => ({
    ...host,
    routes: {
      ...host.routes,
      start: (body) => {
        asked = version()
        const request = asked ? { ...body, file_version_id: asked } : body
        return host.routes.start(request)
      },
    },
  })
  return {
    // the Mind of the document the frame was opened for, not of one saved as inside it
    mindHost: async (path: string) => {
      opened = (await port.whenInitialized()).documentId
      const host = idFromPath(path) === opened ? await mindHost() : null
      return host && naming(host)
    },
    // what Mind's read tool opens this document by: only while it can be told which version of
    // it is on screen, and while that is the one the turn under way was asked about
    mindReadRef: (path: string) => {
      const shown = version()
      if (!opened || !shown || idFromPath(path) !== opened) return null
      return running && shown !== asked ? null : `document:${opened}`
    },
    mindKey: idFromPath,
    mindRun: (run: boolean, stop?: () => void) => {
      running = run
      if (run) frameAiRun.begin('mind', stop)
      else {
        asked = undefined
        frameAiRun.end('mind')
      }
    },
  }
}
