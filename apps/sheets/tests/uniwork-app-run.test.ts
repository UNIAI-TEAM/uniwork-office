// @vitest-environment jsdom
// What only the real Sheets App does between a question and its run: the read of the AI settings,
// a run that is dropped before its loop starts, and New chat.
import { act } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { mountApp } from './helpers/mounted-app'
import { agentRuns } from '../../../packages/ui/tests/helpers/fake-agent-loop'
import {
  held,
  heldSettle,
  heldWorld,
  queuedMessageScenarios,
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
