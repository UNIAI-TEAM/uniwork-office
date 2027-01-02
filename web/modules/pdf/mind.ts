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
  /** the version of the bridge's working copy, which the renderer may not show yet */
  version: () => string | undefined,
) {
  const mindHost = frameMindHost(port)
  let opened: string | undefined
  /** the version of the file the renderer shows */
  let shown: string | undefined
  let running = false
  /** the version the turn under way answers reads from; none outside one, or for one joined */
  let asked: string | undefined
  /** the version on screen when the context of the question under way was built */
  let built: string | undefined
  /** what each question was first sent with: sent again, it follows the turn that one opened */
  const firstSent = new Map<string, string | undefined>()
  // Mind's server read answers from the version a turn is started with
  const naming = (host: MindDocumentHost): MindDocumentHost => ({
    ...host,
    routes: {
      ...host.routes,
      start: (body) => {
        // one request is sent several times with the same context: what it was built from
        // does not move with what the reads go by
        const shownThen = running ? built : shown
        // one question, one version: sent again it may open the turn, or follow the one it opened
        if (!firstSent.has(body.request_key)) firstSent.set(body.request_key, shownThen)
        const named = firstSent.get(body.request_key)
        if (running) asked = named
        // a ref the context gives with a page of another version must open nothing
        const context =
          named === shownThen
            ? body.context
            : body.context.split(`document:${opened}`).join('document:unavailable')
        const request = { ...body, context, ...(named ? { file_version_id: named } : {}) }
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
    // it is on screen, and while that is the one the turn under way answers from
    mindReadRef: (path: string) => {
      if (!opened || !shown || idFromPath(path) !== opened) return null
      return running && shown !== asked ? null : `document:${opened}`
    },
    mindFileVersion: version,
    mindShows: (adopted: string | undefined) => {
      shown = adopted
    },
    mindKey: idFromPath,
    mindRun: (run: boolean, stop?: () => void, joined?: boolean) => {
      running = run
      // a turn followed again was asked elsewhere: which version it reads is not known here
      built = asked = run && !joined ? shown : undefined
      if (run) frameAiRun.begin('mind', stop)
      else frameAiRun.end('mind')
    },
  }
}
