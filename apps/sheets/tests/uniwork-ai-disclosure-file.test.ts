// @vitest-environment jsdom
// The words follow where the question goes: only a UniWork document is spared the sentence about
// files on this computer. Each file is acknowledged by itself, and a blank workbook's answer follows
// it to a file on the word of its first save alone.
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
  const onSend = vi.fn()

  const render = async (filePath: string | null, extra: Record<string, unknown> = {}) => {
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
            onSend,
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
            ...extra,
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
    onSend.mockClear()
    act(() => root.unmount())
    host.remove()
    resetUniworkAi()
    vi.unstubAllGlobals()
  })

  it('a blank workbook is told about files on this computer', async () => {
    readyUniworkAi()
    mount()
    await render(null)
    expect(line()).toContain(restart)
  })

  it('so is a local file with a path: it is not a UniWork document', async () => {
    readyUniworkAi('/w/budget.xlsx')
    mount()
    await render('/w/budget.xlsx')
    expect(line()).toContain(restart)
  })

  it('a UniWork document is not', async () => {
    readyUniworkAi('/w/budget.xlsx')
    mount()
    await render('/w/budget.xlsx', { uniworkBound: true })
    expect(line()).not.toBeNull()
    expect(line()).not.toContain(restart)
  })

  it('asks for each file by itself', async () => {
    readyUniworkAi('/w/budget.xlsx')
    mount()
    await render('/w/other.xlsx')
    expect(card()).not.toBeNull()
  })

  describe('a blank workbook already acknowledged', () => {
    const listeners: ((snap: unknown) => void)[] = []
    const setStatus = (orgId: string) => listeners.forEach((cb) => cb(signedIn(orgId)))
    const signedIn = (orgId: string) => ({
      state: 'ready',
      signedIn: true,
      accountId: 'acc-1',
      orgId,
      orgName: 'Acme',
    })
    const start = async () => {
      // an acknowledgement is only kept for a signed-in account
      listeners.length = 0
      setUniworkAiAvailable(true)
      ack({ account: 'acc-1', org: 'org-1', document: 'local' })
      vi.stubGlobal('uniworkCloudStatus', {
        get: async () => signedIn('org-1'),
        onChange: (cb: (snap: unknown) => void) => {
          listeners.push(cb)
          return () => {}
        },
        signIn: () => {},
      })
      mount()
      // the account is known before any file is
      await render(null)
      expect(card()).toBeNull()
    }
    const pressEnter = async () => {
      const box = host.querySelector<HTMLTextAreaElement>('textarea')!
      await act(async () => {
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
    }

    it('is not asked again when its first save gives it a file', async () => {
      await start()
      await render('/w/new.xlsx', { blankSaved: { path: '/w/new.xlsx' } })
      expect(card()).toBeNull()
      expect(line()).not.toBeNull()
    })

    it('waits for the saved file when the word of the save comes first', async () => {
      await start()
      const blankSaved = { path: '/w/new.xlsx' }
      await render(null, { blankSaved })
      await render('/w/new.xlsx', { blankSaved })
      expect(card()).toBeNull()
    })

    it('says nothing for another workbook opened in its place: Send waits for an answer', async () => {
      await start()
      await render('/w/b.xlsx', { prompt: 'sum column A' })
      expect(card()).not.toBeNull()
      await pressEnter()
      expect(onSend).not.toHaveBeenCalled()
    })

    it('nor for a file that is not the one saved', async () => {
      await start()
      await render('/w/b.xlsx', { blankSaved: { path: '/w/new.xlsx' } })
      expect(card()).not.toBeNull()
    })

    it('carries once: another organization is asked about the file', async () => {
      await start()
      ack({ account: 'acc-1', org: 'org-2', document: 'local' })
      await render('/w/new.xlsx', { blankSaved: { path: '/w/new.xlsx' } })
      await act(async () => setStatus('org-2'))
      expect(card()).not.toBeNull()
    })
  })
})
