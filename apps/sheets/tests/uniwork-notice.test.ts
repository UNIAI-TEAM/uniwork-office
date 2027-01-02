// @vitest-environment jsdom
// The Mind notice in this editor's real panel: what it says from a blank file to another account.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { NoticedChatPanel } from './helpers/noticed-chat-panel'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import {
  noticeJourney,
  noticeLineInView,
  noticeWorld,
} from '../../../packages/ui/tests/helpers/uniwork-notice-journey'

let root: Root | null = null
let container: HTMLElement | null = null
let world: ReturnType<typeof noticeWorld> | null = null

beforeAll(() => {
  Element.prototype.scrollTo ??= () => {}
})
afterEach(() => {
  if (root) act(() => root!.unmount())
  container?.remove()
  root = container = null
  world?.dispose()
  world = null
  vi.unstubAllGlobals()
})

function host(): HTMLElement {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  return container
}

describe('the Mind notice (sheets)', () => {
  it('follows where the question goes and asks once per account and organization', async () => {
    const container = host()
    world = noticeWorld()
    vi.stubGlobal(
      'desktopApi',
      world.preload({ getAiSettings: async () => ({ provider: 'uniwork', providers: {} }) }),
    )
    const noop = (): void => {}
    let clarify: unknown = null
    const show = (path: string | null) =>
      root!.render(
        createElement(
          LocaleProvider,
          { initial: 'en', children: null },
          createElement(NoticedChatPanel, {
            isOpen: true,
            hasContent: false,
            chat: [],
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
            onSend: noop,
            onStop: noop,
            onNewChat: noop,
            onUndo: noop,
            onExpand: noop,
            onCollapse: noop,
            ...(path ? { askUniBindingKey: `${path}|l` } : {}),
            clarify,
          } as never),
        ),
      )
    await noticeJourney(world, container, show)
    clarify = {
      questions: [{ id: 'q', label: 'Q?', options: ['A'] }],
      onSubmit: noop,
      onSkip: noop,
    }
    await act(async () => show(null))
    expect(noticeLineInView(container), 'the sentence stays under the card').toBe(true)
  })
})
