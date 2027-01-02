// UniWork AI not offered keeps every send entry closed (spec S7 / RF1-4): the composer already has
// Send off; a ribbon preset, retry or queue run goes through the same panel send() and must not
// start a turn (no bubble, no loop run) while the model-need hint is on. UniWork AI is the one
// provider (UNI-2309), so its disclosure gates every send entry too.
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { setUniworkAiAvailable } from '@genoffice/ai-provider'
import {
  ack,
  aiUniworkText,
  clearUniworkAcks,
  setAiModelNeedHint,
  useAccountCut,
} from '@genoffice/ui'
import { buildParseMap } from '../src/renderer/document/parse-map'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import { usableAiSettings } from './helpers/ai-settings'
import { ackUniworkDisclosureInFile } from '../../../packages/ui/tests/helpers/uniwork-ack'

const harness = vi.hoisted(() => ({
  runs: [] as string[],
  finishRun: null as (() => void) | null,
}))
vi.mock('@genoffice/agent-core', async (orig) => {
  const real = (await orig()) as Record<string, unknown>
  class FakeLoop {
    busy = false
    private events:
      | {
          onDone?: (r: {
            text: string
            cancelled: boolean
            turnLimit: boolean
            truncated: boolean
          }) => void
        }
      | undefined
    constructor(opts?: { events?: FakeLoop['events'] }) {
      this.events = opts?.events
    }
    async run(instruction: string): Promise<void> {
      harness.runs.push(instruction)
      this.busy = true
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

import { AiPanel, type HtmlAiDeps } from '../src/renderer/ai/AiPanel'

/** the panel as its App owns it: another account gives it a new key, and the first one's preset goes */
function Owned(props: Record<string, unknown>) {
  const cut = useAccountCut()
  return createElement(AiPanel, {
    ...props,
    key: cut,
    restoreHistory: cut === 0,
    ...(cut > 0 ? { preset: null } : {}),
  } as never)
}

const PAGE = '<!doctype html>\n<html><body><h1>Quarterly</h1></body></html>'

const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function enqueueInComposer(container: HTMLElement, text: string): void {
  const textarea = container.querySelector<HTMLTextAreaElement>('textarea.ai-input')!
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  act(() => {
    setter.call(textarea, text)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => {
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
}

describe('html panel send entry while UniWork AI cannot send', () => {
  let root: Root | null = null
  let container: HTMLElement | null = null

  beforeAll(() => {
    ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  })
  afterEach(() => {
    if (root) act(() => root!.unmount())
    container?.remove()
    root = null
    container = null
    harness.runs.length = 0
    harness.finishRun = null
    act(() => setAiModelNeedHint(null))
    // the in-memory empty-account ack must not leak into the next test
    clearUniworkAcks()
    setUniworkAiAvailable(false)
    vi.unstubAllGlobals()
  })

  /** mount with UniWork AI offered or not and its disclosure acknowledged or not, let the chip
   * publish its need, then fire a ribbon preset */
  async function mountThenPreset(opts: { offered: boolean; acked: boolean }) {
    Element.prototype.scrollTo = () => {}
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
    setUniworkAiAvailable(opts.offered)
    if (opts.acked) ackUniworkDisclosureInFile()
    const stubs: Record<string, ReturnType<typeof vi.fn>> = {}
    // the shell's answer: a file on this computer
    stubs.uniworkState ??= vi.fn(async () => ({ bound: false, readOnly: false }))
    vi.stubGlobal(
      'htmlApi',
      new Proxy(stubs, {
        get(target, prop: string) {
          if (!(prop in target)) {
            target[prop] = /^on[A-Z]/.test(prop)
              ? vi.fn(() => () => {})
              : prop === 'getAiSettings'
                ? vi.fn(async () => usableAiSettings())
                : vi.fn(async () => undefined)
          }
          return target[prop]
        },
      }),
    )
    let text = PAGE
    const deps = {
      access: {
        getText: () => text,
        getVersion: () => 1,
        getMap: () => buildParseMap(text, 1, null),
        getLastManualVersion: () => 0,
        getFilePath: () => '/tmp/page.html',
        getSelectedSid: () => null,
        applyOps: () => ({ ok: true, ranges: [] }),
        replaceAll: () => {},
      },
      getSnapshot: () => ({}),
      restoreSnapshot: () => {},
      onRunDone: () => {},
      clearHighlights: () => {},
      navigateTo: () => {},
      onBriefConfirmed: () => {},
      previewDraft: () => {},
    } as unknown as HtmlAiDeps
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    let open = true
    const filePath = '/tmp/page.html'
    const expand = vi.fn()
    let extra: Record<string, unknown> = {}
    const render = (nonce: number | null) =>
      act(() =>
        root!.render(
          createElement(
            LocaleProvider,
            { initial: 'en' },
            createElement(Owned, {
              deps,
              filePath,
              editQueue: [],
              onQueueEditInstruction: () => {},
              onQueueRemove: () => {},
              onQueueClear: () => {},
              onQueueFocus: () => {},
              onQueueConsume: () => {},
              onCollapse: () => {},
              open,
              onExpand: expand,
              ...extra,
              ...(nonce === null ? {} : { preset: { text: 'rewrite it', nonce } }),
            }),
          ),
        ),
      )
    render(null)
    await flush()
    await flush()
    render(1)
    await flush()
    await flush()
    return {
      expand,
      /** more of what the App hands the panel */
      give: async (props: Record<string, unknown>) => {
        extra = props
        render(null)
        await flush()
      },
      /** the page changes before the panel is drawn again */
      setText: (next: string) => {
        text = next
      },
      /** a fresh ribbon preset (a new nonce); `nextOpen` false fires it while the panel is collapsed */
      firePreset: async (nonce: number, nextOpen = true) => {
        open = nextOpen
        render(nonce)
        await flush()
        await flush()
      },
    }
  }

  it('not offered: a preset starts no turn and leaves no bubble', async () => {
    await mountThenPreset({ offered: false, acked: true })
    expect(harness.runs).toEqual([])
    expect(container!.querySelector('.ai-msg-user')).toBeNull()
  })

  it('holds a preset that arrives before the account is read, and runs it then', async () => {
    const reads: ((status: unknown) => void)[] = []
    ;(window as any).uniworkCloudStatus = {
      get: () => new Promise((resolve) => reads.push(resolve)),
      onChange: () => () => {},
    }
    onTestFinished(() => {
      delete (window as any).uniworkCloudStatus
    })
    // a person who has confirmed before
    ack({ account: 'first', org: 'org-1' })
    await mountThenPreset({ offered: true, acked: false })
    expect(harness.runs).toEqual([])
    const status = { state: 'ready', signedIn: true, accountId: 'first', orgId: 'org-1' }
    await act(async () => reads.forEach((read) => read(status)))
    await flush()
    expect(harness.runs).toEqual(['rewrite it'])
  })

  it('offered and acknowledged: the same preset runs (the guard is the hint, nothing else)', async () => {
    await mountThenPreset({ offered: true, acked: true })
    expect(harness.runs).toHaveLength(1)
    expect(container!.querySelector('.ai-msg-user')).not.toBeNull()
  })

  it('a queued item stays queued and sends no request when the model-need hint turns on before settle (RF3-3)', async () => {
    await mountThenPreset({ offered: true, acked: true })
    expect(harness.runs).toEqual(['rewrite it'])
    enqueueInComposer(container!, 'queued follow-up')
    expect(container!.querySelector('.ai-queue-strip')).not.toBeNull()

    act(() => setAiModelNeedHint('UniWork AI is not on here'))
    act(() => harness.finishRun?.())
    await flush()
    await flush()

    expect(harness.runs).toEqual(['rewrite it'])
    expect(container!.querySelectorAll('.ai-msg-user')).toHaveLength(1)
    expect(container!.querySelector('.ai-queue-strip')).not.toBeNull()
  })

  it('a queued item stays queued while the disclosure is unacknowledged, and sends after the ack (RF4-1)', async () => {
    await mountThenPreset({ offered: true, acked: true })
    expect(harness.runs).toEqual(['rewrite it'])
    enqueueInComposer(container!, 'queued follow-up')

    // the hint holds the item while the run settles, then the confirmation stops holding
    // (as on another organization)
    act(() => setAiModelNeedHint('UniWork AI is not on here'))
    act(() => harness.finishRun?.())
    await flush()
    act(() => clearUniworkAcks())
    act(() => setAiModelNeedHint(null))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 900))
    })

    expect(container!.querySelector('[role="region"]')).not.toBeNull()
    expect(harness.runs).toEqual(['rewrite it'])
    expect(container!.querySelector('.ai-queue-strip')).not.toBeNull()

    act(() => {
      container!.querySelector<HTMLButtonElement>('[role="region"] button')!.click()
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 900))
    })
    expect(harness.runs).toEqual(['rewrite it', 'queued follow-up'])
  })

  it('a preset with the disclosure unacknowledged sends nothing, moves focus to the disclosure, and runs after the ack (core4b)', async () => {
    const panel = await mountThenPreset({ offered: true, acked: false })
    act(() => setAiModelNeedHint(null))

    await panel.firePreset(2)
    const region = container!.querySelector<HTMLElement>('[role="region"]')
    expect(region).not.toBeNull()
    expect(harness.runs).toEqual([])
    expect(document.activeElement).toBe(region)

    act(() => {
      region!.querySelector<HTMLButtonElement>('button')!.click()
    })
    await panel.firePreset(3)
    expect(harness.runs).toEqual(['rewrite it'])
  })

  it('a preset that fires while collapsed expands the panel, then announces the needs-ack line and focuses the disclosure; nothing is sent (RF5-1)', async () => {
    const panel = await mountThenPreset({ offered: true, acked: false })
    act(() => setAiModelNeedHint(null))
    // mounted open, the first preset was refused there: collapse to the rail before the next one
    await panel.firePreset(1, false)
    panel.expand.mockClear()

    await panel.firePreset(2, false)
    expect(panel.expand).toHaveBeenCalledTimes(1)
    expect(harness.runs).toEqual([])

    // the host expands the panel in response: the reason is spoken and the disclosure is focused
    await panel.firePreset(2, true)
    const region = container!.querySelector<HTMLElement>('[role="region"]')
    expect(region).not.toBeNull()
    expect(document.activeElement).toBe(region)
    const spoken = [...container!.querySelectorAll('.ai-uniwork-sr-only')].map((n) => n.textContent)
    expect(spoken).toContain(aiUniworkText('en', 'aiUniworkSendNeedsAck'))
    expect(panel.expand).toHaveBeenCalledTimes(1)
    expect(harness.runs).toEqual([])
  })

  it('a queued message or a preset going out leaves what the box holds', async () => {
    const panel = await mountThenPreset({ offered: true, acked: true })
    enqueueInComposer(container!, 'queued follow-up')
    ;(window as any).htmlApi.pickAttachments = vi.fn(async () => ({
      accepted: [{ path: '/tmp/notes.txt', name: 'notes.txt', ext: '.txt', sizeBytes: 4 }],
      rejected: [],
    }))
    // "add file" sits behind the plus menu where skills are on
    const click = async (selector: string) =>
      act(async () => {
        container!.querySelector<HTMLButtonElement>(selector)?.click()
      })
    await click('button.ai-plus-btn')
    await click('.ai-plus-pop .ai-plus-item')
    await click('button.ai-attach-btn')
    expect(container!.querySelector('.ai-attachments')).not.toBeNull()
    const box = container!.querySelector<HTMLTextAreaElement>('textarea.ai-input')!
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    act(() => {
      setter.call(box, 'still typing')
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })

    act(() => harness.finishRun?.())
    await flush()
    await flush()
    expect(harness.runs).toHaveLength(2)
    expect(box.value).toBe('still typing')
    expect(container!.querySelector('.ai-attachments')).not.toBeNull()

    act(() => harness.finishRun?.())
    await flush()
    await panel.firePreset(2)
    expect(harness.runs).toHaveLength(3)
    expect(box.value).toBe('still typing')
    expect(container!.querySelector('.ai-attachments')).not.toBeNull()
  })

  it('drops the box and the chat when another account signs in, not on a sign-out alone', async () => {
    const heard = new Set<(status: unknown) => void>()
    ;(window as any).uniworkCloudStatus = {
      get: async () => null,
      onChange: (handler: (status: unknown) => void) => {
        heard.add(handler)
        return () => heard.delete(handler)
      },
    }
    onTestFinished(() => {
      delete (window as any).uniworkCloudStatus
    })
    const signedInAs = async (accountId: string | null) => {
      act(() =>
        heard.forEach((handler) =>
          handler({
            state: accountId ? 'ready' : 'signed-out',
            signedIn: accountId !== null,
            accountId,
            orgId: 'org-1',
            orgName: 'Acme',
          }),
        ),
      )
      await flush()
    }
    ack({ account: 'first', org: 'org-1' })
    await mountThenPreset({ offered: true, acked: true })
    await signedInAs('first')
    act(() => harness.finishRun?.())
    await flush()
    ;(window as any).htmlApi.pickAttachments = vi.fn(async () => ({
      accepted: [{ path: '/tmp/notes.txt', name: 'notes.txt', ext: '.txt', sizeBytes: 4 }],
      rejected: [],
    }))
    const click = async (selector: string) =>
      act(async () => {
        container!.querySelector<HTMLButtonElement>(selector)?.click()
      })
    await click('button.ai-plus-btn')
    await click('.ai-plus-pop .ai-plus-item')
    await click('button.ai-attach-btn')
    expect(container!.querySelector('.ai-attachments')).not.toBeNull()
    const box = () => container!.querySelector<HTMLTextAreaElement>('textarea.ai-input')!
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    act(() => {
      setter.call(box(), 'words of the first account')
      box().dispatchEvent(new Event('input', { bubbles: true }))
    })

    await signedInAs(null)
    await signedInAs('first')
    expect(box().value).toBe('words of the first account')
    expect(container!.querySelector('.ai-msg-user')).not.toBeNull()
    expect(container!.querySelector('.ai-attachments') !== null).toBe(true)

    await signedInAs(null)
    await signedInAs('second')
    expect(box().value).toBe('')
    expect(container!.querySelector('.ai-msg-user')).toBeNull()
    expect(container!.querySelector('.ai-attachments') !== null).toBe(false)
  })

  it('a collapsed panel still says that it holds a draft or a queue, never the words', async () => {
    const panel = await mountThenPreset({ offered: true, acked: true })
    // what the shell reads before it puts a tab to sleep
    const holds = () =>
      container!.querySelector('[data-ai-held], .ai-queue-strip, .ai-attachments') !== null ||
      Array.from(container!.querySelectorAll('textarea')).some((el) => el.value.trim() !== '')
    const type = (text: string) => {
      const box = container!.querySelector<HTMLTextAreaElement>('textarea.ai-input')!
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      act(() => {
        setter.call(box, text)
        box.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }

    type('unsent words')
    await panel.firePreset(1, false)
    expect(holds()).toBe(true)
    expect(container!.querySelector('[data-ai-held]')?.textContent ?? '').not.toContain('unsent')

    await panel.firePreset(1, true)
    enqueueInComposer(container!, 'queued follow-up')
    await panel.firePreset(1, false)
    expect(holds()).toBe(true)

    await panel.firePreset(1, true)
    type('')
    act(() => harness.finishRun?.())
    await flush()
    await flush()
    act(() => harness.finishRun?.())
    await flush()
    await panel.firePreset(1, false)
    expect(container!.querySelector('[data-ai-held]')).toBeNull()
  })
  /** the shell's account pushes */
  function accounts() {
    const heard = new Set<(status: unknown) => void>()
    ;(window as any).uniworkCloudStatus = {
      get: async () => null,
      onChange: (handler: (status: unknown) => void) => {
        heard.add(handler)
        return () => heard.delete(handler)
      },
    }
    onTestFinished(() => {
      delete (window as any).uniworkCloudStatus
    })
    return async (accountId: string) => {
      act(() => heard.forEach((handler) => handler({ signedIn: true, accountId, orgId: 'o' })))
      await flush()
    }
  }

  const typeIn = (words: string) => {
    const box = container!.querySelector<HTMLTextAreaElement>('textarea.ai-input')!
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    act(() => {
      setter.call(box, words)
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const enter = async () => {
    act(() => {
      container!
        .querySelector('textarea.ai-input')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await flush()
  }
  const press = async (selector: string) => {
    await act(async () => {
      container!.querySelector<HTMLButtonElement>(selector)?.click()
    })
    await flush()
  }
  /** another account has its own disclosure: accept it as a person would */
  const acknowledge = async () => {
    typeIn('a first question')
    await enter()
    if (container!.querySelector('[role="region"] button')) {
      await press('[role="region"] button')
    }
    act(() => harness.finishRun?.())
    await flush()
    harness.runs.length = 0
  }
  /** a promise the test answers when it chooses */
  function held<T>() {
    let answer!: (value: T) => void
    const promise = new Promise<T>((resolve) => (answer = resolve))
    return {
      promise,
      answer: async (value: T) => {
        await act(async () => answer(value))
        await flush()
      },
    }
  }

  it("the first account's history, answering late, stays out of the second one's panel", async () => {
    const history = held<unknown[]>()
    const loadChat = vi.fn(() => history.promise)
    const store: Record<string, unknown> = {
      resolveChat: vi.fn(async () => ({ projectId: 'p', chatId: 'c' })),
      loadChat,
    }
    ;(window as any).projectApi = new Proxy(store, {
      get: (target, prop: string) => (target[prop] ??= vi.fn(async () => undefined)),
    })
    onTestFinished(() => {
      delete (window as any).projectApi
    })
    const signedInAs = accounts()
    await mountThenPreset({ offered: true, acked: true })
    await signedInAs('first')
    await signedInAs('second')
    await history.answer([{ role: 'user', text: 'a question of the first account' }])
    expect(container!.textContent).not.toContain('a question of the first account')
    expect(loadChat).toHaveBeenCalledTimes(1)
  })

  it('a send of the first account still waiting to start runs nothing after the cut', async () => {
    const signedInAs = accounts()
    await mountThenPreset({ offered: true, acked: true })
    await signedInAs('first')
    act(() => harness.finishRun?.())
    await flush()
    await acknowledge()
    const settings = held<unknown>()
    ;(window as any).htmlApi.getAiSettings = vi.fn(() => settings.promise)
    typeIn('start of the first account')
    await enter()
    expect((window as any).htmlApi.getAiSettings).toHaveBeenCalled()
    await signedInAs('second')
    await settings.answer(undefined)
    expect(harness.runs).toEqual([])
  })

  it('a file added while a send prepares its skills stays in the draft, not in the message', async () => {
    await mountThenPreset({ offered: true, acked: true })
    act(() => harness.finishRun?.())
    await flush()
    const body = held<string>()
    ;(window as any).htmlApi.skillsList = vi.fn(async () => [
      { name: 'tables', description: 'Rows', relevant: true },
    ])
    ;(window as any).htmlApi.skillText = vi.fn(() => body.promise)
    const file = (name: string) => ({
      accepted: [{ path: '/f/' + name, name, ext: 'txt', size: 1 }],
      rejected: [],
    })
    ;(window as any).htmlApi.pickAttachments = vi.fn(async () => file('old.txt'))
    // the file that comes later is pasted: the + menu waits while the skills are prepared
    ;(window as any).htmlApi.getPathForFile = vi.fn(() => '/f/later.txt')
    ;(window as any).htmlApi.addAttachmentPaths = vi.fn(async () => file('later.txt'))
    const plus = async (which: 'file' | 'skills') => {
      await press('.ai-plus-btn')
      await act(async () => {
        ;[...container!.querySelectorAll<HTMLButtonElement>('.ai-plus-item')]
          .find((item) => !!item.querySelector('.ai-plus-chevron') === (which === 'skills'))
          ?.click()
      })
      await flush()
    }
    typeIn('Draft')
    await plus('file')
    expect(container!.querySelector('.ai-attachments')?.textContent).toContain('old.txt')
    await plus('skills')
    await press('.ai-plus-skill')
    await enter()
    await act(async () => {
      const paste = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(paste, 'clipboardData', {
        value: { files: [new File(['x'], 'later.txt')], getData: () => '' },
      })
      container!.querySelector('textarea.ai-input')!.dispatchEvent(paste)
    })
    await flush()
    await body.answer('Add a header row.')
    await flush()

    expect(harness.runs).toHaveLength(2)
    const sent = [...container!.querySelectorAll('.ai-msg-attachments')].at(-1)
    expect(sent?.textContent).toContain('old.txt')
    expect(sent?.textContent).not.toContain('later.txt')
    const draft = container!.querySelector('.ai-attachments')
    expect(draft?.textContent).toContain('later.txt')
    expect(draft?.textContent).not.toContain('old.txt')
  })

  it('words typed while a send prepares its skills stay in the box', async () => {
    await mountThenPreset({ offered: true, acked: true })
    act(() => harness.finishRun?.())
    await flush()
    const body = held<string>()
    ;(window as any).htmlApi.skillsList = vi.fn(async () => [
      { name: 'tables', description: 'Rows', relevant: true },
    ])
    ;(window as any).htmlApi.skillText = vi.fn(() => body.promise)
    typeIn('Draft')
    await press('.ai-plus-btn')
    // where files can be attached, the skills sit behind their own row
    await act(async () => {
      ;[...container!.querySelectorAll<HTMLButtonElement>('.ai-plus-item')]
        .find((item) => item.querySelector('.ai-plus-chevron'))
        ?.click()
    })
    await flush()
    await press('.ai-plus-skill')
    await enter()
    typeIn('Draft and one more thing')
    await body.answer('Add a header row.')
    await flush()
    expect(harness.runs).toHaveLength(2)
    expect(harness.runs[1]).not.toContain('one more thing')
    expect(container!.querySelector<HTMLTextAreaElement>('textarea.ai-input')!.value).toBe(
      'Draft and one more thing',
    )
  })

  it('a queue whose elements are all gone posts nothing, keeps its entries and says why', async () => {
    const panel = await mountThenPreset({ offered: true, acked: true })
    act(() => harness.finishRun?.())
    await flush()
    const sid = [...buildParseMap(PAGE, 1, null).bySid.values()].find((e) => e.tag === 'h1')!.sid
    const onQueueClear = vi.fn()
    const onQueueConsume = vi.fn()
    await panel.give({
      editQueue: [{ qid: 'q1', sid, tag: 'h1', capturedText: 'Quarterly', instruction: 'shorter' }],
      onQueueClear,
      onQueueConsume,
    })
    const send = container!.querySelector<HTMLButtonElement>('.ai-queue-foot .ai-queue-send')!
    expect(send.disabled).toBe(false)
    panel.setText('<!doctype html>\n<html><body></body></html>')
    act(() => send.click())
    await flush()
    expect(harness.runs).toHaveLength(1)
    expect(container!.querySelectorAll('.ai-msg-user')).toHaveLength(1)
    expect(onQueueClear).not.toHaveBeenCalled()
    expect(onQueueConsume).not.toHaveBeenCalled()
    expect(container!.querySelector('.ai-attach-notice')?.textContent).toBe(
      'The target text was deleted',
    )
  })
})
