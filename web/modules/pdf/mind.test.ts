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
const members = (mindDocument = true) =>
  pdfMindMembers(port(mindDocument) as unknown as Parameters<typeof pdfMindMembers>[0])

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
    const path = pathFor({ fileId: 'doc-1', name: 'a.pdf' })
    expect(api.mindReadRef(path)).toBeNull()
    await api.mindHost(path)

    expect(api.mindReadRef(path)).toBe('document:doc-1')
    expect(api.mindReadRef(pathFor({ fileId: 'other', name: 'a.pdf' }))).toBeNull()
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
