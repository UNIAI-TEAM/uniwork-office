// @vitest-environment jsdom
import { AI_QUEUE_LABELS } from '@genoffice/ui'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../src/renderer/src/locale'
import { en } from '../src/renderer/src/i18n/askuni/en'
import { vi as viStrings } from '../src/renderer/src/i18n/askuni/vi'

// the opening screen and the two headers of Mind, drawn as the web draws them
const mocks = vi.hoisted(() => ({
  stream: {
    state: { status: 'idle' as string, conversationId: null as string | null },
    ask: vi.fn(),
    stop: vi.fn(),
    reset: vi.fn(),
  },
}))
vi.mock('../src/renderer/src/askuni-v2/use-ask-uni-stream', () => ({
  useAskUniStream: () => mocks.stream,
}))
vi.mock('../src/renderer/src/askuni-v2/AskUniThread', async () => {
  const { createElement } = await import('react')
  return { AskUniThread: () => createElement('div', { 'data-testid': 'thread' }) }
})
import { AskUniPanel } from '../src/renderer/src/askuni-v2/AskUniPanel'
import { greetingName } from '../src/renderer/src/askuni-v2/greeting'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('the name Mind greets a person by', () => {
  it.each([
    ['Nguyễn Minh Anh', 'Anh'],
    ['Đặng Thu Hà', 'Hà'],
    ['Anna Lee', 'Anna'],
    ['Quang', 'Quang'],
    ['  ', ''],
  ])('%s is called %s', (full, called) => {
    expect(greetingName(full)).toBe(called)
  })
})

describe('Mind opening screen', () => {
  let host: HTMLDivElement
  let root: Root

  async function mount(
    props: Partial<Parameters<typeof AskUniPanel>[0]> = {},
    lang: 'en' | 'vi' = 'en',
  ): Promise<void> {
    await act(async () => {
      root.render(
        h(LocaleProvider, {
          initial: lang,
          children: h(AskUniPanel, {
            workspaceId: 'ws-1',
            userName: 'Nguyễn Minh Anh',
            ...props,
          }),
        }),
      )
    })
    await act(async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve()
    })
  }
  const panel = () => host.querySelector('.askuni2-panel') as HTMLElement
  const box = () => host.querySelector('textarea') as HTMLTextAreaElement
  const back = () => host.querySelector<HTMLButtonElement>('button[data-action="back"]')
  const history = () => host.querySelector('button.askuni2-title-btn') as HTMLButtonElement

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 31, 19, 5))
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    localStorage.clear()
    mocks.stream.state = { status: 'idle', conversationId: null }
    mocks.stream.ask.mockReset()
    mocks.stream.reset.mockReset()
    ;(window as unknown as { aiOffice: unknown }).aiOffice = {
      askUniConversations: vi.fn(async () => ({
        ok: true,
        conversations: [{ id: 'c1', title: 'Overdue tasks', createdAt: '', updatedAt: '' }],
      })),
      askUniCapabilities: vi.fn(async () => ({ ok: false, error: 'error' })),
    }
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    delete (window as unknown as { aiOffice?: unknown }).aiOffice
    vi.useRealTimers()
  })

  it('draws Mind, the greeting, the question, the band and the line under the box', async () => {
    await mount({}, 'vi')
    expect(panel().classList.contains('is-opening')).toBe(true)
    expect(host.querySelector('.askuni2-hero svg')).not.toBeNull()
    expect(host.querySelector('.askuni2-greeting')?.textContent).toBe('Chào buổi tối, Anh')
    expect(host.querySelector('.askuni2-lede')?.textContent).toBe(viStrings.askUniLede)
    expect(host.querySelector('.askuni2-band')?.textContent).toBe(viStrings.askUniBand)
    expect(host.querySelector('.askuni2-band svg')).not.toBeNull()
    expect(host.querySelector('.askuni2-disclaimer')?.textContent).toBe(viStrings.askUniDisclaimer)
    expect(box().placeholder).toBe(viStrings.askUniOpeningPlaceholder)
    expect(host.textContent).not.toContain(viStrings.askUniEmptyTitle)
    // the panel has no back button here, only the history
    expect(back()).toBeNull()
    expect(history()).not.toBeNull()
  })

  it.each([
    [8, en.askUniGreetingMorning],
    [12, en.askUniGreetingNoon],
    [15, en.askUniGreetingAfternoon],
    [18, en.askUniGreetingEvening],
  ])('at %i o’clock the greeting follows the hour', async (hour, template) => {
    vi.setSystemTime(new Date(2026, 11, 31, hour, 0))
    await mount()
    expect(host.querySelector('.askuni2-greeting')?.textContent).toBe(
      template.replace('{name}', 'Anh'),
    )
  })

  it('greets nobody by name when there is none', async () => {
    await mount({ userName: '' })
    expect(host.querySelector('.askuni2-greeting')).toBeNull()
    expect(host.querySelector('.askuni2-lede')).not.toBeNull()
  })

  it('puts what the host hands over under the box, on the opening screen only', async () => {
    const below = h('p', { id: 'below' }, 'recent files')
    await mount({ below })
    const under = host.querySelector('#below') as HTMLElement
    expect(under).not.toBeNull()
    expect(box().compareDocumentPosition(under) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    mocks.stream.state = { status: 'streaming', conversationId: null }
    await mount({ below })
    expect(host.querySelector('#below')).toBeNull()
  })

  it('a conversation has the web header, a follow-up box, and no opening pieces', async () => {
    await mount()
    const composer = box()
    mocks.stream.state = { status: 'streaming', conversationId: null }
    await mount()
    // the box is the same one: a draft and the caret survive the change of screen
    expect(box()).toBe(composer)
    expect(panel().classList.contains('is-opening')).toBe(false)
    expect(host.querySelector('.askuni2-band')).toBeNull()
    expect(host.querySelector('.askuni2-disclaimer')).toBeNull()
    expect(host.querySelector('.askuni2-hero')).toBeNull()
    // while an answer runs the box says what Enter and Esc do, as on the web
    expect(box().placeholder).toBe(AI_QUEUE_LABELS.en.queuePlaceholder)
    expect(back()?.textContent).toContain(en.askUniBack)
    mocks.stream.state = { status: 'done', conversationId: null }
    await mount()
    expect(box().placeholder).toBe(en.askUniFollowupPlaceholder)
  })

  it('goes back to the opening screen by the button and by Escape', async () => {
    mocks.stream.state = { status: 'done', conversationId: null }
    await mount()
    const escape = () =>
      act(async () => {
        box().dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        )
      })
    await act(async () => back()!.click())
    expect(mocks.stream.reset).toHaveBeenCalledTimes(1)
    await escape()
    expect(mocks.stream.reset).toHaveBeenCalledTimes(2)
  })

  it('Escape leaves a running answer alone', async () => {
    mocks.stream.state = { status: 'streaming', conversationId: null }
    await mount()
    await act(async () => {
      back()!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
    })
    expect(mocks.stream.reset).not.toHaveBeenCalled()
  })

  it('Escape that a popover already took does not leave the conversation', async () => {
    mocks.stream.state = { status: 'done', conversationId: null }
    await mount()
    await act(async () => history().click())
    await act(async () => {
      host
        .querySelector('[role="dialog"]')!
        .dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        )
    })
    expect(mocks.stream.reset).not.toHaveBeenCalled()
  })
})
