// @vitest-environment jsdom
// One press takes one permission (UNI-3062): the later pages of a queue submission and the layout
// check after generated pages start no loop for another organization than the one that was sent to.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setUniworkAiAvailable } from '@genoffice/ai-provider'
import { ack, clearUniworkAcks } from '@genoffice/ui'

const harness = vi.hoisted(() => ({
  runs: [] as string[],
  finishRun: null as (() => void) | null,
  failRun: null as ((error: string, key: string) => void) | null,
  /** the deck access the panel's own skill was built with */
  access: null as null | Record<string, (...args: unknown[]) => Promise<unknown>>,
  /** the pages the layout check started a loop for */
  checked: [] as number[],
}))
vi.mock('@genoffice/agent-core', async (orig) => {
  const real = (await orig()) as Record<string, unknown>
  class FakeLoop {
    busy = false
    private events:
      | { onDone?: (result: unknown) => void; onError?: (error: string, key: string) => void }
      | undefined
    constructor(opts?: { events?: FakeLoop['events'] }) {
      this.events = opts?.events
    }
    async run(instruction: string): Promise<void> {
      harness.runs.push(instruction)
      this.busy = true
      harness.failRun = (error, key) => {
        this.busy = false
        this.events?.onError?.(error, key)
      }
      harness.finishRun = () => {
        this.busy = false
        this.events?.onDone?.({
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
vi.mock('../src/renderer/ai/slides-skill', async (orig) => {
  const real = await orig<typeof import('../src/renderer/ai/slides-skill')>()
  return {
    ...real,
    createSlidesSkill: (access: never) => {
      harness.access ??= access
      return real.createSlidesSkill(access)
    },
  }
})
vi.mock('../src/renderer/ai/slide-qc', async (orig) => ({
  ...(await orig<typeof import('../src/renderer/ai/slide-qc')>()),
  qcSlidePage: async ({ pageIndex }: { pageIndex: number }) => {
    harness.checked.push(pageIndex)
    await new Promise<void>((resolve) => (pageDone = resolve))
    return { ok: true, edited: false, reply: 'OK', preIssues: 0, postIssues: 0 }
  },
}))
let pageDone: () => void = () => {}

vi.mock('react-konva', () =>
  Object.fromEntries(
    [
      'Stage',
      'Layer',
      'Rect',
      'Group',
      'Transformer',
      'Line',
      'Arrow',
      'Text',
      'Ellipse',
      'Image',
      'Path',
      'Circle',
      'Arc',
    ].map((key) => [key, () => null]),
  ),
)

import { AiPanel } from '../src/renderer/ai/AiPanel'
import { typeInto } from '../../../packages/ui/tests/helpers/held-question-journey'

const settings = { provider: 'uniwork' as const, providers: {} }

const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

const shape = (id: string) => ({
  id,
  sourceId: id,
  type: 'shape',
  box: { x: 0, y: 0, w: 100, h: 40, rotationDeg: 0, flipH: false, flipV: false },
})
const queued = (key: string, slideIndex: number, id: string) => ({
  key,
  slideIndex,
  targets: [{ id, sourceId: id, type: 'shape' }],
  instruction: 'bolder ' + key,
  status: 'pending',
})
const slide = (id: string) => ({ widthPx: 1280, heightPx: 720, scale: 1, nodes: [shape(id)] })

describe('slides: the later loops of one press', () => {
  let root: Root | null = null
  let container: HTMLElement

  beforeAll(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollTo ??= () => {}
  })
  afterEach(() => {
    act(() => root?.unmount())
    container.remove()
    root = null
    harness.runs.length = 0
    harness.checked.length = 0
    harness.finishRun = null
    harness.access = null
    clearUniworkAcks()
    setUniworkAiAvailable(false)
    for (const key of ['slidesApi', 'desktop', 'uniworkCloudStatus'])
      delete (window as unknown as Record<string, unknown>)[key]
  })

  /** confirmed in both organizations, with org-1 selected */
  async function mount(extra: Record<string, unknown> = {}) {
    setUniworkAiAvailable(true)
    act(() => {
      ack({ account: 'acct-1', org: 'org-1' })
      ack({ account: 'acct-1', org: 'org-2' })
    })
    const listeners = new Set<(next: unknown) => void>()
    const status = { state: 'ready', signedIn: true, accountId: 'acct-1', orgId: 'org-1' }
    let batch = 0
    const api = {
      getAiSettings: async () => settings,
      aiGskStatus: async () => ({ loggedIn: false }),
      beginHistoryBatch: vi.fn(async () => true),
      endHistoryBatch: vi.fn(async () => ++batch),
      aiLogRunFailure: async () => undefined,
      landGeneratedPages: async () => ({ path: '', slides: [slide('a'), slide('b')] }),
      onLanguageChanged: () => () => {},
    }
    Object.assign(window, {
      slidesApi: api,
      desktop: {
        readAttachmentImage: async () => ({ ok: false }),
        pickAttachments: async () => ({
          accepted: [{ name: 'a.png', path: '/in/a.png', ext: 'png', sizeBytes: 1 }],
          rejected: [],
        }),
      },
      uniworkCloudStatus: {
        get: async () => status,
        onChange: (listener: (next: unknown) => void) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      },
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const props = {
      slides: [slide('a'), slide('b')],
      current: 0,
      selectedIds: [],
      applySlide: () => {},
      applyDeck: () => {},
      fitWidthPx: 960,
      settings,
      currentFilePath: null,
      open: true,
      onCollapse: () => {},
      ...extra,
    }
    const render = async (more: Record<string, unknown> = {}) => {
      await act(async () => root!.render(createElement(AiPanel, { ...props, ...more } as never)))
      await flush()
    }
    await render()
    return {
      api,
      render,
      select: async (orgId: string) => {
        await act(async () => listeners.forEach((listener) => listener({ ...status, orgId })))
        await flush()
      },
      finishRun: async () => {
        await act(async () => harness.finishRun?.())
        await flush()
      },
      finishPage: async () => {
        await act(async () => pageDone())
        await flush()
      },
      busy: () => container.querySelector('.ai-stop-btn') !== null,
    }
  }

  async function sendQueue() {
    const onQueueConsume = vi.fn()
    const panel = await mount({
      editQueue: [queued('k1', 0, 'a'), queued('k2', 1, 'b')],
      onQueueConsume,
    })
    await act(async () => container.querySelector<HTMLButtonElement>('.ai-queue-send')!.click())
    await flush()
    expect(harness.runs).toHaveLength(1)
    return { panel, onQueueConsume }
  }

  it('the next page of a queue is not sent for another organization, and stays queued', async () => {
    const { panel, onQueueConsume } = await sendQueue()
    await panel.select('org-2')
    await panel.finishRun()
    expect(harness.runs).toHaveLength(1)
    expect(onQueueConsume.mock.calls).toEqual([[['k1']]])
    expect(panel.busy()).toBe(false)
  })

  /** a run that generated two pages, still going */
  async function generatingRun() {
    const panel = await mount()
    await panel.render({ preset: { text: 'make the deck', autoRun: true, nonce: 1 } })
    expect(harness.runs).toHaveLength(1)
    await act(async () => {
      await harness.access!.landGeneratedPages!(['marker-1', 'marker-2'], 'replace')
    })
    return panel
  }

  it('the layout check reads every page it was sent for', async () => {
    const panel = await generatingRun()
    await panel.finishRun()
    await panel.finishPage()
    await panel.finishPage()
    expect(harness.checked).toEqual([0, 1])
    expect(panel.busy()).toBe(false)
  })

  it('no layout check starts when the organization changed during the run that made the pages', async () => {
    const panel = await generatingRun()
    await panel.select('org-2')
    await panel.finishRun()
    expect(harness.checked).toEqual([])
    expect(panel.busy()).toBe(false)
  })

  it('no check loop starts when the organization changes while its history batch opens', async () => {
    const panel = await generatingRun()
    let open!: (opened: boolean) => void
    panel.api.beginHistoryBatch.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (open = resolve)),
    )
    await panel.finishRun()
    const ended = panel.api.endHistoryBatch.mock.calls.length
    await panel.select('org-2')
    await act(async () => open(true))
    await flush()
    expect(harness.checked).toEqual([])
    expect(panel.api.endHistoryBatch.mock.calls.length).toBe(ended + 1)
    expect(panel.busy()).toBe(false)
  })

  it.each([
    ['Stop is pressed', () => container.querySelector<HTMLButtonElement>('.ai-stop-btn')!.click()],
    ['the panel goes', () => root!.unmount()],
  ])('no check loop starts when %s while its history batch opens', async (_case, end) => {
    const panel = await generatingRun()
    let open!: (opened: boolean) => void
    panel.api.beginHistoryBatch.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (open = resolve)),
    )
    await panel.finishRun()
    const ended = panel.api.endHistoryBatch.mock.calls.length
    await act(async () => end())
    await act(async () => open(true))
    await flush()
    expect(harness.checked).toEqual([])
    expect(panel.api.endHistoryBatch.mock.calls.length).toBe(ended + 1)
  })

  const chosen = () => container.querySelector('.ai-tpl-card.is-selected') !== null
  const box = () => container.querySelector<HTMLTextAreaElement>('textarea.ai-input')!

  /** a topic typed for a chosen template, with Send pressed and the run not started yet */
  async function templateSend(
    hold: (api: Awaited<ReturnType<typeof mount>>['api']) => void,
    withFile = false,
  ) {
    const panel = await mount({ deckEmpty: true })
    hold(panel.api)
    if (withFile) {
      await act(async () => container.querySelector<HTMLButtonElement>('.ai-attach-btn')!.click())
      await flush()
    }
    await act(async () => container.querySelector<HTMLButtonElement>('.ai-tpl-card')!.click())
    await typeInto(box(), 'our spring launch')
    await act(async () => container.querySelector<HTMLButtonElement>('.ai-send-btn')!.click())
    await flush()
    return panel
  }

  it('a template send that does not run gives back the topic, and the template stays chosen', async () => {
    let open!: (opened: boolean) => void
    const panel = await templateSend((api) =>
      api.beginHistoryBatch.mockImplementationOnce(
        () => new Promise<boolean>((resolve) => (open = resolve)),
      ),
    )
    await panel.select('org-2')
    await act(async () => open(false))
    await flush()
    expect(harness.runs).toEqual([])
    expect(box().value).toBe('our spring launch')
    expect(chosen()).toBe(true)
  })

  it('a template send whose history batch fails gives back the topic, the template and the file', async () => {
    const panel = await templateSend(
      (api) => api.beginHistoryBatch.mockImplementationOnce(() => Promise.reject(new Error('no'))),
      true,
    )
    expect(harness.runs).toEqual([])
    expect(panel.busy()).toBe(false)
    expect(container.querySelector('.ai-msg-streaming')).toBeNull()
    expect(box().value).toBe('our spring launch')
    expect(container.querySelector('.ai-attachment-thumb-remove')).not.toBeNull()
    await act(async () => container.querySelector<HTMLButtonElement>('.ai-send-btn')!.click())
    await flush()
    expect(harness.runs).toHaveLength(1)
    expect(harness.runs[0]).not.toBe('our spring launch')
  })

  it('a start that failed can be sent again with Regenerate, with its file', async () => {
    const panel = await templateSend(
      (api) => api.beginHistoryBatch.mockImplementationOnce(() => Promise.reject(new Error('no'))),
      true,
    )
    const again = [...container.querySelectorAll<HTMLButtonElement>('.ai-msg-tool-btn')].at(-1)!
    expect(again.getAttribute('aria-label')).toMatch(/regenerate|重新生成/i)
    await act(async () => again.click())
    await flush()
    expect(harness.runs).toHaveLength(1)
    expect(container.querySelectorAll('.ai-msg-user .ai-msg-attachments')).toHaveLength(2)
    expect(panel.busy()).toBe(true)
  })

  it('a page being prepared ends with New chat, and stays queued', async () => {
    const onQueueConsume = vi.fn()
    const panel = await mount({ editQueue: [queued('k1', 0, 'a')], onQueueConsume })
    let open!: (opened: boolean) => void
    panel.api.beginHistoryBatch.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (open = resolve)),
    )
    await act(async () => container.querySelector<HTMLButtonElement>('.ai-queue-send')!.click())
    await flush()
    await act(async () =>
      [...container.querySelectorAll('button')]
        .find((button) =>
          /new (chat|conversation)|新对话/i.test(button.getAttribute('aria-label') ?? ''),
        )!
        .click(),
    )
    await act(async () => open(true))
    await flush()
    expect(harness.runs).toEqual([])
    expect(onQueueConsume).not.toHaveBeenCalled()
    expect(panel.api.endHistoryBatch).toHaveBeenCalledTimes(1)
    expect(panel.busy()).toBe(false)
  })

  it('nothing of it lands in a new chat', async () => {
    let fail!: () => void
    const panel = await templateSend(
      (api) =>
        api.beginHistoryBatch.mockImplementationOnce(
          () => new Promise<boolean>((_resolve, reject) => (fail = () => reject(new Error('no')))),
        ),
      true,
    )
    await act(async () =>
      [...container.querySelectorAll('button')]
        .find((button) =>
          /new (chat|conversation)|新对话/i.test(
            button.ariaLabel ?? button.getAttribute('aria-label') ?? '',
          ),
        )!
        .click(),
    )
    await act(async () => fail())
    await flush()
    expect(box().value).toBe('')
    expect(container.querySelector('.ai-attachment-thumb-remove')).toBeNull()
    expect(panel.busy()).toBe(false)
  })

  it('a template send the service refuses gives back the topic and the template', async () => {
    await templateSend(() => {})
    expect(harness.runs).toHaveLength(1)
    expect(chosen()).toBe(false)
    await act(async () => harness.failRun?.('too long', 'aiErrQuestionTooLong'))
    await flush()
    expect(box().value).toBe('our spring launch')
    // the gallery gave way to the conversation: what goes out next says that it is still chosen
    await act(async () => container.querySelector<HTMLButtonElement>('.ai-send-btn')!.click())
    await flush()
    expect(harness.runs).toEqual([harness.runs[0], harness.runs[0]])
  })

  it('the next page is not checked for another organization', async () => {
    const panel = await generatingRun()
    await panel.finishRun()
    await panel.select('org-2')
    await panel.finishPage()
    expect(harness.checked).toEqual([0])
    expect(panel.busy()).toBe(false)
  })
})
