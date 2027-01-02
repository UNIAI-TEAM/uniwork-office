/** "Selection only" sent while a dragged region is still being read stays on that region. */
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { setUniworkAiAvailable } from '@genoffice/ai-provider'
import { ack, clearUniworkAcks } from '@genoffice/ui'
import { held, makePdf, openApp, wait } from './helpers/app-file'

vi.mock('../src/renderer/open-document', async () =>
  (await import('./helpers/app-file-view')).openDocumentMock(),
)

const harness = vi.hoisted(() => ({
  runs: [] as Array<{ text: string; isolated: boolean }>,
  picture: Promise.resolve() as Promise<void>,
}))
// a scanned area: its picture is the slow part of reading it
vi.mock('../src/renderer/ai/region', async (actual) => ({
  ...(await actual<typeof import('../src/renderer/ai/region')>()),
  renderRegionPng: async () => {
    await harness.picture
    return 'cG5n'
  },
}))
vi.mock('@genoffice/agent-core', async (orig) => {
  const real = (await orig()) as Record<string, unknown>
  class FakeLoop {
    busy = false
    async run(text: string, _images?: unknown[], options?: { isolated?: boolean }): Promise<void> {
      harness.runs.push({ text, isolated: options?.isolated === true })
    }
    cancel(): void {}
    reset(): void {}
    restore(): void {}
  }
  return { ...real, AgentLoop: FakeLoop }
})

let app: Awaited<ReturnType<typeof openApp>>
afterEach(async () => {
  await app.unmount()
  delete (window as { uniworkCloudStatus?: unknown }).uniworkCloudStatus
  clearUniworkAcks()
  setUniworkAiAvailable(false)
})

it('keeps a Selection only message on the region that is still being read', async () => {
  // signed in, and the person has confirmed the AI notice, as the shell would report it
  const status = { state: 'ready', signedIn: true, accountId: 'acct-1', orgId: 'org-1' }
  Object.assign(window, {
    uniworkCloudStatus: { get: async () => status, onChange: () => () => {} },
  })
  setUniworkAiAvailable(true)
  ack({ account: 'acct-1', org: 'org-1' })
  app = await openApp(await makePdf(), () => ({
    uniworkState: async () => ({ bound: false, readOnly: false }),
    getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
  }))
  const s = await app.scale()
  await app.click('View')
  const drag = async (from: number, to: number) => {
    await app.click('Select region for Mind')
    const layer = await app.until('.pdf-ai-region-layer.active')
    await app.pointer(layer, 'pointerdown', from * s, from * s)
    await app.pointer(layer, 'pointermove', to * s, to * s)
    await app.pointer(layer, 'pointerup', to * s, to * s)
  }
  await app.until('textarea.ai-input')
  await drag(20, 100)
  const only = await app.until<HTMLButtonElement>('.ai-scope-only-btn')
  await act(async () => only.click())

  const slow = held()
  harness.picture = slow.promise
  await drag(150, 250)
  const box = app.$<HTMLTextAreaElement>('textarea.ai-input')!
  await app.type(box, 'What is this?')
  await act(async () => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  slow.release()
  await wait(500)

  expect(harness.runs).toEqual([{ text: 'What is this?', isolated: true }])
})
