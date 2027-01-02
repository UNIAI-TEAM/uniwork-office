// @vitest-environment jsdom
// UNI-3062: in the desktop app the HTML editor gets the document's Mind from the main process,
// with no web host; without that bridge it keeps the earlier panel.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { MindDocumentHost } from '@genoffice/ui'
import { useMindHost } from '../src/renderer/ai/use-mind-host'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  vi.unstubAllGlobals()
})

async function hostFor(
  path: string | null | undefined,
): Promise<MindDocumentHost | null | undefined> {
  let seen: MindDocumentHost | null | undefined
  function Probe(): null {
    seen = useMindHost(path)
    return null
  }
  root = createRoot(document.createElement('div'))
  await act(async () => root!.render(createElement(Probe)))
  return seen
}

const bridge = { attach: vi.fn(), request: vi.fn(), stream: vi.fn() }

it('takes the host the app gives', async () => {
  vi.stubGlobal('uniworkMindDoc', bridge)
  expect(await hostFor('/work/a.html')).toMatchObject({ routes: expect.any(Object) })
})

it('asks for nothing while there is no document', async () => {
  vi.stubGlobal('uniworkMindDoc', bridge)
  expect(await hostFor(undefined)).toBeNull()
  expect(bridge.attach).not.toHaveBeenCalled()
})

it('keeps the earlier panel where neither the app nor the web host gives Mind', async () => {
  expect(await hostFor('/work/a.html')).toBeUndefined()
})

it('has its panel for a document not saved yet', async () => {
  vi.stubGlobal('uniworkMindDoc', bridge)
  expect(await hostFor(null)).toMatchObject({ routes: expect.any(Object) })
})
