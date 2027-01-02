// @vitest-environment jsdom
// UNI-2264: the shell runs a preset from outside (the desktop shell's, or the job a web host hands
// over with `ai.start`) once the workbook has opened, word for word and only once; one that cannot be
// sent now waits in the composer.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import type { AiChatMessage } from '../src/renderer/ai/AiChatPanel'
import { NoticedChatPanel } from './helpers/noticed-chat-panel'
import { resetForTest } from '../src/renderer/capabilities'
import { ExcelShell } from '../src/renderer/ExcelShell'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import { baseProps } from './helpers/shell-props'
import { readyUniworkAi, resetUniworkAi } from '../../../packages/ui/tests/helpers/uniwork-ack'

const JOB = 'Build this workbook from the job:  Plan\n- Goals'
const noop = () => {}

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})
afterAll(() => vi.unstubAllGlobals())

describe('ExcelShell: a preset from outside', () => {
  let root: Root | null = null
  let container: HTMLElement | null = null

  beforeAll(() => {
    ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  })
  afterEach(async () => {
    if (root) await act(async () => root?.unmount())
    root = null
    container?.remove()
    container = null
    Object.assign(window, { desktopApi: undefined })
    resetForTest()
  })

  /** `provider`: what the bridge answers when the shell reads the saved settings */
  function mount(provider = 'uniwork') {
    Object.assign(window, {
      desktopApi: {
        onLanguageChanged: () => () => undefined,
        capabilities: { ai: false },
        getAiSettings: async () => ({ provider, providers: {} }),
      },
    })
    resetForTest()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const sends: unknown[][] = []
    const prompts: string[] = []
    let answer = true
    const render = async (props: Record<string, unknown>) => {
      await act(async () => {
        root!.render(
          createElement(LocaleProvider, {
            initial: 'en',
            children: createElement(ExcelShell, {
              ...baseProps,
              onSend: (...args: unknown[]) => {
                sends.push(args)
                return answer
              },
              onPromptChange: (p: string) => prompts.push(p),
              ...props,
            } as never),
          }),
        )
      })
    }
    const wait = async (ms: number) => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms))
      })
    }
    return {
      render,
      wait,
      sends,
      prompts,
      refuse: () => {
        answer = false
      },
    }
  }

  it('waits while the workbook opens, then sends the text once with its display words', async () => {
    const shell = mount()
    const aiPreset = { text: JOB, nonce: 3, autoRun: true, displayText: 'Build it' }
    await shell.render({ openingWorkbook: true, aiPreset })
    await shell.wait(200)
    expect(shell.sends).toEqual([])
    await shell.render({ openingWorkbook: false, aiPreset })
    await shell.wait(200)
    expect(shell.sends).toEqual([[JOB, undefined, undefined, 'Build it']])
    // the same preset again (another open, a re-render) never sends twice
    await shell.render({ openingWorkbook: true, aiPreset })
    await shell.render({ openingWorkbook: false, aiPreset })
    await shell.wait(200)
    expect(shell.sends).toHaveLength(1)
    expect(shell.prompts).toEqual([])
  })

  it('a host job runs on UniWork AI, the one provider, whatever a legacy settings file names', async () => {
    const shell = mount('openai')
    await shell.render({ aiPreset: { text: JOB, nonce: 5, autoRun: true, uniworkOnly: true } })
    await shell.wait(200)
    expect(shell.sends).toEqual([[JOB, undefined, undefined, undefined]])
    expect(shell.prompts).toEqual([])
  })

  it('a preset the send refuses waits in the composer, word for word', async () => {
    const shell = mount()
    shell.refuse()
    await shell.render({ aiPreset: { text: JOB, nonce: 4, autoRun: true } })
    await shell.wait(200)
    expect(shell.sends).toHaveLength(1)
    expect(shell.prompts).toEqual([JOB])
  })
})

describe('AiChatPanel: Retry of a bubble that shows other words than it sent', () => {
  let root: Root | null = null
  let container: HTMLElement | null = null

  afterEach(async () => {
    if (root) await act(async () => root?.unmount())
    root = null
    container?.remove()
    container = null
    Object.assign(window, { desktopApi: undefined })
    resetUniworkAi()
  })

  it('sends the sent text again and keeps the bubble words', async () => {
    ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollTo ??= () => {}
    // every turn runs on UniWork AI: its disclosure is acknowledged for the workbook first
    readyUniworkAi()
    Object.assign(window, {
      desktopApi: new Proxy(
        {},
        {
          get: (_t, prop: string) =>
            prop === 'getAiSettings'
              ? () => Promise.resolve({ provider: 'uniwork', providers: {} })
              : /^on[A-Z]/.test(prop)
                ? () => () => {}
                : () => Promise.resolve(undefined),
        },
      ),
    })
    const chat: AiChatMessage[] = [
      { role: 'user', text: 'Build it', instruction: JOB, tools: [], undelivered: true },
      { role: 'assistant', text: 'network down', tools: [], isError: true },
    ]
    const sends: unknown[][] = []
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root!.render(
        createElement(
          LocaleProvider,
          { initial: 'en', children: null },
          createElement(NoticedChatPanel, {
            isOpen: true,
            hasContent: true,
            chat,
            attachments: [],
            attachNotice: null,
            onPickAttachments: noop,
            onAddAttachmentPaths: noop,
            onAddPastedImage: noop,
            onRemoveAttachment: noop,
            prompt: '',
            preview: null,
            aiBusy: false,
            onPromptChange: noop,
            onSend: (...args: unknown[]) => {
              sends.push(args)
            },
            onStop: noop,
            onNewChat: noop,
            onUndo: noop,
            scopeRange: null,
            scopeColumns: null,
            scopeLocked: false,
            onScopeDismiss: noop,
            onCitation: noop,
            onExpand: noop,
            onCollapse: noop,
          } as never),
        ),
      )
    })
    const retry = container.querySelector<HTMLButtonElement>('.ai-msg-undelivered .ai-retry-btn')!
    await act(async () => retry.click())
    expect(sends).toEqual([[JOB, [], 0, 'Build it']])
  })
})
