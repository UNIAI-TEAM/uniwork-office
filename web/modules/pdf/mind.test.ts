// UNI-3062: the PDF frame has the document's Mind only where the host grants it with UniWork AI,
// and then only for the document the frame was opened for.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AI_RUN_IDLE_GRACE_MS, frameAiRun } from '../shared/ai-run'
import { pdfMindGrant, pdfMindMembers } from './mind'
import { pathFor } from './webapi'

const port = (mindDocument: boolean) => ({
  whenInitialized: async () => ({
    documentId: 'doc-1',
    apiBase: '/api',
    capabilities: { uniworkAi: true, mindDocument },
  }),
  getToken: async () => 't',
  refreshToken: async () => 't',
})
const members = (mindDocument = true, version: () => string | undefined = () => 'v1') =>
  pdfMindMembers(port(mindDocument) as unknown as Parameters<typeof pdfMindMembers>[0], version)

afterEach(() => vi.useRealTimers())

describe('the PDF frame and the document Mind', () => {
  it('turns the panel on only with both the Mind grant and UniWork AI', () => {
    expect(pdfMindGrant({ uniworkAi: true, mindDocument: true })).toBe(true)
    expect(pdfMindGrant({ mindDocument: true })).toBe(false)
    expect(pdfMindGrant({ uniworkAi: true })).toBe(false)
    expect(pdfMindGrant(undefined)).toBe(false)
  })

  it('gives the host of the frame’s own document, under any name', async () => {
    const api = members()
    expect(await api.mindHost(pathFor({ fileId: 'doc-1', name: 'a.pdf' }))).not.toBeNull()
    expect(await api.mindHost(pathFor({ fileId: 'other', name: 'a.pdf' }))).toBeNull()
    expect(api.mindKey(pathFor({ fileId: 'doc-1', name: 'renamed.pdf' }))).toBe('doc-1')
  })

  it('names the frame’s own document to Mind’s server read, once the panel is its', async () => {
    const api = members()
    api.mindShows('v1')
    const path = pathFor({ fileId: 'doc-1', name: 'a.pdf' })
    expect(api.mindReadRef(path)).toBeNull()
    await api.mindHost(path)

    expect(api.mindReadRef(path)).toBe('document:doc-1')
    expect(api.mindReadRef(pathFor({ fileId: 'other', name: 'a.pdf' }))).toBeNull()
  })

  it('names it only while the version the turn answers from is on screen', async () => {
    const api = members()
    const path = pathFor({ fileId: 'doc-1', name: 'a.pdf' })
    const host = (await api.mindHost(path))!
    const sent = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    let context = ''
    let body: object = {}
    const ask = async (key: string, again = false): Promise<unknown> => {
      // a transport retry posts the very request again
      if (!again) body = { request_key: key, context: 'read ref "document:doc-1" range "2"' }
      await host.routes.start(body as never).catch(() => {})
      const posted = JSON.parse(String(sent.mock.calls.at(-1)![1]!.body))
      context = posted.context
      return posted.file_version_id
    }

    // nothing on screen yet, whatever the bridge already holds
    expect(api.mindReadRef(path)).toBeNull()
    api.mindShows('v1')
    api.mindRun(true)
    // the context of a question is built before it is sent
    expect(api.mindReadRef(path)).toBe('document:doc-1')
    expect(await ask('k')).toBe('v1')

    // another version takes the screen while the turn runs
    api.mindShows('v2')
    expect(api.mindReadRef(path)).toBeNull()
    api.mindRun(false)
    expect(api.mindReadRef(path)).toBe('document:doc-1')

    // sent again, the question keeps its first version, and the page its context now names for
    // another one opens nothing
    api.mindRun(true)
    expect(await ask('k')).toBe('v1')
    expect(context).not.toContain('document:doc-1')
    expect(api.mindReadRef(path)).toBeNull()
    expect(await ask('k', true)).toBe('v1')
    expect(context).not.toContain('document:doc-1')
    api.mindRun(false)
    // a question not sent before goes by what is on screen
    api.mindRun(true)
    expect(await ask('k2')).toBe('v2')
    expect(context).toContain('document:doc-1')
    api.mindRun(false)
    // a turn followed again was not asked from here
    api.mindRun(true, undefined, true)
    expect(api.mindReadRef(path)).toBeNull()
    api.mindRun(false)
    // a file whose version is not known
    api.mindShows(undefined)
    expect(api.mindReadRef(path)).toBeNull()
    sent.mockRestore()
  })

  it('gives none where the host does not grant it', async () => {
    const api = members(false)
    expect(await api.mindHost(pathFor({ fileId: 'doc-1', name: 'a.pdf' }))).toBeNull()
  })

  it('counts a Mind turn as an AI run of the frame', () => {
    vi.useFakeTimers()
    const api = members()
    api.mindRun(true, () => {})
    expect(frameAiRun.running()).toBe(true)
    api.mindRun(false)
    vi.advanceTimersByTime(AI_RUN_IDLE_GRACE_MS)
    expect(frameAiRun.running()).toBe(false)
  })
})
