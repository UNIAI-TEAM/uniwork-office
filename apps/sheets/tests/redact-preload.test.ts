/** What the main process and the page tell each other about the hidden cells gets through the preload. */
import { beforeAll, describe, expect, it, vi } from 'vitest'

const bridge = vi.hoisted(() => ({
  api: undefined as Record<string, (input: unknown) => Promise<unknown>> | undefined,
  invoke: vi.fn(async (_channel: string, _input: unknown): Promise<unknown> => undefined),
}))
vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (name: string, value: unknown) => {
      if (name === 'desktopApi') bridge.api = value as typeof bridge.api
    },
  },
  ipcRenderer: {
    invoke: bridge.invoke,
    on: () => undefined,
    send: () => undefined,
    removeListener: () => undefined,
  },
  webUtils: { getPathForFile: () => '' },
}))
vi.mock('@genoffice/electron-utils/drop-open', () => ({ installDropOpenBridge: () => undefined }))

const sessionId = '3f2b8c1e-5d4a-4e6b-9a7c-1b2d3e4f5a6b'
const mark = { startRow: 3, endRow: 4, startColumn: 0, endColumn: 0, label: 'phone' }
const states = [{ sheetName: 'Data', marks: [mark] }]

beforeAll(async () => void (await import('../src/preload/index')))

describe('the hidden cells through the preload', () => {
  const read = (answer: unknown) => {
    bridge.invoke.mockResolvedValueOnce(answer)
    return bridge.api!.readWorkbookRedactions!({ sessionId })
  }

  it.each([
    { status: 'absent' },
    { status: 'ok', states, source: 'part' },
    { status: 'places-unknown', states },
    { status: 'places-unknown', states: [] },
    { status: 'unreadable', error: 'busy' },
  ])('the page gets the answer $status', async (answer) => {
    await expect(read(answer)).resolves.toEqual(answer)
  })

  it.each([
    { status: 'places-unknown' },
    { status: 'places-unknown', states: [{ sheetName: 'Data', marks: [{ ...mark, label: '' }] }] },
    { status: 'other', states },
  ])('an odd answer is refused', async (answer) => {
    await expect(read(answer)).rejects.toThrow('Invalid redaction response')
  })

  it('a save can say that the places are not known', async () => {
    const lists =
      'edits structuralOps chartEdits visualEdits visualAdditions tableAdditions pivotAdditions sheetOps sheetOrder filterStates hyperlinkEdits cfStates dvStates pageSetupStates noteStates pivotCacheRefreshPaths pivotRefreshUpdates sheetProtections protectedRangeStates'
    const save = (redactionStates: unknown) => {
      bridge.invoke.mockClear()
      bridge.invoke.mockResolvedValueOnce({ canceled: true })
      return bridge.api!.saveWorkbookEdits!({
        ...Object.fromEntries(lists.split(' ').map((name) => [name, []])),
        ...{ sessionId, mode: 'save', definedNamesState: null, themeState: null },
        ...{ workbookProtectionState: null, forceWrite: true, redactionStates },
      })
    }
    for (const sent of [{ placesUnknown: states }, { placesUnknown: [] }, states, null]) {
      await save(sent)
      expect(bridge.invoke.mock.calls[0]![1]).toMatchObject({ redactionStates: sent })
    }
    await expect(save({ placesUnknown: [{ sheetName: 1 }] })).rejects.toThrow()
  })
})
