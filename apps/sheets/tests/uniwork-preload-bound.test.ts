/**
 * UniWork seam (sheets): the preload rebuilds every WorkbookFile field by field,
 * so a flag it does not name never reaches the renderer. `uniworkBound` is what
 * makes an explicit Save of a clean bound workbook write (the chip's Retry), and
 * it has to survive both the open result and the post-save result the renderer
 * reopens from.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

const SESSION = '3f2b8c1e-5d4a-4e6b-9a7c-1b2d3e4f5a6b'

const bridge = vi.hoisted(() => ({
  api: undefined as Record<string, (...args: unknown[]) => Promise<unknown>> | undefined,
  reply: undefined as unknown,
}))

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (name: string, value: unknown) => {
      if (name === 'desktopApi') bridge.api = value as typeof bridge.api
    },
  },
  ipcRenderer: {
    invoke: async () => bridge.reply,
    on: () => undefined,
    send: () => undefined,
    removeListener: () => undefined,
  },
  webUtils: { getPathForFile: () => '' },
}))
vi.mock('@genoffice/electron-utils/drop-open', () => ({ installDropOpenBridge: () => undefined }))

function wireFile(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    sessionId: SESSION,
    name: 'budget.xlsx',
    path: 'C:/Users/u/UniWork/budget.xlsx',
    sha256: 'a'.repeat(64),
    fileBytes: 1024,
    entryCount: 1,
    sheets: [
      {
        id: 'sheet-1',
        name: 'Sheet1',
        rowCount: 10,
        columnCount: 5,
        columnWidths: [],
        hidden: false,
        tabColor: null,
        showGridLines: true,
        tables: [],
        comments: [],
        pivotRanges: [],
      },
    ],
    styles: [],
    dxfStyles: [],
    visuals: [],
    definedNames: [],
    readOnly: false,
    ...extra,
  }
}

function saveRequest(): Record<string, unknown> {
  return {
    sessionId: SESSION,
    mode: 'save',
    forceWrite: true,
    origin: 'user',
    edits: [],
    structuralOps: [],
    chartEdits: [],
    visualEdits: [],
    visualAdditions: [],
    tableAdditions: [],
    pivotAdditions: [],
    sheetOps: [],
    sheetOrder: [],
    filterStates: [],
    hyperlinkEdits: [],
    cfStates: [],
    dvStates: [],
    pageSetupStates: [],
    noteStates: [],
    pivotCacheRefreshPaths: [],
    pivotRefreshUpdates: [],
    sheetProtections: [],
    definedNamesState: null,
    themeState: null,
    workbookProtectionState: null,
    protectedRangeStates: [],
    redactionStates: [],
  }
}

function call(method: string, ...args: unknown[]): Promise<unknown> {
  const fn = bridge.api?.[method]
  if (!fn) throw new Error(`desktopApi.${method} is not exposed`)
  return fn(...args)
}

beforeAll(async () => {
  await import('../src/preload/index')
})

describe('preload keeps uniworkBound on a workbook file', () => {
  it('open result of a bound workbook', async () => {
    bridge.reply = wireFile({ uniworkBound: true })
    const file = (await call('reopenWorkbook', 'C:/Users/u/UniWork/budget.xlsx')) as {
      uniworkBound?: boolean
    }
    expect(file.uniworkBound).toBe(true)
  })

  it('save result of a bound workbook (the file the renderer reopens from)', async () => {
    bridge.reply = { canceled: false, touchedEntries: [], file: wireFile({ uniworkBound: true }) }
    const result = (await call('saveWorkbookEdits', saveRequest())) as {
      file: { uniworkBound?: boolean }
    }
    expect(result.file.uniworkBound).toBe(true)
  })

  it('a file that is written and could not be opened again says why', async () => {
    const reply = { canceled: false, sessionKept: true, touchedEntries: [] }
    bridge.reply = { ...reply, notReopened: 'engine gone' }
    await expect(call('saveWorkbookEdits', saveRequest())).resolves.toMatchObject({
      sessionKept: true,
      notReopened: 'engine gone',
    })
    bridge.reply = { ...reply, notReopened: 1 }
    await expect(call('saveWorkbookEdits', saveRequest())).rejects.toThrow('Invalid')
  })

  it('an unbound workbook stays unflagged', async () => {
    bridge.reply = wireFile({})
    const file = (await call('reopenWorkbook', 'C:/Users/u/Desktop/copy.xlsx')) as object
    expect('uniworkBound' in file).toBe(false)
  })

  it('rejects a non-boolean flag', async () => {
    bridge.reply = wireFile({ uniworkBound: 'yes' })
    await expect(call('reopenWorkbook', 'C:/Users/u/UniWork/budget.xlsx')).rejects.toThrow(
      'Invalid workbook response.',
    )
  })
})

describe('preload keeps passwordProtected on a workbook file', () => {
  it('open result of an encrypted workbook (Change Password, save guards)', async () => {
    bridge.reply = wireFile({ passwordProtected: true })
    const file = (await call('openEncryptedWorkbook', 'C:/Users/u/Desktop/secret.xlsx', 'pw')) as {
      passwordProtected?: boolean
    }
    expect(file.passwordProtected).toBe(true)
  })

  it('save result of an encrypted workbook (the file the renderer reopens from)', async () => {
    bridge.reply = {
      canceled: false,
      touchedEntries: [],
      file: wireFile({ passwordProtected: true }),
    }
    const result = (await call('saveWorkbookEdits', saveRequest())) as {
      file: { passwordProtected?: boolean }
    }
    expect(result.file.passwordProtected).toBe(true)
  })

  it('a plain workbook reports false and an old sidecar stays unflagged', async () => {
    bridge.reply = wireFile({ passwordProtected: false })
    const plain = (await call('reopenWorkbook', 'C:/Users/u/Desktop/copy.xlsx')) as {
      passwordProtected?: boolean
    }
    expect(plain.passwordProtected).toBe(false)
    bridge.reply = wireFile({})
    const legacy = (await call('reopenWorkbook', 'C:/Users/u/Desktop/copy.xlsx')) as object
    expect('passwordProtected' in legacy).toBe(false)
  })

  it('rejects a non-boolean flag', async () => {
    bridge.reply = wireFile({ passwordProtected: 'yes' })
    await expect(call('reopenWorkbook', 'C:/Users/u/Desktop/copy.xlsx')).rejects.toThrow(
      'Invalid workbook response.',
    )
  })
})

describe('preload answers what the main process said about the binding', () => {
  it.each([null, undefined, {}, { bound: 'yes', readOnly: false }])(
    'says nothing when the answer is %o, never "not bound"',
    async (reply) => {
      bridge.reply = reply
      await expect(call('uniworkState')).resolves.toBeNull()
    },
  )

  it("keeps the document's organization", async () => {
    const answer = { bound: true, readOnly: false, orgId: 'org-2', orgName: 'Org Two' }
    bridge.reply = { ...answer, extra: 'dropped' }
    await expect(call('uniworkState')).resolves.toStrictEqual(answer)
    // a view-only source: no document, so no organization of its own
    bridge.reply = { bound: true, readOnly: true, orgId: null }
    await expect(call('uniworkState')).resolves.toStrictEqual(bridge.reply)
    bridge.reply = { bound: false, readOnly: true, orgId: 7 }
    await expect(call('uniworkState')).resolves.toStrictEqual({ bound: false, readOnly: true })
  })
})

it('keeps a false formula result distinct from the text FALSE across the preload', async () => {
  const text = { sheetId: 'sheet-1', row: 0, column: 0, formatted: 'FALSE', isFormula: true }
  const cells = [text, { ...text, column: 1, boolean: false }]
  bridge.reply = { cells }
  await expect(
    call('recalcWorkbook', {
      sessionId: SESSION,
      edits: [],
      reads: [
        { sheetId: 'sheet-1', range: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 1 } },
      ],
    }),
  ).resolves.toStrictEqual({ cells })
})

describe('preload save request guard', () => {
  it('accepts a save whose only change is a picture embedded in a cell', async () => {
    bridge.reply = { canceled: false, touchedEntries: [], file: wireFile({}) }
    const { forceWrite: _forceWrite, ...request } = saveRequest()
    await expect(call('saveWorkbookEdits', request)).rejects.toThrow('no changes to save')
    const withImage = {
      ...request,
      cellImageAdditions: [
        {
          sheetId: 'sheet-1',
          row: 1,
          column: 1,
          mediaType: 'image/png',
          base64: 'AAAA',
        },
      ],
    }
    await expect(call('saveWorkbookEdits', withImage)).resolves.toBeDefined()
  })

  it('caps the cell pictures of one save at 50', async () => {
    const request = {
      ...saveRequest(),
      cellImageAdditions: Array.from({ length: 51 }, () => ({})),
    }
    await expect(call('saveWorkbookEdits', request)).rejects.toThrow('cell images')
  })
})
