// @vitest-environment jsdom
// Sheets chooses the disclosure by the open file, as the other editors do: only a workbook with no
// file of its own is told about files on this computer, and each file is acknowledged by itself.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { setUniworkAiAvailable } from '@genoffice/ai-provider'
import { ack, aiUniworkText } from '@genoffice/ui'
import { AiChatPanel } from '../src/renderer/ai/AiChatPanel'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import { readyUniworkAi, resetUniworkAi } from '../../../packages/ui/tests/helpers/uniwork-ack'

describe('sheets panel disclosure by file', () => {
  let root: Root
  let host: HTMLElement

  const render = async (filePath: string | null) => {
    await act(async () => {
      root.render(
        createElement(
          LocaleProvider,
          { initial: 'en', children: null },
          createElement(AiChatPanel, {
            isOpen: true,
            hasContent: true,
            filePath,
            chat: [],
            attachments: [],
            attachNotice: null,
            onPickAttachments: () => {},
            onAddAttachmentPaths: () => {},
            onAddPastedImage: () => {},
            onRemoveAttachment: () => {},
            prompt: '',
            preview: null,
            aiBusy: false,
            onPromptChange: () => {},
            onSend: () => {},
            onStop: () => {},
            onNewChat: () => {},
            onUndo: () => {},
            scopeRange: null,
            scopeColumns: null,
            scopeLocked: false,
            onScopeDismiss: () => {},
            onCitation: () => {},
            onExpand: () => {},
            onCollapse: () => {},
          }),
        ),
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
  const line = () => host.querySelector('.ai-uniwork-disclosure-short')?.textContent ?? null
  const card = () => host.querySelector('.ai-uniwork-disclosure')
  const restart = aiUniworkText('en', 'aiUniworkLocalFileRestart')

  beforeAll(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollTo ??= () => {}
  })
  const mount = () => {
    vi.stubGlobal(
      'desktopApi',
      new Proxy(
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
    )
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  }
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    resetUniworkAi()
    vi.unstubAllGlobals()
  })

  it('a workbook with a file says nothing about files on this computer', async () => {
    readyUniworkAi('/w/budget.xlsx')
    mount()
    await render('/w/budget.xlsx')
    expect(line()).not.toBeNull()
    expect(line()).not.toContain(restart)
  })

  it('a workbook with no file yet does', async () => {
    readyUniworkAi()
    mount()
    await render(null)
    expect(line()).toContain(restart)
  })

  it('asks for each file by itself', async () => {
    readyUniworkAi('/w/budget.xlsx')
    mount()
    await render('/w/other.xlsx')
    expect(card()).not.toBeNull()
  })

  it('does not ask again when a new workbook gets its file', async () => {
    // an acknowledgement is only kept for a signed-in account
    setUniworkAiAvailable(true)
    ack({ account: 'acc-1', org: 'org-1', document: 'local' })
    const signedIn = {
      state: 'ready',
      signedIn: true,
      accountId: 'acc-1',
      orgId: 'org-1',
      orgName: 'Acme',
    }
    vi.stubGlobal('uniworkCloudStatus', {
      get: async () => signedIn,
      onChange: () => () => {},
      signIn: () => {},
    })
    mount()
    await render(null)
    await render('/w/new.xlsx')
    expect(card()).toBeNull()
    expect(line()).not.toBeNull()
  })
})
