// @vitest-environment jsdom
// Through the real Sheets App: the page breaks of a view-only workbook, and the words left in the
// Ask box while a save swaps the session.
import { act } from 'react'
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { mountApp } from './helpers/mounted-app'
import { heldSettle } from '../../../packages/ui/tests/helpers/held-question-journey'

/** what App last handed the shell around the grid */
const shell = vi.hoisted(() => ({
  draft: undefined as unknown as { current: string },
  command: undefined as unknown as (command: string) => void,
}))
/** the drag callback of the last page-break overlay App installed */
const preview = vi.hoisted(() => ({
  installs: 0,
  onBreaksChange: undefined as
    ((patch: { rowBreaks: number[] }, removed: boolean) => void) | undefined,
}))

vi.hoisted(() => {
  Object.assign(globalThis, { Path2D: class {} })
})
vi.mock('../src/renderer/cell-edit-commit', () => ({ cellEditorInPlace: () => null }))
vi.mock('../src/renderer/create-univer', async () => {
  const { anything } = await import('./helpers/anything')
  return { createUniver: () => ({ univer: anything(), univerAPI: anything() }) }
})
vi.mock('../src/renderer/formula-settle', async (original) => ({
  ...(await original<typeof import('../src/renderer/formula-settle')>()),
  lastEditsCalculated: async () => {},
}))
vi.mock('../src/renderer/cell-font-fallback', async (original) => ({
  ...(await original<typeof import('../src/renderer/cell-font-fallback')>()),
  untilCellFontsLoaded: async () => {},
}))
vi.mock('../src/renderer/ExcelShell', async (original) => {
  const real = await original<typeof import('../src/renderer/ExcelShell')>()
  const { createElement } = await import('react')
  return {
    ...real,
    ExcelShell: (props: Parameters<typeof real.ExcelShell>[0]) => {
      shell.draft = props.aiAskDraft
      shell.command = props.onCommand
      return createElement(real.ExcelShell, props)
    },
  }
})
vi.mock('../src/renderer/page-break-preview', async (original) => ({
  ...(await original<typeof import('../src/renderer/page-break-preview')>()),
  effectivePageBreaks: () => ({ rowBreaks: [], colBreaks: [] }),
  installPageBreakPreview: (...args: unknown[]) => {
    preview.installs += 1
    preview.onBreaksChange = args[6] as typeof preview.onBreaksChange
    return []
  },
}))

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
vi.setConfig({ testTimeout: 30_000 })

const workbook = (sessionId: string, path: string, readOnly = false) => ({
  sessionId,
  path,
  name: path.slice(3),
  sha256: sessionId,
  fileBytes: 1,
  sheets: [],
  visuals: [],
  definedNames: [],
  restoredFromRecovery: true,
  readOnly,
})

async function sheets(api: Record<string, unknown>) {
  let menu!: (action: string) => void
  const app = await mountApp({
    onMenuAction: (handler: typeof menu) => {
      menu = handler
      return () => {}
    },
    readWorkbookRedactions: async () => ({ status: 'ok', states: [] }),
    ...api,
  })
  onTestFinished(app.unmount)
  await heldSettle()
  return {
    menu: async (action: string) => {
      await act(async () => menu(action))
      await heldSettle()
    },
    command: async (command: string) => {
      await act(async () => shell.command(command))
      await heldSettle()
    },
  }
}

describe('page breaks of a view-only workbook', () => {
  it('cannot be dragged', async () => {
    preview.installs = 0
    const app = await sheets({ selectWorkbook: async () => workbook('s1', 'C:\\a.xlsx', true) })
    await app.menu('open')
    await app.command('toggle-page-break-preview')
    expect(preview.installs).toBe(1)
    expect(preview.onBreaksChange).toBeUndefined()
  })

  it('can be dragged when the workbook may be edited', async () => {
    preview.installs = 0
    const app = await sheets({ selectWorkbook: async () => workbook('s1', 'C:\\a.xlsx') })
    await app.menu('open')
    await app.command('toggle-page-break-preview')
    expect(preview.installs).toBe(1)
    expect(preview.onBreaksChange).toBeDefined()
  })
})

describe('the words left in the Ask box', () => {
  const saved = async (path: string) => {
    const app = await sheets({
      selectWorkbook: async () => workbook('s1', 'C:\\a.xlsx'),
      saveWorkbookEdits: async () => ({ canceled: false, file: workbook('s2', path) }),
      // a web frame: every path is a document of its own
      mindKey: (at: string) => at,
    })
    await app.menu('open')
    shell.draft.current = 'half a question'
    await app.menu('save')
    return app
  }

  it('stay when a save swaps the session of the same document', async () => {
    await saved('C:\\a.xlsx')
    expect(shell.draft.current).toBe('half a question')
  })

  it('go when the save made another document', async () => {
    await saved('C:\\b.xlsx')
    expect(shell.draft.current).toBe('')
  })
})
