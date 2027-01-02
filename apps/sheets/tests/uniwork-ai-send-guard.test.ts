// @vitest-environment jsdom
// Sheets answers without UniWork AI: while it is not offered, the fixed planner does (UNI-2309), so
// no need hint closes Send, the queue or App.tsx's handleSend (which cannot be mounted in jsdom
// because of Univer, so it is pinned from source). UniWork AI is the one provider, so its
// disclosure gates every send entry.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { setUniworkAiAvailable } from '@genoffice/ai-provider'
import { ack, aiUniworkText, createUniworkSendGate, setAiModelNeedHint } from '@genoffice/ui'
import { InMemoryWorkbookAdapter } from '@genoffice/xlsx-gateway/domain/in-memory-workbook'
import type { AiChatMessage } from '../src/renderer/ai/AiChatPanel'
import { NoticedChatPanel } from './helpers/noticed-chat-panel'
import { agentConfigured } from '../src/renderer/ai/agent-configured'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import { runDeterministicPlan, type PlanContext } from '../src/renderer/plan-operations'
import {
  ackUniworkDisclosureInFile,
  resetUniworkAi,
} from '../../../packages/ui/tests/helpers/uniwork-ack'

const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe('sheets panel send entry and queue submit (RF3-3)', () => {
  let root: Root | null = null
  let container: HTMLElement | null = null

  beforeAll(() => {
    ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollTo ??= () => {}
  })
  afterEach(() => {
    if (root) act(() => root!.unmount())
    container?.remove()
    root = null
    container = null
    act(() => setAiModelNeedHint(null))
    // the in-memory empty-account ack must not leak into the next test
    resetUniworkAi()
    vi.unstubAllGlobals()
  })

  it('UniWork AI not offered holds no queued item: it goes out on settle for the fixed planner (RF3-3)', async () => {
    const runs: string[] = []
    // not offered (the default here), the disclosure acknowledged
    ackUniworkDisclosureInFile()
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
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const chat: AiChatMessage[] = [
      { role: 'user', text: 'first turn', tools: [] },
      { role: 'assistant', text: '', tools: [], streaming: true },
    ]
    let currentPrompt = 'queued follow-up'
    const render = (aiBusy: boolean, promptText = currentPrompt) => {
      currentPrompt = promptText
      act(() =>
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
              onPickAttachments: () => {},
              onAddAttachmentPaths: () => {},
              onAddPastedImage: () => {},
              onRemoveAttachment: () => {},
              prompt: currentPrompt,
              preview: null,
              aiBusy,
              onPromptChange: (next) => {
                currentPrompt = next
              },
              onSend: (text) => {
                if (text) runs.push(text)
              },
              // matches ExcelShell.tsx's onSendQueued wrapper around onSend
              onSendQueued: (text) => {
                if (aiBusy) return false
                runs.push(text)
                return true
              },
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
        ),
      )
    }

    render(true, 'queued follow-up')
    await flush()

    const textarea = container.querySelector<HTMLTextAreaElement>('textarea.ai-input')!
    act(() => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(container.querySelector('.ai-queue-strip')).not.toBeNull()
    expect(runs).toEqual([])

    // words typed while the run goes on are still in the box after the queued item leaves
    render(true, 'still typing')
    render(false)
    await flush()
    await flush()

    expect(runs).toEqual(['queued follow-up'])
    expect(currentPrompt).toBe('still typing')
    expect(textarea.value).toBe('still typing')
  })

  it('a queued item stays queued while the disclosure is unacknowledged, and the ack alone does not send it to another organization (RF4-1)', async () => {
    const runs: string[] = []
    setUniworkAiAvailable(true)
    const snapshot = (orgId: string) => ({
      state: 'ready',
      signedIn: true,
      accountId: 'acc-1',
      orgId,
      orgName: 'Acme',
    })
    const heard = new Set<(snap: unknown) => void>()
    const push = (snap: unknown) => heard.forEach((handler) => handler(snap))
    vi.stubGlobal('uniworkCloudStatus', {
      get: vi.fn(async () => snapshot('org-1')),
      onChange: (handler: (snap: unknown) => void) => {
        heard.add(handler)
        return () => heard.delete(handler)
      },
      signIn: vi.fn(),
    })
    // the account has acknowledged the disclosure for the workbook in its first organisation
    ack({ account: 'acc-1', org: 'org-1' })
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
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const chat: AiChatMessage[] = [
      { role: 'user', text: 'first turn', tools: [] },
      { role: 'assistant', text: '', tools: [], streaming: true },
    ]
    let currentPrompt = 'queued follow-up'
    const render = (aiBusy: boolean, promptText = currentPrompt) => {
      currentPrompt = promptText
      act(() =>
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
              onPickAttachments: () => {},
              onAddAttachmentPaths: () => {},
              onAddPastedImage: () => {},
              onRemoveAttachment: () => {},
              prompt: currentPrompt,
              preview: null,
              aiBusy,
              onPromptChange: (next) => {
                currentPrompt = next
              },
              onSend: (text) => {
                if (text) runs.push(text)
              },
              // matches ExcelShell.tsx's onSendQueued wrapper around onSend
              onSendQueued: (text) => {
                if (aiBusy) return false
                runs.push(text)
                return true
              },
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
        ),
      )
    }

    render(true, 'queued follow-up')
    await flush()

    const textarea = container.querySelector<HTMLTextAreaElement>('textarea.ai-input')!
    act(() => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(container.querySelector('.ai-queue-strip')).not.toBeNull()
    expect(runs).toEqual([])

    // another organisation is selected while the run is going: its disclosure is not acknowledged yet
    // (another account would drop the queue instead)
    act(() => push(snapshot('org-2')))
    await flush()
    render(false, '')
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 900))
    })

    expect(container.querySelector('[role="region"]')).not.toBeNull()
    expect(runs).toEqual([])
    expect(container.querySelector('.ai-queue-strip')).not.toBeNull()

    act(() => {
      container!.querySelector<HTMLButtonElement>('[role="region"] button')!.click()
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 900))
    })
    // written for the first organisation: it goes to the second one only when the person resumes it
    expect(runs).toEqual([])
    act(() => container!.querySelector<HTMLButtonElement>('.ai-queue-pause')!.click())
    await flush()
    expect(runs).toEqual(['queued follow-up'])
  })

  it('retry of an undelivered message with the disclosure unacknowledged sends nothing, focuses the disclosure, and goes through after the ack (core4b)', async () => {
    const sent: string[] = []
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
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const chat: AiChatMessage[] = [
      { role: 'user', text: 'first turn', tools: [], undelivered: true },
    ]
    act(() =>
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
            onPickAttachments: () => {},
            onAddAttachmentPaths: () => {},
            onAddPastedImage: () => {},
            onRemoveAttachment: () => {},
            prompt: '',
            preview: null,
            aiBusy: false,
            onPromptChange: () => {},
            onSend: (text) => {
              if (text) sent.push(text)
              return true
            },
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
      ),
    )
    await flush()
    await flush()

    const region = container.querySelector<HTMLElement>('[role="region"]')
    expect(region).not.toBeNull()
    act(() => {
      container!.querySelector<HTMLButtonElement>('.ai-retry-btn')!.click()
    })
    expect(sent).toEqual([])
    expect(document.activeElement).toBe(region)

    act(() => {
      region!.querySelector<HTMLButtonElement>('button')!.click()
    })
    act(() => {
      container!.querySelector<HTMLButtonElement>('.ai-retry-btn')!.click()
    })
    expect(sent).toEqual(['first turn'])
  })

  it('an AI entry that fires while the panel is collapsed expands it, then announces the needs-ack line and focuses the disclosure; nothing is sent (RF5-1)', async () => {
    const sent: string[] = []
    const expand = vi.fn()
    // the shell owns the gate and hands it down; its onSend wrapper refuses through it
    const gate = createUniworkSendGate()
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
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const render = (isOpen: boolean) =>
      act(() =>
        root!.render(
          createElement(
            LocaleProvider,
            { initial: 'en', children: null },
            createElement(NoticedChatPanel, {
              isOpen,
              sendGate: gate,
              hasContent: true,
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
              onSend: (text) => {
                if (text) sent.push(text)
                return true
              },
              onStop: () => {},
              onNewChat: () => {},
              onUndo: () => {},
              scopeRange: null,
              scopeColumns: null,
              scopeLocked: false,
              onScopeDismiss: () => {},
              onCitation: () => {},
              onExpand: expand,
              onCollapse: () => {},
            }),
          ),
        ),
      )
    render(true)
    await flush()
    await flush()
    render(false)
    await flush()

    // a ribbon run or preset while collapsed: the shell wrapper asks the gate first
    expect(gate.refuse()).toBe(true)
    expect(expand).toHaveBeenCalledTimes(1)
    expect(sent).toEqual([])

    render(true)
    await flush()
    await flush()
    const region = container.querySelector<HTMLElement>('[role="region"]')
    expect(region).not.toBeNull()
    expect(document.activeElement).toBe(region)
    const spoken = [...container.querySelectorAll('.ai-uniwork-sr-only')].map((n) => n.textContent)
    expect(spoken).toContain(aiUniworkText('en', 'aiUniworkSendNeedsAck'))
    expect(expand).toHaveBeenCalledTimes(1)
    expect(sent).toEqual([])
  })

  it('ExcelShell routes every AI entry (Send, retry, presets, ribbon runs, selection ask) through one UniWork gate (core4b, pinned from source: ExcelShell cannot be mounted in jsdom)', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const shell = readFileSync(join(here, '../src/renderer/ExcelShell.tsx'), 'utf8')
    // App's gate, or one of its own where the shell is mounted without App
    expect(shell).toContain('const uniworkSendGate = sendGate ?? ownSendGate')
    // it answers whether the send went out (a preset that did not waits in the composer, UNI-2264)
    const send = shell.slice(
      shell.indexOf('const onSend: typeof onSendRaw'),
      shell.indexOf('\n  }', shell.indexOf('const onSend: typeof onSendRaw')),
    )
    expect(send).toMatch(/if \(uniworkSendGate\.refuse\(\)\) return false\s*return prepared/)
    expect(shell).toContain('sendGate={uniworkSendGate}')
    // no entry calls the raw prop around the gate
    expect(send.match(/onSendRaw\(/g)).toHaveLength(2)
    expect(shell.replace(send, '')).not.toContain('onSendRaw(')
  })

  it('another account signing in empties the box and starts a new chat, a sign-out alone does not', async () => {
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
    vi.stubGlobal(
      'desktopApi',
      new Proxy(
        {},
        {
          get: (_t, prop: string) =>
            /^on[A-Z]/.test(prop) ? () => () => {} : () => Promise.resolve(undefined),
        },
      ),
    )
    const onNewChat = vi.fn()
    const onPromptChange = vi.fn()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() =>
      root!.render(
        createElement(
          LocaleProvider,
          { initial: 'en', children: null },
          createElement(NoticedChatPanel, {
            isOpen: true,
            hasContent: true,
            chat: [],
            attachments: [],
            attachNotice: null,
            onPickAttachments: () => {},
            onAddAttachmentPaths: () => {},
            onAddPastedImage: () => {},
            onRemoveAttachment: () => {},
            prompt: 'words of the first account',
            preview: null,
            aiBusy: false,
            onPromptChange,
            onSend: () => {},
            onStop: () => {},
            onNewChat,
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
      ),
    )
    await flush()
    await signedInAs('first')
    await signedInAs(null)
    await signedInAs('first')
    expect(onNewChat).not.toHaveBeenCalled()
    expect(onPromptChange).not.toHaveBeenCalled()
    await signedInAs('second')
    expect(onNewChat).toHaveBeenCalledTimes(1)
    expect(onPromptChange).toHaveBeenCalledWith('')
  })

  it('a collapsed panel says that it holds a draft or a file, never the words', async () => {
    vi.stubGlobal(
      'desktopApi',
      new Proxy(
        {},
        {
          get: (_t, prop: string) =>
            /^on[A-Z]/.test(prop) ? () => () => {} : () => Promise.resolve(undefined),
        },
      ),
    )
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const render = (prompt: string, files: string[], hideRail = false) =>
      act(() =>
        root!.render(
          createElement(
            LocaleProvider,
            { initial: 'en', children: null },
            createElement(NoticedChatPanel, {
              isOpen: false,
              hideRail,
              hasContent: true,
              chat: [],
              attachments: files.map((name) => ({
                path: `/tmp/${name}`,
                name,
                ext: 'txt',
                sizeBytes: 4,
              })),
              attachNotice: null,
              onPickAttachments: () => {},
              onAddAttachmentPaths: () => {},
              onAddPastedImage: () => {},
              onRemoveAttachment: () => {},
              prompt,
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
        ),
      )
    const held = () => container!.querySelector('[data-ai-held]')

    render('', [])
    await flush()
    expect(held()).toBeNull()
    render('unsent words', [])
    expect(held()).not.toBeNull()
    expect(container.innerHTML).not.toContain('unsent')
    render('', ['notes.txt'])
    expect(held()).not.toBeNull()
    render('unsent words', [], true)
    expect(held()).not.toBeNull()
  })

  it('App.tsx handleSend reads no need hint: without UniWork AI the fixed planner answers (App.tsx cannot be mounted in jsdom)', () => {
    const app = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../src/renderer/App.tsx'),
      'utf8',
    )
    expect(app).not.toContain('needModelHint')
    expect(app).not.toContain('useAiModelNeedHint')
    const start = app.indexOf('  function handleSend(')
    expect(start).toBeGreaterThan(-1)
    const body = app.slice(start, app.indexOf('runToolsRef.current = []', start))
    expect(body).toMatch(/if \(!instruction \|\| aiBusy\) return false/)
    expect(app.slice(start)).toMatch(
      /if \(agentConfigured\) \{\s*runAgent\(instruction, sentAtts, save, prepared\)[\s\S]*?runDeterministicPlan\(instruction\)/,
    )
  })

  it('UniWork AI not offered: Send stays open, the composer sends, and the fixed planner answers in the panel', async () => {
    // not offered (the default here), the settings loaded, the disclosure acknowledged
    ackUniworkDisclosureInFile()
    const settings = { provider: 'uniwork', providers: {} }
    vi.stubGlobal(
      'desktopApi',
      new Proxy(
        {},
        {
          get: (_t, prop: string) =>
            prop === 'getAiSettings'
              ? () => Promise.resolve(settings)
              : /^on[A-Z]/.test(prop)
                ? () => () => {}
                : () => Promise.resolve(undefined),
        },
      ),
    )
    // App's handleSend, without its Univer runtime: no agent, so the regex planner answers
    const planCtx: PlanContext = {
      adapterRef: {
        current: new InMemoryWorkbookAdapter({
          revision: 0,
          sheets: [{ id: 'sheet-1', name: 'Sheet1', cells: {} }],
        }),
      },
      univerRef: { current: null },
      lazyWorkbookRef: { current: null },
      lazyPreviewRef: { current: null },
      setPreview: () => {},
      autoApplySafePlan: async () => ({ ok: true }),
    }
    let chat: AiChatMessage[] = []
    let prompt = 'set A1 to 5'
    const replies: Array<{ text: string; isError?: boolean }> = []
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const render = () =>
      act(() =>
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
              onPickAttachments: () => {},
              onAddAttachmentPaths: () => {},
              onAddPastedImage: () => {},
              onRemoveAttachment: () => {},
              prompt,
              preview: null,
              aiBusy: false,
              onPromptChange: (next) => {
                prompt = next
              },
              onSend: (text) => {
                const instruction = (text ?? prompt).trim()
                expect(agentConfigured(settings as never)).toBe(false)
                const outcome = runDeterministicPlan(planCtx, instruction)
                replies.push(outcome)
                chat = [
                  ...chat,
                  { role: 'user', text: instruction, tools: [] },
                  { role: 'assistant', text: outcome.text, tools: [], isError: outcome.isError },
                ]
                prompt = ''
                return true
              },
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
        ),
      )
    render()
    await flush()
    await flush()

    const send = container.querySelector<HTMLButtonElement>('.ai-send-btn')!
    expect(send.disabled).toBe(false)
    expect(container.querySelector('.ai-input-need')).toBeNull()
    act(() => send.click())
    render()
    await flush()

    // the planner made a preview for the instruction, and its reply is the answer on screen
    expect(replies).toHaveLength(1)
    expect(replies[0]!.isError).toBeFalsy()
    expect(container.querySelector('.ai-msg-answer')?.textContent).toContain(replies[0]!.text)
  })

  it('App.tsx handleSend takes the box files and text only for a send from the box (pinned from source)', () => {
    const app = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../src/renderer/App.tsx'),
      'utf8',
    )
    const start = app.indexOf('  function handleSend(')
    const body = app.slice(start, app.indexOf('runAgent(instruction, sentAtts', start))
    // a preset, a ribbon run and a selection ask name their instruction: the box is not theirs
    expect(body).toMatch(
      /overrideAttachments \?\?\s+\(overrideInstruction === undefined \? \(boxFiles \?\? attachmentsRef\.current\) : \[\]\)/,
    )
    expect(body).toContain('if (!overrideInstruction) setPrompt(clearSentText(instruction))')
  })

  it('App.tsx handleSend sends nothing (no bubble, no regex planner) while the settings are unread or a run is busy or starting (UNI-2264)', () => {
    const app = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../src/renderer/App.tsx'),
      'utf8',
    )
    const start = app.indexOf('  function handleSend(')
    // everything before the first side effect: the caller keeps the text (a preset waits in the composer)
    const body = app.slice(start, app.indexOf('runToolsRef.current = []', start))
    expect(body).toContain('if (!aiSettingsRef.current) return false')
    expect(body).toMatch(
      /if \(agentConfigured && \(!loop \|\| loop\.busy \|\| runStartingRef\.current\)\) return false/,
    )
  })

  // another account signing in calls handleNewChat (the panel's account hook, tested above); what it
  // lets go is in ai-conversation.test.ts
  it('App.tsx drops a history read for an older conversation (pinned from source)', () => {
    const app = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../src/renderer/App.tsx'),
      'utf8',
    )
    expect(app).toContain('chatGenerationRef.current !== conversation || msgs.length === 0) return')
  })

  it('ExcelShell tells the message queue what onSend answered: a refused message stays queued (pinned from source)', () => {
    const shell = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../src/renderer/ExcelShell.tsx'),
      'utf8',
    )
    expect(shell).toMatch(/if \(aiBusy\) return false\s+return onSend\(text, atts\) === true/)
  })

  it('another account takes the box about a selection and a handed preset (pinned from source: App cannot be mounted here)', () => {
    const app = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../src/renderer/App.tsx'),
      'utf8',
    )
    expect(app).toMatch(
      /useAccountCut\(\(\) => \{\s*setAiSelectionAskAnchor\(null\)\s*setAiPreset\(null\)\s*aiAskDraftRef\.current = ''\s*\}\)/,
    )
  })

  it('the panel sends the files the box held at Send, not one added while the skills are read', async () => {
    ackUniworkDisclosureInFile()
    let answer!: (text: string) => void
    const body = new Promise<string>((resolve) => (answer = resolve))
    vi.stubGlobal(
      'desktopApi',
      new Proxy(
        {},
        {
          get: (_t, prop: string) => {
            if (prop === 'getAiSettings')
              return () => Promise.resolve({ provider: 'uniwork', providers: {} })
            if (prop === 'skillsList')
              return async () => [{ name: 'tables', description: 'Rows', relevant: true }]
            if (prop === 'skillText') return () => body
            if (prop === 'capabilities') return undefined
            return /^on[A-Z]/.test(prop) ? () => () => {} : () => Promise.resolve(undefined)
          },
        },
      ),
    )
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const file = (name: string) => ({ path: '/f/' + name, name, ext: 'txt', sizeBytes: 1 })
    const onSend = vi.fn(() => true)
    const render = (attachments: ReturnType<typeof file>[]) =>
      act(() =>
        root!.render(
          createElement(
            LocaleProvider,
            { initial: 'en', children: null },
            createElement(NoticedChatPanel, {
              isOpen: true,
              hasContent: true,
              chat: [],
              attachments,
              attachNotice: null,
              onPickAttachments: () => {},
              onAddAttachmentPaths: () => {},
              onAddPastedImage: () => {},
              onRemoveAttachment: () => {},
              prompt: 'Draft',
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
            }),
          ),
        ),
      )
    const click = async (selector: string, which: (item: Element) => boolean = () => true) => {
      await act(async () => {
        ;[...container!.querySelectorAll<HTMLButtonElement>(selector)].find(which)!.click()
      })
      await flush()
    }
    render([file('old.txt')])
    await flush()
    await flush()
    await click('.ai-plus-btn')
    await click('.ai-plus-item', (item) => !!item.querySelector('.ai-plus-chevron'))
    await click('.ai-plus-skill')
    await click('.ai-send-btn')
    expect(onSend).not.toHaveBeenCalled()

    render([file('old.txt'), file('later.txt')])
    await act(async () => answer('Add a header row.'))
    await flush()

    expect(onSend).toHaveBeenCalledTimes(1)
    expect((onSend.mock.calls[0] as unknown[])[5]).toEqual([file('old.txt')])
  })

  it('a pasted picture is handed over at the paste, before its bytes are read', async () => {
    vi.stubGlobal(
      'desktopApi',
      new Proxy(
        {},
        {
          get: (_t, prop: string) => {
            if (prop === 'getPathForFile') return () => ''
            if (prop === 'capabilities') return undefined
            return /^on[A-Z]/.test(prop) ? () => () => {} : () => Promise.resolve(undefined)
          },
        },
      ),
    )
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const onAddPastedImage = vi.fn()
    act(() =>
      root!.render(
        createElement(
          LocaleProvider,
          { initial: 'en', children: null },
          createElement(NoticedChatPanel, {
            isOpen: true,
            hasContent: true,
            chat: [],
            attachments: [],
            attachNotice: null,
            onPickAttachments: () => {},
            onAddAttachmentPaths: () => {},
            onAddPastedImage,
            onRemoveAttachment: () => {},
            prompt: '',
            preview: null,
            aiBusy: false,
            onPromptChange: () => {},
            onSend: () => true,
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
      ),
    )
    await flush()
    const picture = new File(['x'], 'shot.png', { type: 'image/png' })
    // still being read when another account signs in
    picture.arrayBuffer = () => new Promise<ArrayBuffer>(() => {})
    await act(async () => {
      const paste = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(paste, 'clipboardData', {
        value: { files: [picture], getData: () => '' },
      })
      container!.querySelector('textarea.ai-input')!.dispatchEvent(paste)
    })

    expect(onAddPastedImage).toHaveBeenCalledTimes(1)
    expect(onAddPastedImage.mock.calls[0]![0]).toBeInstanceOf(Promise)
  })
})
