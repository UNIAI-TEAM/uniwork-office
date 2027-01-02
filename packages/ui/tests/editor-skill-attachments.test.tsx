// @vitest-environment jsdom
import { act, createElement, useState, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { readyUniworkAi, resetUniworkAi } from './helpers/uniwork-ack'
import { ack } from '../src/ai-uniwork-composer/ack-store'
import type { PreparedSkillMessage } from '../src/skill-attachments'

const harness = vi.hoisted(() => ({ runs: [] as string[] }))
vi.mock('@genoffice/agent-core', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  AgentLoop: class {
    busy = false
    async run(instruction: string) {
      harness.runs.push(instruction)
      this.busy = true
    }
    cancel() {
      this.busy = false
    }
    reset() {
      this.busy = false
    }
    restore() {}
  },
}))
const streaming = vi.hoisted(() => ({ wait: (): Promise<void> => Promise.resolve() }))
vi.mock('../../../apps/docs/src/renderer/phased-content', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  waitForFullContent: () => streaming.wait(),
}))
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

import { AiPanel as DocsPanel } from '../../../apps/docs/src/renderer/ai/AiPanel'
import { LocaleProvider as DocsLocale } from '../../../apps/docs/src/renderer/i18n/locale'
import { editorExtensions } from '../../../apps/docs/src/renderer/editor/extensions'
import { AiPanel as HtmlPanel, type HtmlAiDeps } from '../../../apps/html/src/renderer/ai/AiPanel'
import { LocaleProvider as HtmlLocale } from '../../../apps/html/src/renderer/i18n/locale'
import { buildParseMap } from '../../../apps/html/src/renderer/document/parse-map'
import { AiPanel as PdfPanel } from '../../../apps/pdf/src/renderer/ai/AiPanel'
import { LocaleProvider as PdfLocale } from '../../../apps/pdf/src/renderer/i18n/locale'
import { AiPanel as SlidesPanel } from '../../../apps/slides/src/renderer/ai/AiPanel'
import { LocaleProvider as SlidesLocale } from '../../../apps/slides/src/renderer/i18n/locale'
import {
  AiPanel as MarkdownPanel,
  type MarkdownAiDeps,
} from '../../../apps/markdown/src/renderer/ai/AiPanel'
import { LocaleProvider as MarkdownLocale } from '../../../apps/markdown/src/renderer/i18n/locale'
import { buildExtensions } from '../../../apps/markdown/src/renderer/editor/extensions'
import { NoticedChatPanel as SheetsPanel } from '../../../apps/sheets/tests/helpers/noticed-chat-panel'
import { LocaleProvider as SheetsLocale } from '../../../apps/sheets/src/renderer/i18n/locale'

const settings = { provider: 'uniwork' as const, providers: {} }
const noop = () => {}
const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
let root: Root | null = null
let container: HTMLDivElement
let editor: Editor | undefined

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Element.prototype.scrollTo = () => {}
  harness.runs = []
  Object.assign(window, { projectApi: undefined, uniworkCloudStatus: undefined })
})
afterEach(() => {
  act(() => root?.unmount())
  root = null
  container?.remove()
  editor?.destroy()
  editor = undefined
  resetUniworkAi()
  vi.unstubAllGlobals()
  streaming.wait = () => Promise.resolve()
})

/** what the sheets panel handed its window with the last send */
let handed: PreparedSkillMessage | undefined

async function mount(app: string, read: (name: string) => Promise<string>) {
  const file =
    '/docs/ordinary.' +
    { docs: 'docx', html: 'html', markdown: 'md', pdf: 'pdf', slides: 'pptx', sheets: 'xlsx' }[app]
  readyUniworkAi()
  const stubs: Record<string, unknown> = {
    capabilities: { platform: 'desktop' },
    // the shell's answer: a file on this computer
    uniworkState: async () => ({ bound: false, readOnly: false }),
    getAiSettings: async () => settings,
    aiGskStatus: async () => ({ loggedIn: true }),
    skillsList: async () => [
      { name: 'outline', description: 'Write clear headings', relevant: true },
    ],
    skillText: read,
    beginHistoryBatch: async () => false,
    endHistoryBatch: async () => null,
  }
  const bridge = new Proxy(stubs, {
    get(target, key: string) {
      if (!(key in target)) target[key] = key.startsWith('on') ? () => noop : async () => undefined
      return target[key]
    },
  })
  Object.assign(window, {
    desktop: bridge,
    htmlApi: bridge,
    pdfApi: bridge,
    slidesApi: bridge,
    desktopApi: bridge,
    markdownApi: bridge,
  })
  let panel: (path: string) => ReactElement
  if (app === 'docs') {
    editor = new Editor({
      extensions: editorExtensions,
      content: {
        type: 'doc',
        content: [
          {
            type: 'docParagraph',
            attrs: { docxIndex: 0 },
            content: [{ type: 'text', text: 'Ordinary report' }],
          },
        ],
      },
    })
    panel = (path) =>
      createElement(DocsLocale, {
        initial: 'en',
        children: createElement(DocsPanel, {
          editor,
          blocks: [],
          settings,
          filePath: path,
          open: true,
        } as never),
      })
  } else if (app === 'html') {
    const text = '<!doctype html><html><body><h1>Ordinary report</h1></body></html>'
    const deps = {
      access: {
        getText: () => text,
        getVersion: () => 1,
        getMap: () => buildParseMap(text, 1, null),
        getLastManualVersion: () => 0,
        getFilePath: () => file,
        getSelectedSid: () => null,
        applyOps: () => ({ ok: true, ranges: [] }),
        replaceAll: noop,
      },
      getSnapshot: () => ({}),
      restoreSnapshot: noop,
      onRunDone: noop,
      clearHighlights: noop,
      navigateTo: noop,
      onBriefConfirmed: noop,
      previewDraft: noop,
    } as unknown as HtmlAiDeps
    panel = (path) =>
      createElement(HtmlLocale, {
        initial: 'en',
        children: createElement(HtmlPanel, {
          deps,
          filePath: path,
          onCollapse: noop,
          editQueue: [],
          onQueueEditInstruction: noop,
          onQueueRemove: noop,
          onQueueClear: noop,
          onQueueFocus: noop,
          onQueueConsume: noop,
        }),
      })
  } else if (app === 'markdown') {
    editor = new Editor({
      extensions: buildExtensions({
        slashController: { onOpen() {}, onUpdate() {}, onKeyDown: () => false, onClose() {} },
        slashItems: () => [],
      }),
      content: '<p>Ordinary report</p>',
    })
    const deps = {
      getEditor: () => editor,
      getFrontmatter: () => '',
      setFrontmatter: noop,
      getSnapshot: () => ({}),
      restoreSnapshot: noop,
      onRunDone: () => null,
    } as unknown as MarkdownAiDeps
    panel = (path) =>
      createElement(MarkdownLocale, {
        initial: 'en',
        children: createElement(MarkdownPanel, {
          deps,
          filePath: path,
          open: true,
          onCollapse: noop,
          onExpand: noop,
        }),
      })
  } else if (app === 'pdf') {
    const api = new Proxy(
      { fileName: () => 'ordinary.pdf', readOnly: () => false, selection: () => null },
      { get: (target, key) => (key in target ? Reflect.get(target, key) : () => null) },
    )
    panel = (path) =>
      createElement(PdfLocale, {
        initial: 'en',
        children: createElement(PdfPanel, { api: api as never, filePath: path, onCollapse: noop }),
      })
  } else if (app === 'slides') {
    panel = (path) =>
      createElement(SlidesLocale, {
        initial: 'en',
        children: createElement(SlidesPanel, {
          slides: [],
          current: 0,
          selectedIds: [],
          applySlide: noop,
          applyDeck: noop,
          fitWidthPx: 960,
          settings,
          currentFilePath: path,
          open: true,
          onCollapse: noop,
        } as never),
      })
  } else {
    function SheetHarness({ path }: { path: string }) {
      const [prompt, setPrompt] = useState('')
      const [busy, setBusy] = useState(false)
      return createElement(SheetsPanel, {
        askUniBindingKey: path,
        isOpen: true,
        hasContent: true,
        chat: [],
        attachments: [],
        attachNotice: null,
        onPickAttachments: noop,
        onAddAttachmentPaths: noop,
        onAddPastedImage: noop,
        onRemoveAttachment: noop,
        prompt,
        onPromptChange: setPrompt,
        preview: null,
        aiBusy: busy,
        onSend: (
          _instruction?: string,
          _attachments?: unknown,
          _retry?: number,
          _display?: string,
          prepared?: PreparedSkillMessage,
        ) => {
          handed = prepared
          harness.runs.push(prepared?.instruction ?? prompt)
          setPrompt('')
          setBusy(true)
          return true
        },
        onStop: () => setBusy(false),
        onNewChat: noop,
        onUndo: noop,
        scopeRange: null,
        scopeColumns: null,
        scopeLocked: false,
        onScopeDismiss: noop,
        onCitation: noop,
        onExpand: noop,
        onCollapse: noop,
      })
    }
    panel = (path) =>
      createElement(SheetsLocale, {
        initial: 'en',
        children: createElement(SheetHarness, { path }),
      })
  }
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => root!.render(panel(file)))
  await flush()
  await flush()
  return {
    bridge,
    /** the same document under a new name */
    rename: async () => {
      await act(async () => root!.render(panel(file.replace('ordinary', 'renamed'))))
      await flush()
    },
  }
}

async function selectAndSend() {
  const plus = container.querySelector<HTMLButtonElement>('.ai-plus-btn')!
  expect(plus).toBeTruthy()
  act(() => plus.click())
  await flush()
  const skills = [...container.querySelectorAll<HTMLButtonElement>('.ai-plus-item')].find(
    (el) => el.textContent === 'Skills',
  )
  if (skills) {
    act(() => skills.click())
    await flush()
  }
  act(() => container.querySelector<HTMLButtonElement>('.ai-plus-skill')!.click())
  const input = container.querySelector<HTMLTextAreaElement>(
    'textarea.ai-input, textarea[data-slides-ai-input]',
  )!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      input,
      'Draft the report',
    )
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  await flush()
  await flush()
}

it('PDF Stop after skill preparation also cancels a pending settings read', async () => {
  const { bridge } = await mount('pdf', async () => 'Use clear headings.')
  let resolve!: (value: typeof settings) => void
  bridge.getAiSettings = () =>
    new Promise((done) => {
      resolve = done
    })
  await selectAndSend()
  expect(harness.runs).toEqual([])
  act(() => container.querySelector<HTMLButtonElement>('.ai-stop-btn')!.click())
  await act(async () => resolve(settings))
  await flush()
  expect(harness.runs).toEqual([])
  expect(container.querySelector<HTMLTextAreaElement>('textarea.ai-input')!.value).toBe(
    'Draft the report',
  )
  expect(container.querySelectorAll('.ai-composer .ai-skill-chip')).toHaveLength(1)
})

it('Slides retains the draft and skills when the pre-run history request is refused', async () => {
  const { bridge } = await mount('slides', async () => 'Use clear headings.')
  bridge.beginHistoryBatch = async () => {
    throw new Error('ipc_sender_refused')
  }
  await selectAndSend()
  expect(harness.runs).toEqual([])
  expect(
    container.querySelector<HTMLTextAreaElement>('textarea[data-slides-ai-input]')!.value,
  ).toBe('Draft the report')
  expect(container.querySelectorAll('.ai-composer .ai-skill-chip')).toHaveLength(1)
  expect(container.querySelector('.ai-msg-assistant')?.textContent).toContain('ipc_sender_refused')
  expect(container.querySelectorAll('.ai-msg-assistant.ai-msg-streaming')).toHaveLength(0)
})

/** a signed-in account whose selected organization the test moves; confirmed in both */
function organizations() {
  const listeners = new Set<(next: unknown) => void>()
  let status = { state: 'ready', signedIn: true, accountId: 'acct-1', orgId: 'org-1' }
  Object.assign(window, {
    uniworkCloudStatus: {
      get: async () => status,
      onChange: (listener: (next: unknown) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
  })
  act(() => {
    ack({ account: 'acct-1', org: 'org-1' })
    ack({ account: 'acct-1', org: 'org-2' })
  })
  return (orgId: string) =>
    act(() => {
      status = { ...status, orgId }
      listeners.forEach((listener) => listener(status))
    })
}

it.each(['docs', 'html', 'markdown', 'pdf', 'slides'])(
  '%s: a file renamed while the run is prepared gives the question and its skills back',
  async (app) => {
    const { bridge, rename } = await mount(app, async () => 'Use clear headings.')
    let go!: () => void
    const held = new Promise<void>((resolve) => (go = resolve))
    // what each editor reads between Send and its run
    if (app === 'docs') streaming.wait = () => held
    else if (app === 'slides') bridge.beginHistoryBatch = () => held.then(() => false)
    else bridge.getAiSettings = () => held.then(() => settings)
    await selectAndSend()
    expect(harness.runs).toEqual([])
    await rename()
    await act(async () => go())
    await flush()
    await flush()
    expect(harness.runs).toEqual([])
    expect(
      container.querySelector<HTMLTextAreaElement>(
        'textarea.ai-input, textarea[data-slides-ai-input]',
      )!.value,
    ).toBe('Draft the report')
    expect(container.querySelectorAll('.ai-composer .ai-skill-chip')).toHaveLength(1)
    expect(container.querySelector('.ai-stop-btn')).toBeNull()
    expect(container.querySelector('.ai-msg-user')).toBeNull()
  },
)

it('sheets: a file renamed after the send leaves the message able to give its skills back', async () => {
  handed = undefined
  const { rename } = await mount('sheets', async () => 'Use clear headings.')
  await selectAndSend()
  expect(container.querySelectorAll('.ai-composer .ai-skill-chip')).toHaveLength(0)
  await rename()
  expect(handed!.isCurrent()).toBe(true)
  expect(handed!.permit!()).toBe('changed')
  act(() => handed!.restore())
  expect(container.querySelectorAll('.ai-composer .ai-skill-chip')).toHaveLength(1)
})

it('a file renamed while the skill bodies are read keeps the question and its skills', async () => {
  let resolve!: (body: string) => void
  const { rename } = await mount(
    'markdown',
    () =>
      new Promise((done) => {
        resolve = done
      }),
  )
  await selectAndSend()
  await rename()
  await act(async () => resolve('Use clear headings.'))
  await flush()
  expect(harness.runs).toEqual([])
  expect(container.querySelector<HTMLTextAreaElement>('textarea.ai-input')!.value).toBe(
    'Draft the report',
  )
  expect(container.querySelectorAll('.ai-composer .ai-skill-chip')).toHaveLength(1)
})

describe.each(['docs', 'html', 'markdown', 'pdf', 'slides', 'sheets'])(
  '%s composer installed skills',
  (app) => {
    it('an organization changed while the body loads: nothing is sent, the question stays', async () => {
      const select = organizations()
      let resolve!: (body: string) => void
      await mount(
        app,
        () =>
          new Promise((done) => {
            resolve = done
          }),
      )
      await selectAndSend()
      select('org-2')
      await act(async () => resolve('Use clear headings.'))
      await flush()
      await flush()
      expect(harness.runs).toEqual([])
      expect(
        container.querySelector<HTMLTextAreaElement>(
          'textarea.ai-input, textarea[data-slides-ai-input]',
        )!.value,
      ).toBe('Draft the report')
      expect(container.querySelectorAll('.ai-composer .ai-skill-chip')).toHaveLength(1)
      expect(container.querySelector('.ai-msg-user')).toBeNull()
    })

    it('sends the selected body once, keeps the visible question plain and consumes the chips', async () => {
      await mount(app, async () => 'Use clear headings.')
      await selectAndSend()
      expect(harness.runs).toHaveLength(1)
      expect(harness.runs[0]).toContain('<skill name="outline">\nUse clear headings.\n</skill>')
      expect(harness.runs[0]).toContain('User request:\nDraft the report')
      expect(container.querySelectorAll('.ai-composer .ai-skill-chip')).toHaveLength(0)
      expect(container.querySelector('.ai-msg-user')?.textContent ?? '').not.toContain(
        'Use clear headings.',
      )
    })
    it('Stop while the selected body loads prevents the turn and leaves the question ready', async () => {
      let resolve!: (body: string) => void
      await mount(
        app,
        () =>
          new Promise((done) => {
            resolve = done
          }),
      )
      await selectAndSend()
      const stop = container.querySelector<HTMLButtonElement>('.ai-stop-btn')!
      expect(stop).toBeTruthy()
      act(() => stop.click())
      await act(async () => resolve('Use clear headings.'))
      await flush()
      expect(harness.runs).toEqual([])
      expect(
        container.querySelector<HTMLTextAreaElement>(
          'textarea.ai-input, textarea[data-slides-ai-input]',
        )!.value,
      ).toBe('Draft the report')
      expect(container.querySelectorAll('.ai-composer .ai-skill-chip')).toHaveLength(1)
    })
  },
)
