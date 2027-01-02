/**
 * "Selection only" asked of Mind while a dragged region is still being read stays on that region:
 * a turn that starts after the region is gone is not asked, as it would read the whole document.
 */
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { ack, clearUniworkAcks } from '@genoffice/ui'
import { answer, fakeHost } from '../../../packages/ui/tests/mind-document-kit'
import { held, makePdf, openApp, wait } from './helpers/app-file'

vi.mock('../src/renderer/open-document', async () =>
  (await import('./helpers/app-file-view')).openDocumentMock(),
)

const harness = vi.hoisted(() => ({ picture: Promise.resolve() as Promise<void> }))
// a scanned area: its picture is the slow part of reading it
vi.mock('../src/renderer/ai/region', async (actual) => ({
  ...(await actual<typeof import('../src/renderer/ai/region')>()),
  renderRegionPng: async () => {
    await harness.picture
    return 'cG5n'
  },
}))

const LONG = { timeout: 10_000, interval: 50 }

let app: Awaited<ReturnType<typeof openApp>>
afterEach(async () => {
  await app.unmount()
  harness.picture = Promise.resolve()
  delete (window as { uniworkCloudStatus?: unknown }).uniworkCloudStatus
  clearUniworkAcks()
})

/** the App with its Mind dock, a first region marked and "Selection only" on */
async function open() {
  Object.assign(window, {
    uniworkCloudStatus: {
      get: async () => ({ signedIn: true, accountId: 'a', orgId: 'o', orgName: 'O' }),
    },
  })
  ack({ account: 'a', org: 'o' })
  const { host: mind } = fakeHost()
  app = await openApp(await makePdf(), () => ({
    uniworkState: async () => ({ bound: false, readOnly: false }),
    getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
    gskStatus: async () => ({ loggedIn: false }),
    mindHost: async () => mind,
    mindKey: () => 'a',
    mindReadRef: () => null,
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
  await app.until('.copilot textarea')
  await drag(20, 100)
  const only = await app.until<HTMLButtonElement>('.ai-scope-only-btn')
  await act(async () => only.click())
  // the panel takes a question once it has opened the document's chat
  await wait(100)

  const box = () => app.$<HTMLTextAreaElement>('.copilot textarea')!
  const say = async (words: string) => {
    await app.type(box(), words)
    await act(async () => {
      box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
  }
  /** a second region whose picture is still being drawn */
  const dragSlow = async () => {
    const slow = held()
    harness.picture = slow.promise
    await drag(150, 250)
    return slow
  }
  const clearChip = async () => {
    const clear = await app.until<HTMLButtonElement>('.ai-scope-clear')
    await act(async () => clear.click())
    expect(app.$('.ai-scope-row')).toBeNull()
  }
  return { server: mind.routes, box, say, dragSlow, clearChip, drag }
}

it('does not ask when the region was cleared before the turn could start', async () => {
  const w = await open()
  const slow = await w.dragSlow()
  await w.say('What is this?')
  await w.clearChip()
  slow.release()
  await wait(500)

  expect(w.server.starts).toEqual([])
  expect(w.box().value).toBe('What is this?')
  expect(app.$('.copilot [role="alert"]')?.textContent).toContain('no longer there')
})

it('does not ask a queued question whose region was cleared before its turn', async () => {
  const w = await open()
  const first = held()
  w.server.segments[0] = [answer('Xong.', first.promise), answer('Xong.')]
  await w.say('First')
  await vi.waitFor(() => expect(w.server.starts).toHaveLength(1), LONG)

  const slow = await w.dragSlow()
  await w.say('What is this?')
  await w.clearChip()
  slow.release()
  await act(async () => first.release())
  await wait(1000)

  expect(w.server.starts).toHaveLength(1)
  expect(app.host.textContent).toContain('What is this?')
  expect(app.$('.copilot [role="alert"]')?.textContent).toContain('no longer there')
})

it('asks a queued question about its region alone while the region stays', async () => {
  const w = await open()
  const first = held()
  w.server.segments[0] = [answer('Xong.', first.promise), answer('Xong.')]
  await w.say('First')
  await vi.waitFor(() => expect(w.server.starts).toHaveLength(1), LONG)

  const slow = await w.dragSlow()
  await w.say('What is this?')
  // turned off after it was sent: the queued question keeps what it was sent with
  await act(async () => app.$<HTMLButtonElement>('.ai-scope-only-btn')!.click())
  slow.release()
  await act(async () => first.release())
  await vi.waitFor(() => expect(w.server.starts).toHaveLength(2), LONG)

  expect(w.server.starts[1]!.context).toContain('Selection-only request')
  expect(app.$('.copilot [role="alert"]')).toBeNull()
})
