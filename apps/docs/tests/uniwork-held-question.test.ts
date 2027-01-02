// @vitest-environment jsdom
// A question handed to the Docs window, through App (which owns the preset) and its real Mind panel,
// while the notice does not know yet.
import { Buffer } from 'node:buffer'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { applyAiPanelPrefs, DEFAULT_AI_PANEL_PREFS } from '@genoffice/ui'
import { App } from '../src/renderer/App'
import { LocaleProvider, setModuleLang } from '../src/renderer/i18n/locale'
import { agentRuns } from '../../../packages/ui/tests/helpers/fake-agent-loop'
import {
  clockStep,
  held,
  heldQuestionScenarios,
  heldSettle,
  heldWorld,
  startQuestionScenarios,
  typeInto,
  untilShown,
} from '../../../packages/ui/tests/helpers/held-question-journey'

vi.mock('@genoffice/agent-core', async (orig) =>
  (await import('../../../packages/ui/tests/helpers/fake-agent-loop')).fakeAgentCore(await orig()),
)

// one test opens the whole editor several times: 20 seconds were too few on a busy machine
vi.setConfig({ testTimeout: 90_000 })

// the run waits for a document still streaming in: held here as the world says
const opening = vi.hoisted(() => ({ wait: (): Promise<void> => Promise.resolve() }))
vi.mock('../src/renderer/phased-content', async (orig) => ({
  ...(await orig<typeof import('../src/renderer/phased-content')>()),
  waitForFullContent: () => opening.wait(),
}))

// an outline queued for a new document is written before its question may run
const outline = vi.hoisted(() => ({
  wait: (): Promise<void> => Promise.resolve(),
  written: 0,
}))
vi.mock('../src/renderer/file-actions', async (orig) => ({
  ...(await orig<typeof import('../src/renderer/file-actions')>()),
  applyAiDocContent: () => {
    outline.written++
    return outline.wait()
  },
}))

beforeAll(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  setModuleLang('en')
  Element.prototype.scrollTo ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
  const observer = class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return []
    }
  }
  window.ResizeObserver ??= observer as unknown as typeof ResizeObserver
  window.IntersectionObserver ??= observer as unknown as typeof IntersectionObserver
  window.CSS ??= { escape: (v: string) => v } as typeof CSS
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: {
      status: 'loaded',
      ready: Promise.resolve(),
      addEventListener() {},
      removeEventListener() {},
    },
  })
})
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
  agentRuns.length = 0
  outline.written = 0
  localStorage.clear()
})

async function opened(name: string, text: string) {
  const file = await buildDocx({ bodyXml: `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>` })
  return {
    path: `/in/${name}`,
    name,
    dataUrl: 'data:application/octet-stream;base64,' + Buffer.from(file).toString('base64'),
    hash: name,
  }
}

/** lets time pass until it happened: how many steps a document takes depends on the machine */
async function until(happened: () => boolean) {
  for (let i = 0; i < 2000 && !happened(); i++) await clockStep(50)
  expect(happened()).toBe(true)
}

describe('a question handed over to Docs before the notice knows', () => {
  heldQuestionScenarios(
    async (world) => {
      opening.wait = () => world.preRun(undefined)
      let fire: (preset: { text: string; autoRun: boolean }) => void
      let open: (result: unknown) => void
      const first = await opened('A.docx', 'Price list')
      const other = await opened('B.docx', 'Staff list')
      const api: Record<string, unknown> = {
        consumePendingOpenDocx: async () => first,
        consumeNewBlankDoc: async () => false,
        getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
        getRecentFiles: async () => [],
        docPasswordIntentRevision: async () => 0,
        spellLanguages: async () => ['en'],
        listDocsTabs: async () => [],
        provideDocBytes: () => () => {},
        uniworkState: world.uniworkState,
        ...world.files,
        onAiPreset: (handler: typeof fire) => {
          fire = handler
          return () => {}
        },
        onOpenDocx: (handler: typeof open) => {
          open = handler
          return () => {}
        },
      }
      window.desktop = new Proxy(api, {
        get: (known, name: string) =>
          name === 'capabilities'
            ? undefined
            : (known[name] ?? (name.startsWith('on') ? () => () => {} : async () => null)),
      }) as unknown as typeof window.desktop
      const container = document.body.appendChild(document.createElement('div'))
      const root = createRoot(container)
      await act(async () =>
        root.render(createElement(LocaleProvider, { initial: 'en', children: createElement(App) })),
      )
      const shows = async (words: string) => {
        for (let i = 0; i < 100; i++) {
          if (container.querySelector('.ProseMirror')?.textContent?.includes(words)) break
          await heldSettle(5)
        }
        await heldSettle()
      }
      await shows('Price')
      const input = () => container.querySelector<HTMLTextAreaElement>('textarea.ai-input')!
      return {
        fire: async (text) => {
          await act(async () => fire({ text, autoRun: true }))
          await heldSettle()
        },
        fireTogether: async (first, second) => {
          await act(async () => {
            fire({ text: first, autoRun: true })
            fire({ text: second, autoRun: true })
          })
          await heldSettle()
        },
        openOther: async () => {
          await act(async () => open(other))
          await shows('Staff')
        },
        runs: () => agentRuns,
        box: () => input().value,
        type: (text) => typeInto(input(), text),
        unmount: () => {
          act(() => root.unmount())
          container.remove()
        },
      }
    },
    { attaches: true, regenerates: true, stopGivesBack: false },
  )
})

/** a file with a password, as the web frame recognises it */
const ENCRYPTED = [
  ...[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
  ...Array<number>(512).fill(0),
  ...Buffer.from('EncryptedPackage', 'utf16le'),
]

/** the window as the shell opens it: a document to load and a question queued for it */
async function starting(
  world: Parameters<Parameters<typeof startQuestionScenarios>[0]>[0],
  { pending = true, content = null as unknown, capabilities = undefined as unknown } = {},
) {
  const first = await opened('A.docx', 'Price list')
  const other = await opened('B.docx', 'Staff list')
  const document_ = held<unknown>()
  const question = held<unknown>()
  let open: (result: unknown) => void
  let fire: (preset: { text: string; autoRun: boolean }) => void
  const api: Record<string, unknown> = {
    consumePendingOpenDocx: () => document_.promise,
    consumeNewBlankDoc: async () => false,
    consumeAiDocContent: async () => content,
    consumeAiPreset: () => question.promise,
    getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
    getRecentFiles: async () => [],
    docPasswordIntentRevision: async () => 0,
    spellLanguages: async () => ['en'],
    listDocsTabs: async () => [],
    provideDocBytes: () => () => {},
    uniworkState: world.uniworkState,
    onAiPreset: (handler: typeof fire) => {
      fire = handler
      return () => {}
    },
    onOpenDocx: (handler: typeof open) => {
      open = handler
      return () => {}
    },
  }
  window.desktop = new Proxy(api, {
    get: (known, name: string) =>
      name === 'capabilities'
        ? capabilities
        : (known[name] ?? (name.startsWith('on') ? () => () => {} : async () => null)),
  }) as unknown as typeof window.desktop
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  await act(async () =>
    root.render(createElement(LocaleProvider, { initial: 'en', children: createElement(App) })),
  )
  const shows = (words: string) => () =>
    !!container.querySelector('.ProseMirror')?.textContent?.includes(words) &&
    !!container.querySelector('textarea.ai-input')
  return {
    answerStart: async (text: string) => {
      await act(async () => question.give({ text, autoRun: true }))
    },
    load: async () => {
      await act(async () => document_.give(pending ? first : null))
      if (pending) await untilShown(shows('Price'))
    },
    openOther: async () => {
      await act(async () => open(other))
      await untilShown(shows('Staff'))
    },
    /** the document of the start asks for its password */
    locked: async (template = false) => {
      await act(async () =>
        document_.give({ needsPassword: true, path: first.path, name: first.name, template }),
      )
      await clockStep(200)
    },
    /** the document of the start cannot be shown: a blank one takes its place */
    broken: async (bytes: number[]) => {
      const dataUrl =
        'data:application/octet-stream;base64,' + Buffer.from(bytes).toString('base64')
      await act(async () => document_.give({ ...first, dataUrl }))
      await untilShown(() => container.querySelector('textarea.ai-input') !== null)
    },
    /** the shell cannot say what the window was opened for */
    lost: async () => {
      await act(async () => document_.fail(new Error('no answer')))
      await untilShown(() => container.querySelector('textarea.ai-input') !== null)
    },
    /** B is opened while the document of the start is still parsed or laid out */
    overtake: async () => {
      document_.give(pending ? first : null)
      for (let i = 0; i < 5; i++) await Promise.resolve()
      await act(async () => open(other))
      await untilShown(shows('Staff'))
    },
    push: async (text: string) => {
      await act(async () => fire({ text, autoRun: true }))
    },
    panelOpen: () => container.querySelector('.ai-dock:not(.collapsed)') !== null,
    runs: () => agentRuns,
    box: () => container.querySelector<HTMLTextAreaElement>('textarea.ai-input')?.value ?? '',
    unmount: () => {
      act(() => root.unmount())
      container.remove()
    },
  }
}

describe('the question Docs starts with', () => {
  startQuestionScenarios((world) => starting(world))

  async function start(
    options: Parameters<typeof starting>[1],
    scenario: (editor: Awaited<ReturnType<typeof starting>>) => Promise<void>,
  ) {
    const world = heldWorld()
    world.confirm()
    await world.answer()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const editor = await starting(world, options)
    try {
      await scenario(editor)
    } finally {
      editor.unmount()
      vi.useRealTimers()
      world.dispose()
    }
  }

  it('is dropped alone when another document takes the place of the one still parsed', () =>
    start({}, async (editor) => {
      await editor.answerStart('start job')
      await editor.overtake()
      await editor.push('ribbon job')
      await clockStep(1000)
      expect(editor.runs()).toEqual(['ribbon job'])
      expect(editor.box()).toBe('')
    }))

  it('is not for a document opened while the password of the first one is asked', () =>
    start({}, async (editor) => {
      await editor.answerStart('start job')
      await editor.locked()
      await editor.openOther()
      await clockStep(1000)
      expect(editor.runs()).toEqual([])
      expect(editor.box()).toBe('')
    }))

  const nothing = async (editor: Awaited<ReturnType<typeof starting>>) => {
    await untilShown(() => document.querySelector('textarea.ai-input') !== null)
    await clockStep(1000)
    expect(editor.runs()).toEqual([])
    expect(editor.box()).toBe('')
  }

  it.each([false, true])(
    'goes when its password is not given (a template: %s), and not before',
    (template) =>
      start({}, async (editor) => {
        await editor.answerStart('start job')
        await editor.locked(template)
        const cancel = [...document.querySelectorAll('button')].find(
          (button) => button.textContent === 'Cancel',
        )
        expect(cancel).toBeDefined()
        await act(async () => cancel!.click())
        await nothing(editor)
      }),
  )

  it('goes with a file that cannot be read', () =>
    start({}, async (editor) => {
      await editor.answerStart('start job')
      await editor.broken([1, 2, 3])
      await nothing(editor)
    }))

  it('goes with an encrypted file the web frame does not open', () =>
    start({ capabilities: { platform: 'web', docPassword: false } }, async (editor) => {
      await editor.answerStart('start job')
      await editor.broken(ENCRYPTED)
      await nothing(editor)
    }))

  it('goes alone when the start fails, also when it answers late', () =>
    start({}, async (editor) => {
      await editor.push('ribbon job')
      await editor.lost()
      await editor.answerStart('start job')
      await clockStep(1000)
      expect(editor.runs()).toEqual(['ribbon job'])
      expect(editor.box()).toBe('')
    }))

  it('is dropped with its outline when another document takes the place of the blank one', () =>
    start({ pending: false, content: { title: 'Plan', html: '<p>Goals</p>' } }, async (editor) => {
      await editor.answerStart('start job')
      await editor.overtake()
      for (let i = 0; i < 40; i++) await clockStep(50)
      expect(editor.runs()).toEqual([])
      expect(editor.box()).toBe('')
      expect(outline.written).toBe(0)
    }))

  it('keeps Mind open on a new document although it does not open by itself', async () => {
    applyAiPanelPrefs({ ...DEFAULT_AI_PANEL_PREFS, openInNewDocs: false })
    try {
      await start({ pending: false }, async (editor) => {
        await editor.answerStart('start job')
        await editor.load()
        await untilShown(() => document.querySelector('.ai-dock') !== null)
        await until(() => editor.runs().length > 0)
        await clockStep(1000)
        expect(editor.panelOpen()).toBe(true)
        expect(editor.runs()).toEqual(['start job'])
      })
    } finally {
      applyAiPanelPrefs(DEFAULT_AI_PANEL_PREFS)
    }
  })

  it('waits for the outline of a new document to be written', async () => {
    const world = heldWorld()
    world.confirm()
    await world.answer()
    const written = held<void>()
    outline.wait = () => written.promise
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const editor = await starting(world, {
      pending: false,
      content: { title: 'Plan', html: '<p>Goals</p>' },
    })
    try {
      await editor.answerStart('start job')
      await editor.load()
      await until(() => outline.written === 1)
      await clockStep(1000)
      expect(editor.runs()).toEqual([])
      await act(async () => written.give())
      await until(() => editor.runs().length > 0)
      await clockStep(1000)
      expect(editor.runs()).toEqual(['start job'])
    } finally {
      editor.unmount()
      vi.useRealTimers()
      world.dispose()
      outline.wait = () => Promise.resolve()
    }
  })
})
