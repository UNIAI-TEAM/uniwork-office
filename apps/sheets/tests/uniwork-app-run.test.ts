// @vitest-environment jsdom
// What only the real Sheets App does between a question and its run: the read of the AI settings,
// a run that is dropped before its loop starts, and New chat.
import { act } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { mountApp } from './helpers/mounted-app'
import { recordChartEdit, type EditJournal } from '../src/renderer/edit-journal'
import { t } from '../src/renderer/i18n/locale'
import {
  agentFiles,
  agentHistory,
  agentRuns,
  callAgentTool,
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
// the stand-in grid has no cell editor, so none is open
vi.mock('../src/renderer/cell-edit-commit', () => ({ cellEditorInPlace: () => null }))
vi.mock('../src/renderer/create-univer', async () => {
  const { anything } = await import('./helpers/anything')
  return { createUniver: () => ({ univer: anything(), univerAPI: anything() }) }
})
// no cell is ever open in the grid that is not there
vi.mock('../src/renderer/cell-edit-commit', () => ({ cellEditorInPlace: () => null }))
/** what the tools and the fixed planner were asked to do with the workbook on screen */
const plans = vi.hoisted(() => ({
  proposed: 0,
  planned: 0,
  /** a change of Mind that is still on its way into the workbook */
  apply: null as Promise<{ ok: boolean }> | null,
  /** asked by the executor right before it writes: null lets the change in */
  verify: undefined as undefined | (() => unknown),
}))
vi.mock('../src/renderer/plan-operations', async (original) => {
  const real = await original<typeof import('../src/renderer/plan-operations')>()
  return {
    ...real,
    proposeOperations: (ctx: Parameters<typeof real.proposeOperations>[0]) => {
      plans.proposed++
      const state = ctx.lazyWorkbookRef.current!
      ctx.lazyPreviewRef.current = {
        sessionId: state.file.sessionId,
        sheetId: 's',
        plan: EMPTY_PLAN as never,
      }
      void ctx.autoApplySafePlan(EMPTY_PLAN as never)
      return { ok: false, error: 'not waited for' }
    },
    runDeterministicPlan: () => {
      plans.planned++
      return { text: 'planned' }
    },
  }
})
const EMPTY_PLAN = vi.hoisted(() => ({
  cellChanges: [],
  formatChanges: [],
  sheetRenames: [],
  structuralChanges: [],
  warnings: [],
}))
vi.mock('../src/renderer/op-executor', async (original) => {
  const real = await original<typeof import('../src/renderer/op-executor')>()
  return {
    ...real,
    applyChangePlan: (...args: Parameters<typeof real.applyChangePlan>) => {
      plans.verify = args[2]?.verifyBeforeApply
      return plans.apply ?? real.applyChangePlan(...args)
    },
  }
})
/** the edits a workbook is said to have: the grid here takes none */
const journal = vi.hoisted(() => ({ size: 0, saves: 0, csvSheets: [] as unknown[] }))
vi.mock('../src/renderer/edit-journal', async (original) => {
  const real = await original<typeof import('../src/renderer/edit-journal')>()
  return {
    ...real,
    journalSize: (...args: Parameters<typeof real.journalSize>) =>
      journal.size || real.journalSize(...args),
  }
})
// with such edits only the call counts: there is no real grid here to save
vi.mock('../src/renderer/save-actions', async (original) => {
  const real = await original<typeof import('../src/renderer/save-actions')>()
  return {
    ...real,
    handleSave: async (...args: Parameters<typeof real.handleSave>) => {
      if (!journal.size) return real.handleSave(...args)
      journal.saves++
      journal.csvSheets.push(args[0].csvSheetId)
      return { ok: false }
    },
  }
})
/** the sheet on screen, as a .csv is written from it */
const screen = vi.hoisted(() => ({ sheetId: 'sheet-1' }))
vi.mock('../src/renderer/csv-export', async (original) => ({
  ...(await original<typeof import('../src/renderer/csv-export')>()),
  activeCsvSheet: () => ({ sheet: { getSheetId: () => screen.sheetId }, sheetCount: 2 }),
}))
// the command that opens the slicer picker changes a slicer here
vi.mock('../src/renderer/pivot-actions', async (original) => {
  const real = await original<typeof import('../src/renderer/pivot-actions')>()
  return {
    ...real,
    handleOpenSlicerPicker: (ctx: Parameters<typeof real.handleOpenSlicerPicker>[0]) => {
      const members = [{ x: 0, member: 0, label: 'North' }]
      ctx.setSlicers(() => [
        {
          id: 'slicer-1',
          sheetId: 's',
          pivotPath: 'xl/pivotTables/pivotTable1.xml',
          field: 0,
          fieldName: 'Region',
          members,
          selected: [0],
        } as never,
      ])
      ctx.markSlicersChanged()
    },
  }
})
// the grid that is not there has no cell for a value that came from a linked workbook
vi.mock('../src/renderer/univer-sync', async (original) => {
  const real = await original<typeof import('../src/renderer/univer-sync')>()
  return {
    ...real,
    applyExternalLinkValues: (state: Parameters<typeof real.applyExternalLinkValues>[0]) => {
      state.recalc.externalOverlay.set('s', new Map([['0:0', { v: 77 }]]))
      return { applied: 1, sheets: 1 }
    },
  }
})
const passwordDialog = vi.hoisted(() => ({ submit: (_next: string): unknown => undefined }))
vi.mock('../src/renderer/ChangeWorkbookPasswordDialog', () => ({
  ChangeWorkbookPasswordDialog: ({ onSubmit }: { onSubmit: (next: string) => unknown }) => {
    passwordDialog.submit = onSubmit
    return null
  },
}))
// the grid that is not there never ends a calculation: a save would wait for it until it gives up
vi.mock('../src/renderer/formula-settle', async (original) => ({
  ...(await original<typeof import('../src/renderer/formula-settle')>()),
  lastEditsCalculated: async () => {},
}))
/** the fonts an opened workbook waits for */
const fonts = vi.hoisted(() => ({ wait: null as Promise<void> | null }))
vi.mock('../src/renderer/cell-font-fallback', async (original) => ({
  ...(await original<typeof import('../src/renderer/cell-font-fallback')>()),
  untilCellFontsLoaded: async () => fonts.wait,
}))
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
  agentRuns.length = agentFiles.length = agentHistory.length = 0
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
  api: Record<string, unknown> = {},
) {
  const saved: string[] = []
  const rows: Array<{ chatId: string; text: string }> = []
  const moved = vi.fn()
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
      rebindChat: async ({ tempChatId, sessionId }: Record<string, string>) => {
        moved(tempChatId, sessionId)
        return { projectId: 'p', chatId: 'rebound' }
      },
      loadChat: async ({ chatId }: { chatId: string }) =>
        rows.filter((row) => row.chatId === chatId),
      appendChat: async (row: (typeof rows)[number]) => {
        rows.push(row)
        saved.push(`${row.chatId}: ${row.text}`)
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
    ...api,
  })
  return {
    app,
    saved,
    lost,
    moved,
    /** how often a question is on screen, live or read from the store */
    shown: (text: string) =>
      [...app.container.querySelectorAll('.ai-msg-user')].filter((bubble) =>
        bubble.textContent?.includes(text),
      ).length,
    act: async (action: 'open' | 'save' | 'save-as') => {
      await act(async () => menu(action))
      await heldSettle()
    },
    /** what the dialog for a new password does */
    password: async (next: string) => {
      const open = (window as unknown as { __ribbonCommand: (command: string) => void })
        .__ribbonCommand
      await act(async () => open('workbook-change-password'))
      await act(async () => void passwordDialog.submit(next))
      await heldSettle()
    },
    answered: async () => {
      await act(async () => finishAgentRun())
      await heldSettle()
    },
  }
}

describe('a message of Sheets whose chat could not be found after a save', () => {
  it.each([
    ['another file does not take its chat along', 'b.xlsx', 'chat-b'],
    ['the next save of that file does', 'a.xlsx', 'rebound'],
  ])('a draft whose first save found no chat belongs to that file: %s', (_case, path, chat) =>
    on(async (world) => {
      const at = await saving(
        world,
        [{ ...file('s1', ''), path: undefined as never }, file('s2', 'a.xlsx'), file('s3', path)],
        { s1: 'unsaved-1', s3: 'chat-b' },
      )
      await at.act('open')
      await at.app.hand('asked in the draft')
      await at.answered()
      await at.act('save')
      expect(at.lost).toHaveBeenCalledTimes(1)
      await at.app.hand('asked in A')
      await at.answered()
      expect(at.saved.at(-2)).toBe('unsaved-1: asked in A')
      await at.act('save-as')
      expect(at.moved.mock.calls).toEqual(chat === 'rebound' ? [['unsaved-1', 's3']] : [])
      await at.app.hand('asked last')
      expect(at.saved.at(-1)).toBe(`${chat}: asked last`)
    }),
  )

  it('opening its workbook again writes what waited, once and in order', () =>
    on(async (world) => {
      const at = await saving(
        world,
        [
          file('s1', 'a.xlsx'),
          file('s2', 'b.xlsx'),
          file('s3', 'c.xlsx'),
          file('s4', 'b.xlsx'),
          file('s5', 'c.xlsx'),
          file('s6', 'b.xlsx'),
        ],
        { s1: 'chat-a', s3: 'chat-c', s4: 'chat-b', s5: 'chat-c', s6: 'chat-b' },
      )
      await at.act('open')
      await at.app.hand('asked in A')
      await at.answered()
      await at.act('save-as')
      await at.app.hand('asked in B')
      await act(async () => failAgentRun())
      await heldSettle()
      await at.act('open')
      expect(at.shown('asked in B')).toBe(0)
      await at.act('open')
      const inB = () => at.saved.filter((line) => line.startsWith('chat-b'))
      expect(inB()).toEqual(['chat-b: asked in B'])
      expect(at.shown('asked in B'), 'read back').toBe(1)
      await at.app.hand('more in B')
      expect(inB()).toEqual(['chat-b: asked in B', 'chat-b: more in B'])
      await at.act('open')
      await at.act('open')
      expect(at.shown('asked in B'), 'there after the next opening').toBe(1)
    }))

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
      await at.act('save-as')
      expect(at.saved).toEqual([])
      await at.app.click('.ai-retry-btn')
      expect(at.saved).toEqual(['chat-c: question one'])
    }))
})

describe('a run of Sheets when another workbook is opened', () => {
  const chats = { s1: 'chat-a', s2: 'chat-b' }
  const two = () => [file('s1', 'a.xlsx'), file('s2', 'b.xlsx')]
  const spill = { title: 'notes', type: 'md', content: 'x' }

  it('ends: its answer, its tools and the fixed planner do nothing in the new one', () =>
    on(async (world) => {
      const createDocument = vi.fn(async () => ({ ok: true }))
      const at = await saving(world, two(), chats, {}, { createDocument })
      plans.proposed = plans.planned = 0
      await at.act('open')
      await at.app.hand('asked in A')
      await at.act('open')
      await act(async () => {
        void callAgentTool('propose_operations', {
          summary: 'x',
          operations: [{ op: 'set_cell', sheetId: 's', address: 'A1', value: 1 }],
        })
        void callAgentTool('create_document', spill)
        failAgentRun('aiErrOffline')
        finishAgentRun()
      })
      await heldSettle()
      expect(at.saved).toEqual(['chat-a: asked in A'])
      expect([plans.proposed, plans.planned]).toEqual([0, 0])
      expect(createDocument).not.toHaveBeenCalled()
      expect(at.app.container.querySelector('.ai-stop-btn'), 'B is free').toBeNull()
      await at.app.hand('asked in B')
      await at.answered()
      expect(at.saved).toEqual(['chat-a: asked in A', 'chat-b: asked in B', 'chat-b: reply'])
    }))

  it('takes the conversation with it, and the other one has its own', () =>
    on(async (world) => {
      const at = await saving(
        world,
        [file('s1', 'b.xlsx'), file('s2', 'a.xlsx'), file('s3', 'b.xlsx'), file('s4', 'a.xlsx')],
        { s1: 'chat-b', s2: 'chat-a', s3: 'chat-b', s4: 'chat-a' },
        {},
        world.files,
      )
      await at.act('open')
      await at.app.hand('before in B')
      await at.answered()
      await at.act('open')
      await at.app.hand('asked in A', false)
      await at.app.click('.ai-plus-btn')
      await at.app.click('[role="menuitem"]')
      await at.app.click('.ai-send-btn')
      await at.answered()
      expect(agentFiles.at(-1), 'Mind may read it in A').toContain('a.png')
      await at.app.hand('a draft', false)
      await at.act('open')
      expect([at.shown('asked in A'), at.shown('before in B')]).toEqual([0, 1])
      expect(at.app.box()).toBe('a draft')
      await at.app.hand('asked in B')
      expect(agentRuns).toEqual(['before in B', 'asked in A', 'asked in B'])
      expect(agentHistory.at(-1)).toEqual(['before in B', 'reply'])
      expect(agentFiles.at(-1)).not.toContain('a.png')
      await at.answered()
      await at.act('open')
      expect([at.shown('asked in A'), at.shown('asked in B')]).toEqual([1, 0])
      expect(at.app.container.querySelectorAll('.ai-msg-assistant').length).toBe(1)
      await at.app.hand('again in A')
      expect(agentHistory.at(-1)).toEqual(['asked in A', 'reply'])
    }))

  it.each([
    ['neither has a path', undefined, undefined],
    ['the first one has none', undefined, 'C:\\b.xlsx'],
    ['the second one has none', 'C:\\a.xlsx', undefined],
  ])('a queued question does not start in it: %s', (_case, first, second) =>
    on(async (world) => {
      const at = await saving(
        world,
        [
          { ...file('s1', ''), path: first as never },
          { ...file('s2', ''), path: second as never },
        ],
        chats,
      )
      await at.act('open')
      await at.app.hand('asked in A')
      const box = at.app.container.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="Instruction for Mind"]',
      )!
      await typeInto(box, 'queued in A')
      await act(async () =>
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
      )
      await heldSettle()
      expect(at.app.box()).toBe('')
      await at.act('open')
      await heldSettle(150)
      expect(agentRuns).toEqual(['asked in A'])
      expect(at.app.container.textContent, 'it is held, not lost').toContain('queued in A')
    }),
  )

  it('a change on its way is not let in once the workbook turned view-only', () =>
    on(async (world) => {
      let locked = false
      // every part of the window that listens for the lock
      const hearing: Array<(path: string) => void> = []
      const at = await saving(
        world,
        two(),
        chats,
        {},
        {
          uniworkState: async () =>
            locked ? { bound: true, readOnly: true } : world.uniworkState(),
          onUniworkStateChanged: (hear: (path: string) => void) => {
            hearing.push(hear)
            return () => {}
          },
        },
      )
      plans.apply = held<{ ok: boolean }>().promise
      plans.verify = undefined
      plans.proposed = 0
      try {
        await at.act('open')
        await at.app.hand('asked in A')
        await act(async () => {
          void callAgentTool('propose_operations', {
            summary: 'x',
            operations: [{ op: 'set_cell', sheetId: 's', address: 'A1', value: 1 }],
          })
        })
        await heldSettle()
        expect(plans.verify!()).toBeNull()

        locked = true
        await act(async () => hearing.forEach((hear) => hear('C:\\a.xlsx')))
        await heldSettle()
        expect(plans.verify!()).toMatchObject({ ok: false })
      } finally {
        plans.apply = null
      }
    }))

  it('the same calls do their work while it is open', () =>
    on(async (world) => {
      const at = await saving(world, two(), chats)
      plans.proposed = plans.planned = 0
      plans.apply = Promise.resolve({ ok: true })
      try {
        await at.act('open')
        await at.app.hand('asked in A')
        await act(async () => {
          void callAgentTool('propose_operations', {
            summary: 'x',
            operations: [{ op: 'set_cell', sheetId: 's', address: 'A1', value: 1 }],
          })
        })
        await act(async () => failAgentRun('aiErrOffline'))
        await heldSettle()
        expect([plans.proposed, plans.planned]).toEqual([1, 1])
        expect(at.saved).toEqual(['chat-a: asked in A', 'chat-a: planned'])
      } finally {
        plans.apply = null
      }
    }))

  it('a question being prepared goes back to the box', () =>
    on(async (world) => {
      const image = held<{ ok: boolean; base64: string; mime: string }>()
      const at = await saving(
        world,
        two(),
        chats,
        {},
        {
          pickAttachments: async () => ({
            accepted: [{ name: 'a.png', path: 'C:\\a.png', ext: 'png', size: 1 }],
            rejected: [],
          }),
          readAttachmentImage: () => image.promise,
        },
      )
      await at.act('open')
      await at.app.hand('asked in A', false)
      await at.app.click('.ai-plus-btn')
      await at.app.click('[role="menuitem"]')
      await at.app.click('.ai-send-btn')
      await at.act('open')
      expect(at.app.box()).toBe('asked in A')
      expect(at.shown('asked in A')).toBe(0)
      await act(async () => image.give({ ok: true, base64: 'AA==', mime: 'image/png' }))
      await heldSettle()
      expect(agentRuns).toEqual([])
      expect(at.saved).toEqual([])
    }))

  it('a change still on its way does not save the other document it was saved as', () =>
    on(async (world) => {
      const applied = held<{ ok: boolean }>()
      journal.saves = 0
      localStorage.setItem('ai-sheets-auto-save', '1')
      // a web frame: every path is a document of its own
      const at = await saving(world, two(), chats, {}, { mindKey: (path: string) => path })
      plans.apply = applied.promise
      try {
        await at.act('open')
        await at.app.hand('asked in A')
        await act(async () => {
          void callAgentTool('propose_operations', {
            summary: 'x',
            operations: [{ op: 'set_cell', sheetId: 's', address: 'A1', value: 1 }],
          })
        })
        await at.answered()
        await at.act('save-as')
        const saves = journal.saves
        journal.size = 1
        await act(async () => applied.give({ ok: true }))
        await heldSettle()
        expect(journal.saves).toBe(saves)
        expect(at.app.container.querySelector('.ai-stop-btn'), 'the copy is free').toBeNull()
      } finally {
        plans.apply = null
        journal.size = 0
        localStorage.removeItem('ai-sheets-auto-save')
      }
    }))

  it('a change still on its way into the first one does not save the second', () =>
    on(async (world) => {
      const applied = held<{ ok: boolean }>()
      journal.saves = 0
      localStorage.setItem('ai-sheets-auto-save', '1')
      const at = await saving(world, two(), chats)
      plans.apply = applied.promise
      try {
        await at.act('open')
        await at.app.hand('asked in A')
        await act(async () => {
          void callAgentTool('propose_operations', {
            summary: 'x',
            operations: [{ op: 'set_cell', sheetId: 's', address: 'A1', value: 1 }],
          })
        })
        await at.answered()
        expect(at.app.container.querySelector('.ai-stop-btn'), 'it waits').not.toBeNull()
        await at.act('open')
        await at.app.hand('asked in B')
        journal.size = 1
        await act(async () => applied.give({ ok: true }))
        await heldSettle()
        expect(journal.saves).toBe(0)
        expect(at.app.container.querySelector('.ai-stop-btn'), 'B goes on').not.toBeNull()
      } finally {
        plans.apply = null
        journal.size = 0
        localStorage.removeItem('ai-sheets-auto-save')
      }
    }))

  /** saves of sessions in order; the first one answers when `first` does */
  const slowSave = (kept: object = {}) => {
    const first = held<object>()
    const asked: string[] = []
    const closed: string[] = []
    const api = {
      saveWorkbookEdits: ({ sessionId }: { sessionId: string }) => {
        asked.push(sessionId)
        return asked.length === 1
          ? first.promise
          : Promise.resolve({ canceled: false, file: file(`after-${sessionId}`, 'a.xlsx') })
      },
      closeWorkbook: async (sessionId: string) => void closed.push(sessionId),
    }
    const give = async () => {
      await act(async () => first.give({ canceled: false, ...kept, file: file('s3', 'a.xlsx') }))
      await heldSettle()
    }
    return { asked, closed, api, give }
  }

  it('a save that waits for the one before it is not done in the other workbook', () =>
    on(async (world) => {
      const { asked, closed, api, give } = slowSave()
      const at = await saving(world, two(), chats, {}, api)
      await at.act('open')
      await at.act('save')
      await at.act('save')
      await at.act('open')
      await give()
      expect(asked).toEqual(['s1'])
      expect(closed, 'nobody else knows the session of the saved file').toContain('s3')
      await at.act('save')
      expect(asked, 'its own save goes').toEqual(['s1', 's2'])
    }))

  it('a save that waits for the one before it is done in the same workbook', () =>
    on(async (world) => {
      const { asked, api, give } = slowSave()
      const at = await saving(world, two(), { ...chats, s3: 'chat-a' }, {}, api)
      await at.act('open')
      await at.act('save')
      await at.act('save')
      await give()
      expect(asked).toEqual(['s1', 's3'])
    }))

  it('a saved workbook is not replaced while a change of Mind is half applied', () =>
    on(async (world) => {
      const applied = held<{ ok: boolean }>()
      const { closed, api, give } = slowSave({ sessionKept: true })
      const at = await saving(world, two(), { ...chats, s3: 'chat-a' }, {}, api)
      plans.apply = applied.promise
      try {
        await at.act('open')
        await at.app.hand('asked in A')
        await act(async () => {
          void callAgentTool('propose_operations', {
            summary: 'x',
            operations: [{ op: 'set_cell', sheetId: 's', address: 'A1', value: 1 }],
          })
        })
        await at.act('save')
        await give()
        expect(closed, 'both are open').toEqual([])
        await act(async () => applied.give({ ok: true }))
        await heldSettle(150)
        expect(closed, 'the written file goes on').toEqual(['s1'])
      } finally {
        plans.apply = null
      }
    }))

  /** the close question of main, its answer, and what it is told of unsaved work */
  const closing = () => {
    const reported = vi.fn()
    const told: number[] = []
    let ask = () => {}
    return {
      reported,
      told,
      ask: async () => {
        await act(async () => ask())
        await heldSettle()
      },
      api: {
        onCloseSaveRequest: (handler: () => void) => {
          ask = handler
          return () => {}
        },
        reportCloseSaveResult: reported,
        notifyPendingEdits: (count: number) => void told.push(count),
      },
    }
  }

  it('closing waits for a change of Mind that has begun, which counts as unsaved', () =>
    on(async (world) => {
      const applied = held<{ ok: boolean }>()
      const close = closing()
      const at = await saving(world, two(), chats, {}, close.api)
      plans.apply = applied.promise
      try {
        await at.act('open')
        await at.app.hand('asked in A')
        expect(close.told.at(-1) ?? 0).toBe(0)
        await act(async () => {
          void callAgentTool('propose_operations', {
            summary: 'x',
            operations: [{ op: 'set_cell', sheetId: 's', address: 'A1', value: 1 }],
          })
        })
        await heldSettle()
        expect(close.told.at(-1)).toBe(1)
        await close.ask()
        expect(close.reported).not.toHaveBeenCalled()
        await act(async () => applied.give({ ok: true }))
        await heldSettle(150)
        expect(close.told.at(-1)).toBe(0)
        expect(close.reported.mock.calls).toEqual([[true]])
      } finally {
        plans.apply = null
      }
    }))

  it('work that still runs for a workbook that was left is not counted for the next one', () =>
    on(async (world) => {
      const applied = held<{ ok: boolean }>()
      const close = closing()
      const at = await saving(world, two(), chats, {}, close.api)
      plans.apply = applied.promise
      try {
        await at.act('open')
        await at.app.hand('asked in A')
        await act(async () => {
          void callAgentTool('propose_operations', {
            summary: 'x',
            operations: [{ op: 'set_cell', sheetId: 's', address: 'A1', value: 1 }],
          })
        })
        await heldSettle()
        expect(close.told.at(-1)).toBe(1)
        await at.act('open')
        expect(close.told.at(-1), 'nothing was done in B').toBe(0)
        await close.ask()
        await heldSettle(150)
        expect(close.reported.mock.calls, 'B does not wait for A').toEqual([[true]])
        const before = close.told.length
        await act(async () => applied.give({ ok: true }))
        await heldSettle(150)
        expect(close.told.slice(before).every((count) => count === 0)).toBe(true)
      } finally {
        plans.apply = null
      }
    }))

  /** the panel with one link, its source changed by a click; the save waits for the marks */
  const changeSource = async (
    world: ReturnType<typeof heldWorld>,
    saveWorkbookEdits: (request: { externalLinkOps?: unknown }) => Promise<object>,
  ) => {
    const close = closing()
    const marks = held<void>()
    const at = await saving(
      world,
      two(),
      chats,
      {},
      {
        ...close.api,
        saveWorkbookEdits,
        readWorkbookRedactions: async () => {
          await marks.promise
          return { status: 'ok', states: [] }
        },
        listExternalLinks: async () => ({
          links: [{ index: 1, rawTarget: 'old.xlsx', source: '/old.xlsx', sheetNames: [] }],
        }),
        selectExternalLinkSource: async () => '/books/new.xlsx',
        updateExternalLinks: async () => ({ links: [], cells: [] }),
      },
    )
    await at.act('open')
    const press = (window as unknown as { __ribbonCommand: (command: string) => void })
      .__ribbonCommand
    await act(async () => press('external-links-panel'))
    await heldSettle()
    expect(close.told.at(-1) ?? 0).toBe(0)
    await at.app.click('button[aria-label="Change Source"]')
    return { at, close, marks }
  }

  it('a changed link source counts from the moment it waits for its save', () =>
    on(async (world) => {
      const ops: unknown[] = []
      const { close, marks } = await changeSource(world, async ({ externalLinkOps }) => {
        ops.push(externalLinkOps)
        return { canceled: false, file: file('w1', 'a.xlsx') }
      })
      expect(ops, 'still waiting').toEqual([])
      expect(close.told.at(-1)).toBe(1)
      await close.ask()
      expect(close.reported).not.toHaveBeenCalled()
      await act(async () => marks.give())
      await heldSettle(150)
      expect(ops).toMatchObject([{ retargets: [{ index: 1 }] }])
      expect(close.told.at(-1)).toBe(0)
      expect(close.reported.mock.calls).toEqual([[true]])
    }))

  it('a changed link source is taken back when its save is given up', () =>
    on(async (world) => {
      const { close, marks } = await changeSource(world, async () => ({ canceled: true }))
      expect(close.told.at(-1)).toBe(1)
      await act(async () => marks.give())
      await heldSettle(150)
      expect(close.told.at(-1)).toBe(0)
    }))

  it('values read from the linked workbooks count until a save has them', () =>
    on(async (world) => {
      let canceled = true
      const { at, close, marks } = await changeSource(world, async () => {
        return { canceled, file: file('w1', 'a.xlsx') }
      })
      await act(async () => marks.give())
      await heldSettle(150)
      expect(close.told.at(-1)).toBe(0)
      // the save before the update lands, the one that should write the values is given up
      canceled = false
      Object.assign((window as unknown as { desktopApi: object }).desktopApi, {
        updateExternalLinks: async () => {
          canceled = true
          return { links: [], cells: [] }
        },
      })
      await at.app.click('.tool-window .modal-actions button.primary')
      await heldSettle(150)
      expect(close.told.at(-1)).toBe(1)
      canceled = false
      await at.act('save')
      await heldSettle(150)
      expect(close.told.at(-1)).toBe(0)
    }))

  it('a changed link source of the one before it is not pending in another workbook', () =>
    on(async (world) => {
      const sent = vi.fn(async () => ({ canceled: true }))
      const { at, close, marks } = await changeSource(world, sent)
      await at.act('open')
      expect(close.told.at(-1)).toBe(0)
      await act(async () => marks.give())
      await heldSettle(150)
      expect(sent).not.toHaveBeenCalled()
    }))

  it('what comes during both writes stays, counts as unsaved, and closing still asks', () =>
    on(async (world) => {
      const close = closing()
      const requests: string[] = []
      let typing = true
      const saveWorkbookEdits = async (request: object) => {
        const nth = requests.push(JSON.stringify(request))
        // typed without a pause
        if (typing)
          recordChartEdit(
            (window as unknown as { __journal: EditJournal }).__journal,
            `xl/charts/chart${nth}.xml`,
            { title: `typed ${nth}` } as never,
          )
        return {
          canceled: false,
          sessionKept: true,
          file: file(`w${nth}`, 'a.xlsx'),
          touchedEntries: [],
        }
      }
      const closed: string[] = []
      const at = await saving(
        world,
        two(),
        { ...chats, w5: 'chat-a' },
        {},
        {
          ...close.api,
          saveWorkbookEdits,
          closeWorkbook: async (sessionId: string) => void closed.push(sessionId),
        },
      )
      await at.act('open')
      const edits = (window as unknown as { __journal: EditJournal }).__journal
      await at.act('save')
      await heldSettle(150)
      expect(requests).toHaveLength(2)
      expect(at.app.container.textContent).toContain(t('appSaveLateUnsaved'))
      expect(closed, 'the open workbook goes on, not a file that is behind it').toEqual(['w2'])
      expect([...edits.chartEdits.keys()]).toHaveLength(2)
      expect(close.told.at(-1), 'the count a close asks by').toBe(2)

      // asked, and answered with Save, while the typing goes on: the window stays
      await close.ask()
      await heldSettle(150)
      expect(close.reported.mock.calls).toEqual([[false]])
      expect(close.told.at(-1)).toBe(4)

      typing = false
      await close.ask()
      await heldSettle(150)
      expect(close.reported.mock.calls).toEqual([[false], [true]])
      for (const nth of [1, 2, 3, 4]) expect(requests.at(-1)).toContain(`typed ${nth}`)
      expect(close.told.at(-1)).toBe(0)
    }))

  it('a changed slicer of the one before it does not make a fresh workbook unsaved', () =>
    on(async (world) => {
      const close = closing()
      const at = await saving(world, two(), chats, {}, close.api)
      await at.act('open')
      const press = (window as unknown as { __ribbonCommand: (command: string) => void })
        .__ribbonCommand
      await act(async () => press('slicer-open'))
      await heldSettle()
      expect(close.told.at(-1)).toBe(1)
      const before = close.told.length
      await at.act('open')
      expect(close.told.slice(before).length).toBeGreaterThan(0)
      expect(Math.max(...close.told.slice(before))).toBe(0)
    }))

  it('a .csv is saved from the sheet on screen when Save was pressed, however long it waits', () =>
    on(async (world) => {
      const { api, give } = slowSave()
      const at = await saving(world, two(), { ...chats, s3: 'chat-a' }, {}, api)
      await at.act('open')
      await at.act('save')
      try {
        await at.act('save')
        screen.sheetId = 'sheet-2'
        journal.size = 1
        journal.csvSheets.length = 0
        await give()
        expect(journal.csvSheets).toEqual(['sheet-1'])
      } finally {
        journal.size = 0
        screen.sheetId = 'sheet-1'
      }
    }))

  it('closing one workbook is not answered for another that was opened meanwhile', () =>
    on(async (world) => {
      const { asked, api, give } = slowSave({ sessionKept: true })
      const close = closing()
      const at = await saving(world, two(), chats, {}, { ...api, ...close.api })
      await at.act('open')
      await at.act('save')
      await close.ask()
      await at.act('open')
      await give()
      await heldSettle(150)
      expect(close.reported.mock.calls).toEqual([[false]])
      expect(asked, 'the other one is not saved for it').toEqual(['s1'])
    }))

  it('closing asks for the save that runs, and not for another one', () =>
    on(async (world) => {
      const { asked, api, give } = slowSave({ sessionKept: true })
      const reported = vi.fn()
      let close = () => {}
      const at = await saving(
        world,
        two(),
        { ...chats, s3: 'chat-a' },
        {},
        {
          ...api,
          onCloseSaveRequest: (handler: () => void) => {
            close = handler
            return () => {}
          },
          reportCloseSaveResult: reported,
        },
      )
      await at.act('open')
      await at.act('save')
      await act(async () => close())
      await heldSettle()
      expect(reported).not.toHaveBeenCalled()
      await give()
      await heldSettle(150)
      expect(reported.mock.calls).toEqual([[true]])
      expect(asked).toEqual(['s1'])
    }))

  it.each([
    ['while it waits', true],
    ['while it saves', false],
  ])('a new password does not go to the other workbook: opened %s', (_case, waits) =>
    on(async (world) => {
      const { asked, api, give } = slowSave()
      const updateWorkbookPassword = vi.fn(async () => ({}))
      const locked = two().map((each) => ({ ...each, passwordProtected: true }))
      const at = await saving(world, locked, chats, {}, { ...api, updateWorkbookPassword })
      await at.act('open')
      if (waits) await at.act('save')
      await at.password('secret')
      await at.act('open')
      await give()
      expect(asked).toEqual(['s1'])
      expect(updateWorkbookPassword).not.toHaveBeenCalled()
    }),
  )

  it('the chat of the first one is not read into the second', () =>
    on(async (world) => {
      const read = held<unknown>()
      let inA: unknown = null
      const files = [
        file('s1', 'b.xlsx'),
        file('s2', 'a.xlsx'),
        file('s3', 'a.xlsx'),
        Object.defineProperty(file('s4', 'b.xlsx'), 'visuals', {
          enumerable: true,
          // the chat of the first one is there as this one takes its place
          get: () => (read.give(inA), []),
        }),
      ]
      const names = { s1: 'chat-b', s2: 'chat-a', s3: 'chat-a', s4: 'chat-b' }
      const at = await saving(world, files, names)
      await at.act('open')
      await at.app.hand('old in B')
      await at.answered()
      await at.act('open')
      await at.app.hand('old in A')
      await at.answered()
      const { projectApi } = window as unknown as {
        projectApi: { loadChat: (ask: { chatId: string }) => Promise<unknown> }
      }
      const { loadChat } = projectApi
      inA = await loadChat({ chatId: 'chat-a' })
      projectApi.loadChat = (ask) => (ask.chatId === 'chat-a' ? read.promise : loadChat(ask))
      await at.act('open')
      await at.act('open')
      expect([at.shown('old in A'), at.shown('old in B')]).toEqual([0, 1])
      await at.app.hand('asked in B')
      expect(agentRuns.length).toBe(3)
      expect(agentHistory[2]).toEqual(['old in B', 'reply'])
    }))

  it('a save that reopens the first one late does not put it back', () =>
    on(async (world) => {
      const wait = held<void>()
      const { closed, api, give } = slowSave()
      const at = await saving(world, two(), { ...chats, s3: 'chat-a' }, {}, api)
      try {
        await at.act('open')
        await at.app.hand('asked in A')
        await at.answered()
        await at.act('save')
        fonts.wait = wait.promise
        await give()
        fonts.wait = null
        await at.act('open')
        await at.app.hand('asked in B')
        await act(async () => wait.give())
        await heldSettle()
        expect(closed).toEqual(['s1', 's3'])
        await at.answered()
        expect(at.saved.slice(2)).toEqual(['chat-b: asked in B', 'chat-b: reply'])
        await at.app.hand('again in B')
        expect(at.saved.at(-1)).toBe('chat-b: again in B')
      } finally {
        fonts.wait = null
      }
    }))

  it.each([
    ['is given up', async () => null],
    ['fails', () => Promise.reject(new Error('not a workbook'))],
  ])('goes on when the open %s', (_case, second) =>
    on(async (world) => {
      const opens = [async () => file('s1', 'a.xlsx'), second]
      const at = await saving(
        world,
        [],
        chats,
        {},
        {
          selectWorkbook: () => opens.shift()!(),
        },
      )
      await at.act('open')
      await at.app.hand('asked in A')
      await at.act('open')
      await at.answered()
      expect(at.saved).toEqual(['chat-a: asked in A', 'chat-a: reply'])
    }),
  )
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
