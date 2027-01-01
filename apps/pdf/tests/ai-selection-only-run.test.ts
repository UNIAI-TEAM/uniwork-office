// "Selection only" stays with the message it was sent with, and a dragged region with no words goes
// as a picture: what the PDF panel hands to the agent loop.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { defaultAiSettings } from '@genoffice/ai-provider'
import { readyUniworkAi, resetUniworkAi } from '../../../packages/ui/tests/helpers/uniwork-ack'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import type { PdfAiDeps } from '../src/renderer/ai/tools'

const harness = vi.hoisted(() => ({
  runs: [] as Array<{ text: string; images: number; isolated: boolean }>,
  finish: null as (() => void) | null,
}))
vi.mock('@genoffice/agent-core', async (orig) => {
  const real = (await orig()) as Record<string, unknown>
  class FakeLoop {
    busy = false
    constructor(private opts?: { events?: { onDone?: (r: unknown) => void } }) {}
    async run(text: string, images?: unknown[], options?: { isolated?: boolean }): Promise<void> {
      harness.runs.push({
        text,
        images: images?.length ?? 0,
        isolated: options?.isolated === true,
      })
      this.busy = true
      harness.finish = () => {
        this.busy = false
        this.opts?.events?.onDone?.({
          text: 'reply',
          cancelled: false,
          turnLimit: false,
          truncated: false,
        })
      }
    }
    cancel(): void {}
    reset(): void {}
    restore(): void {}
  }
  return { ...real, AgentLoop: FakeLoop }
})

import { AiPanel } from '../src/renderer/ai/AiPanel'

type Sel = ReturnType<PdfAiDeps['selection']>
const TEXT: Sel = { page: 2, lastPage: 2, text: 'Ten years of experience' }
const GONE = 'no longer there'

const wait = (ms = 0) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })

describe('a Selection only message of the PDF panel', () => {
  let root: Root | null = null
  let container: HTMLElement
  const state: { sel: Sel; image: string | null; ready: Promise<void> } = {
    sel: null,
    image: null,
    ready: Promise.resolve(),
  }

  beforeAll(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollTo = () => {}
  })
  afterEach(() => {
    act(() => root?.unmount())
    container.remove()
    harness.runs.length = 0
    harness.finish = null
    state.image = null
    state.ready = Promise.resolve()
    delete (window as { pdfApi?: unknown }).pdfApi
    resetUniworkAi()
  })

  const api = new Proxy(
    {
      fileName: () => 'doc.pdf',
      readOnly: () => false,
      selection: () => state.sel,
      regionImage: () => state.image,
      selectionReady: () => state.ready,
    } as Record<string, unknown>,
    { get: (target, p: string) => (p in target ? target[p] : () => null) },
  )
  const show = (sel: Sel) => {
    state.sel = sel
    act(() =>
      root!.render(
        createElement(
          LocaleProvider,
          { initial: 'en' },
          createElement(AiPanel, {
            api: api as never,
            filePath: '/docs/doc.pdf',
            onCollapse: () => {},
            open: true,
            onExpand: () => {},
          }),
        ),
      ),
    )
  }
  const enter = (text: string) => {
    const box = container.querySelector<HTMLTextAreaElement>('.ai-input-box textarea')!
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    act(() => {
      setter.call(box, text)
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  }
  const pill = () => container.querySelector<HTMLButtonElement>('.ai-scope-only-btn')!

  async function mount(sel: Sel) {
    readyUniworkAi('/docs/doc.pdf')
    ;(window as { pdfApi?: unknown }).pdfApi = {
      getAiSettings: async () => defaultAiSettings(),
      onAiSettingsChanged: () => () => {},
      setAiPanelPrefs: () => {},
      gskStatus: async () => ({ loggedIn: false }),
      onLanguageChanged: () => () => {},
    }
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    show(sel)
    await wait()
    await wait()
  }

  it('runs on its own only while the pill is on', async () => {
    await mount(TEXT)
    enter('Shorten it')
    await wait()
    expect(harness.runs).toEqual([{ text: 'Shorten it', images: 0, isolated: false }])
    act(() => harness.finish!())
    act(() => pill().click())
    enter('Shorten it again')
    await wait()
    expect(harness.runs.at(-1)).toEqual({ text: 'Shorten it again', images: 0, isolated: true })
  })

  it('waits in the queue when its selection is gone, and says so', async () => {
    await mount(TEXT)
    act(() => pill().click())
    enter('First')
    await wait()
    enter('Second')
    show(null)
    act(() => harness.finish!())
    await wait(900)
    expect(harness.runs).toHaveLength(1)
    expect(container.querySelector('.ai-queue-strip')).not.toBeNull()
    expect(container.querySelector('.ai-attach-notice')?.textContent).toContain(GONE)
  })

  it('does not take another selection made meanwhile, and goes once its own is back', async () => {
    await mount(TEXT)
    act(() => pill().click())
    enter('First')
    await wait()
    enter('Second')
    show({ page: 4, lastPage: 4, text: 'Something else' })
    act(() => harness.finish!())
    await wait(900)
    expect(harness.runs).toHaveLength(1)
  })

  it('sends a region without words as a picture, once the picture is there', async () => {
    const region = { x: 0, y: 0, width: 100, height: 50, picture: false }
    await mount({ page: 1, lastPage: 1, text: '', region })
    let ready = () => {}
    state.ready = new Promise((resolve) => (ready = resolve))
    enter('What is this?')
    await wait()
    expect(harness.runs).toEqual([])
    state.image = 'cG5n'
    show({ page: 1, lastPage: 1, text: '', region: { ...region, picture: true } })
    ready()
    await wait()
    expect(harness.runs).toEqual([{ text: 'What is this?', images: 1, isolated: false }])
  })
})
