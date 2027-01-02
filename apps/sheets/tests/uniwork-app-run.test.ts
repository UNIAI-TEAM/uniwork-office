// @vitest-environment jsdom
// What only the real Sheets App does between a question and its run: the read of the AI settings,
// a run that is dropped before its loop starts, and New chat.
import { act } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { mountApp } from './helpers/mounted-app'
import {
  agentRuns,
  failAgentRun,
  finishAgentRun,
} from '../../../packages/ui/tests/helpers/fake-agent-loop'
import {
  clockStep,
  held,
  heldSettle,
  heldWorld,
  queuedMessageScenarios,
  typeInto,
} from '../../../packages/ui/tests/helpers/held-question-journey'

/** the selection scope App froze for a run, as it last rendered: undefined = no run owns one */
const runScope = vi.hoisted(() => ({ last: undefined as unknown }))

// the grid's packages ask the browser for these as they load
vi.hoisted(() => {
  Object.assign(globalThis, { Path2D: class {} })
})
vi.mock('../src/renderer/create-univer', async () => {
  const { anything } = await import('./helpers/anything')
  return { createUniver: () => ({ univer: anything(), univerAPI: anything() }) }
})
vi.mock('../src/renderer/ai/selection-scope', async (original) => {
  const real = await original<typeof import('../src/renderer/ai/selection-scope')>()
  return {
    ...real,
    resolveScopeChip: (...args: Parameters<typeof real.resolveScopeChip>) => {
      runScope.last = args[0]
      return real.resolveScopeChip(...args)
    },
  }
})
vi.mock('@genoffice/agent-core', async (original) => {
  const { fakeAgentCore } = await import('../../../packages/ui/tests/helpers/fake-agent-loop')
  return fakeAgentCore((await original()) as object)
})

beforeAll(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Element.prototype.scrollTo ??= () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }))
})
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
  agentRuns.length = 0
})

// the whole App settles after every step
vi.setConfig({ testTimeout: 30_000 })

const SETTINGS = { provider: 'uniwork', providers: {} }

async function sheets(world: ReturnType<typeof heldWorld>, api: Record<string, unknown> = {}) {
  let push: (preset: { text: string; autoRun?: boolean }) => void = () => {}
  const app = await mountApp({
    getAiSettings: async () => SETTINGS,
    uniworkState: () => world.uniworkState(),
    onAiPreset: (handler: typeof push) => {
      push = handler
      return () => {}
    },
    ...api,
  })
  let gone = false
  const unmount = () => {
    if (!gone) app.unmount()
    gone = true
  }
  // also after a failed expect: a window left behind would answer the next test
  onTestFinished(unmount)
  await heldSettle()
  return {
    ...app,
    unmount,
    click: async (selector: string) => {
      // a menu renders outside the window's own box
      const button = document.querySelector<HTMLButtonElement>(selector)
      expect(button, selector).not.toBeNull()
      await act(async () => button!.click())
      await heldSettle()
    },
    hand: async (text: string, autoRun = true) => {
      await act(async () => push({ text, autoRun }))
      await heldSettle()
    },
    box: () =>
      app.container.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="Instruction for Mind"]',
      )?.value ?? '',
  }
}

async function on(scenario: (world: ReturnType<typeof heldWorld>) => Promise<void>) {
  const world = heldWorld()
  world.confirm()
  await world.answer()
  try {
    await scenario(world)
  } finally {
    world.dispose()
  }
}

describe('a question of Sheets while the AI settings are read', () => {
  it('waits for them, then runs', () =>
    on(async (world) => {
      const settings = held<typeof SETTINGS>()
      const app = await sheets(world, {
        getAiSettings: () => settings.promise,
        consumeAiPreset: async () => ({ text: 'start job' }),
      })
      expect(agentRuns).toEqual([])
      expect(app.box()).toBe('')
      await act(async () => settings.give(SETTINGS))
      await heldSettle()
      expect(agentRuns).toEqual(['start job'])
      expect(app.box()).toBe('')
    }))

  it('goes to the box when they cannot be read', () =>
    on(async (world) => {
      const app = await sheets(world, {
        getAiSettings: () => Promise.reject(new Error('no settings')),
        consumeAiPreset: async () => ({ text: 'start job' }),
      })
      expect(agentRuns).toEqual([])
      expect(app.box()).toBe('start job')
    }))

  it('does not hold one that was only to be put into the box', () =>
    on(async (world) => {
      const app = await sheets(world, { getAiSettings: () => new Promise(() => {}) })
      await app.hand('fill the box', false)
      expect(app.box()).toBe('fill the box')
      expect(agentRuns).toEqual([])
    }))
})

describe('a message queued in Sheets', () => {
  queuedMessageScenarios(
    async (world) => {
      const app = await sheets(world, world.files)
      return { fire: app.hand, runs: () => agentRuns, box: app.box, unmount: app.unmount }
    },
    { attaches: true, panelCloses: false },
  )
})

describe('two questions of Sheets while the AI settings are read', () => {
  it('a question for the box behind one that runs does not release it', () =>
    on(async (world) => {
      const settings = held<typeof SETTINGS>()
      const app = await sheets(world, { getAiSettings: () => settings.promise })
      await app.hand('run me')
      await app.hand('fill the box', false)
      expect(agentRuns).toEqual([])
      expect(app.box()).toBe('')
      await act(async () => settings.give(SETTINGS))
      await heldSettle()
      expect(agentRuns).toEqual(['run me'])
      expect(app.box()).toBe('fill the box')
    }))

  it('one that runs does not hold a question for the box before it', () =>
    on(async (world) => {
      const app = await sheets(world, { getAiSettings: () => new Promise(() => {}) })
      await app.hand('fill the box', false)
      await app.hand('run me')
      expect(app.box()).toBe('fill the box')
      expect(agentRuns).toEqual([])
    }))
})

describe('a run of Sheets that is dropped before its loop starts', () => {
  it('leaves no frozen selection behind', () =>
    on(async (world) => {
      const image = held<{ ok: boolean; base64: string; mime: string }>()
      const app = await sheets(world, {
        pickAttachments: async () => ({
          accepted: [{ name: 'a.png', path: 'C:\\a.png', ext: 'png', size: 1 }],
          rejected: [],
        }),
        readAttachmentImage: () => image.promise,
      })
      await app.hand('what is this', false)
      await app.click('.ai-plus-btn')
      await app.click('[role="menuitem"]')
      await app.click('.ai-send-btn')
      expect(runScope.last).toBeNull()
      await world.organization('org-2')
      await act(async () => image.give({ ok: true, base64: 'AA==', mime: 'image/png' }))
      await heldSettle()
      expect(agentRuns).toEqual([])
      expect(app.box()).toBe('what is this')
      expect(runScope.last).toBeUndefined()
    }))
})

describe('a question of Sheets that waits while the workbook is saved', () => {
  /** a workbook that a plain Save writes although nothing was edited */
  const workbook = (sessionId: string) => ({
    sessionId,
    path: 'C:\\a.xlsx',
    name: 'a.xlsx',
    sha256: sessionId,
    fileBytes: 1,
    sheets: [],
    visuals: [],
    definedNames: [],
    restoredFromRecovery: true,
  })

  it('stays: the same path is the same workbook, whatever its session', () =>
    on(async (world) => {
      let menu!: (action: string) => void
      const saveWorkbookEdits = vi.fn(async () => ({ canceled: false, file: workbook('s2') }))
      const app = await sheets(world, {
        onMenuAction: (handler: typeof menu) => {
          menu = handler
          return () => {}
        },
        selectWorkbook: async () => workbook('s1'),
        saveWorkbookEdits,
        readWorkbookRedactions: async () => ({ status: 'ok', states: [] }),
      })
      await act(async () => menu('open'))
      await heldSettle()
      await world.identityUnread()
      await app.hand('question one')
      await act(async () => menu('save'))
      await heldSettle()
      expect(saveWorkbookEdits).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's1' }))
      await world.identityRead()
      expect(agentRuns).toEqual(['question one'])
      expect(app.box()).toBe('')
    }))
})

describe('a turn of Sheets while a save points its conversation to the saved file', () => {
  const workbook = (sessionId: string) => ({
    sessionId,
    path: 'C:\\a.xlsx',
    name: 'a.xlsx',
    sha256: sessionId,
    fileBytes: 1,
    sheets: [],
    visuals: [],
    definedNames: [],
    restoredFromRecovery: true,
  })

  it.each([
    ['is saved there, in order', true],
    ['stays where it was when the file has no answer', false],
  ])('%s', (_case, answers) =>
    on(async (world) => {
      const image = held<{ ok: boolean; base64: string; mime: string }>()
      const resolved = held<{ projectId: string; chatId: string }>()
      const moved = held<{ projectId: string; chatId: string }>()
      const saved: string[] = []
      const draft = { projectId: 'p', chatId: 'unsaved-1' }
      const file = { projectId: 'p', chatId: 'file-a' }
      const rebindChat = vi.fn(() => moved.promise)
      Object.assign(window, {
        projectApi: {
          resolveChat: ({ sessionId }: { sessionId?: string }) =>
            sessionId === 's2' ? resolved.promise : Promise.resolve(draft),
          rebindChat,
          loadChat: async () => [],
          appendChat: async ({ chatId, text }: { chatId: string; text: string }) => {
            saved.push(`${chatId}: ${text}`)
          },
        },
      })
      let menu!: (action: string) => void
      const app = await sheets(world, {
        onMenuAction: (handler: typeof menu) => {
          menu = handler
          return () => {}
        },
        selectWorkbook: async () => workbook('s1'),
        saveWorkbookEdits: async () => ({ canceled: false, file: workbook('s2') }),
        readWorkbookRedactions: async () => ({ status: 'ok', states: [] }),
        pickAttachments: async () => ({
          accepted: [{ name: 'a.png', path: 'C:\\a.png', ext: 'png', size: 1 }],
          rejected: [],
        }),
        readAttachmentImage: () => image.promise,
      })
      await act(async () => menu('open'))
      await heldSettle()
      await app.hand('what is this', false)
      await app.click('.ai-plus-btn')
      await app.click('[role="menuitem"]')
      await app.click('.ai-send-btn')
      await act(async () => menu('save'))
      await heldSettle()
      await act(async () => image.give({ ok: true, base64: 'AA==', mime: 'image/png' }))
      await heldSettle()
      expect(agentRuns).toEqual(['what is this'])
      if (answers) {
        await act(async () => resolved.give(file))
        await heldSettle()
        expect(rebindChat).toHaveBeenCalledTimes(1)
      }
      await act(async () => finishAgentRun())
      await heldSettle()
      // what is written to the draft after its move began would stay behind
      expect(saved).toEqual([])
      await act(async () => (answers ? moved.give(file) : resolved.fail(new Error('no answer'))))
      await heldSettle()
      const chat = answers ? 'file-a' : 'unsaved-1'
      expect(saved).toEqual([`${chat}: what is this`, `${chat}: reply`])
    }),
  )
})

describe('a message of Sheets whose chat could not be found after a save', () => {
  const file = (sessionId: string, path: string) => ({
    sessionId,
    path: `C:\\${path}`,
    name: path,
    sha256: sessionId,
    fileBytes: 1,
    sheets: [],
    visuals: [],
    definedNames: [],
    restoredFromRecovery: true,
  })

  /** every open and save answers with the next of `files`; `chats` names the chat of a session */
  async function saving(
    world: ReturnType<typeof heldWorld>,
    files: Array<ReturnType<typeof file>>,
    chats: Record<string, string>,
    /** what the store takes to answer about a session */
    answers: Record<string, Promise<void>> = {},
  ) {
    const saved: string[] = []
    const lost = vi.fn()
    Object.assign(window, {
      projectApi: {
        resolveChat: async ({ sessionId }: { sessionId?: string }) => {
          await answers[sessionId ?? '']
          const chatId = sessionId === undefined ? 'unsaved-0' : chats[sessionId]
          if (chatId) return { projectId: 'p', chatId }
          lost()
          throw new Error('the index cannot be written')
        },
        rebindChat: async () => ({ projectId: 'p', chatId: 'rebound' }),
        loadChat: async () => [],
        appendChat: async ({ chatId, text }: { chatId: string; text: string }) => {
          saved.push(`${chatId}: ${text}`)
        },
      },
    })
    let menu!: (action: string) => void
    const app = await sheets(world, {
      onMenuAction: (handler: typeof menu) => {
        menu = handler
        return () => {}
      },
      selectWorkbook: async () => files.shift(),
      saveWorkbookEdits: async () => ({ canceled: false, file: files.shift() }),
      readWorkbookRedactions: async () => ({ status: 'ok', states: [] }),
    })
    return {
      app,
      saved,
      lost,
      act: async (action: 'open' | 'save' | 'save-as') => {
        await act(async () => menu(action))
        await heldSettle()
      },
      answered: async () => {
        await act(async () => finishAgentRun())
        await heldSettle()
      },
    }
  }

  it('Save As to another workbook: waits for that one, and is never written to the first', () =>
    on(async (world) => {
      const at = await saving(
        world,
        [file('s1', 'a.xlsx'), file('s2', 'b.xlsx'), file('s3', 'b.xlsx')],
        { s1: 'chat-a', s3: 'chat-b' },
      )
      await at.act('open')
      await at.app.hand('asked in A')
      await at.answered()
      await at.act('save-as')
      expect(at.lost).toHaveBeenCalledTimes(1)
      await at.app.hand('asked in B')
      await at.answered()
      const inA = ['chat-a: asked in A', 'chat-a: reply']
      expect(at.saved).toEqual(inA)
      await at.act('save')
      expect(at.saved).toEqual([...inA, 'chat-b: asked in B', 'chat-b: reply'])
      await at.app.hand('more in B')
      expect(at.saved.at(-1)).toBe('chat-b: more in B')
    }))

  it('is written once when it is sent again before its chat is there', () =>
    on(async (world) => {
      const at = await saving(
        world,
        [file('s1', 'a.xlsx'), file('s2', 'a.xlsx'), file('s3', 'a.xlsx')],
        { s3: 'chat-a' },
      )
      await at.act('open')
      await at.app.hand('before the save')
      await at.answered()
      await at.act('save')
      expect(at.lost).toHaveBeenCalledTimes(2)
      await at.app.hand('question one')
      await act(async () => failAgentRun())
      await heldSettle()
      await at.app.click('.ai-retry-btn')
      expect(agentRuns.slice(1)).toEqual(['question one', 'question one'])
      expect(at.saved).toEqual([])
      await at.act('save')
      await at.answered()
      expect(at.saved).toEqual(['chat-a: question one', 'chat-a: reply'])
    }))

  it('counts as not saved when its chat never came: Retry saves it', () =>
    on(async (world) => {
      const looked = held<void>()
      const at = await saving(
        world,
        [file('s1', 'a.xlsx'), file('s2', 'a.xlsx'), file('s3', 'c.xlsx')],
        { s3: 'chat-c' },
        { s2: looked.promise },
      )
      await at.act('open')
      await at.app.hand('before the save')
      await at.answered()
      await at.act('save')
      await at.app.hand('question one')
      await act(async () => failAgentRun())
      await act(async () => looked.give())
      await heldSettle()
      await at.act('open')
      expect(at.saved).toEqual([])
      await at.app.click('.ai-retry-btn')
      expect(at.saved).toEqual(['chat-c: question one'])
    }))
})

describe('the notice of a picture that Sheets could not read', () => {
  const pictures = (readAttachmentImage: () => Promise<unknown>) => ({
    pickAttachments: async () => ({
      accepted: [{ name: 'a.png', path: 'C:\\a.png', ext: 'png', size: 1 }],
      rejected: [],
    }),
    readAttachmentImage,
  })
  const notice = () => document.querySelector('.ai-attach-notice')?.textContent ?? ''

  it('is not shown for a send that was stopped', () =>
    on(async (world) => {
      const image = held<{ ok: boolean; error: string }>()
      const app = await sheets(
        world,
        pictures(() => image.promise),
      )
      await app.hand('what is this', false)
      await app.click('.ai-plus-btn')
      await app.click('[role="menuitem"]')
      await app.click('.ai-send-btn')
      await app.click('.ai-stop-btn, .ai-send-btn.stop')
      await act(async () => image.give({ ok: false, error: 'not read' }))
      await heldSettle()
      expect(agentRuns).toEqual([])
      expect(notice()).toBe('')
    }))

  it('has its own time', () =>
    on(async (world) => {
      const app = await sheets(
        world,
        pictures(async () => ({ ok: false, error: 'not read' })),
      )
      const step = async (ms: number) => {
        await clockStep(ms)
        for (let i = 0; i < 10; i++) await clockStep()
      }
      const press = async (selector: string) => {
        await act(async () => document.querySelector<HTMLButtonElement>(selector)!.click())
        await step(0)
      }
      const send = async (text: string) => {
        await app.hand(text, false)
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        await press('.ai-plus-btn')
        await press('[role="menuitem"]')
        await press('.ai-send-btn')
      }
      try {
        await send('question one')
        expect(notice()).toBe('not read')
        await act(async () => finishAgentRun())
        await step(3000)
        await typeInto(
          app.container.querySelector<HTMLTextAreaElement>(
            'textarea[aria-label="Instruction for Mind"]',
          )!,
          'question two',
        )
        await press('.ai-plus-btn')
        await press('[role="menuitem"]')
        await press('.ai-send-btn')
        expect(agentRuns).toEqual(['question one', 'question two'])
        expect(notice()).toBe('not read')
        await step(2500)
        expect(notice(), 'the first one does not take it away').toBe('not read')
        await step(3000)
        expect(notice()).toBe('')
      } finally {
        vi.useRealTimers()
      }
    }))
})

describe('New chat in Sheets', () => {
  it('takes a question that still waits with it', () =>
    on(async (world) => {
      const app = await sheets(world)
      await app.hand('question one')
      expect(agentRuns).toEqual(['question one'])
      await world.identityUnread()
      await app.hand('question two')
      expect(app.box()).toBe('')
      await app.click('button[aria-label="New conversation"]')
      await world.identityRead()
      expect(agentRuns).toEqual(['question one'])
      expect(app.box()).toBe('')
    }))
})
