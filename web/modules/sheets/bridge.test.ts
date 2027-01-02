// @vitest-environment jsdom
// UNI-1016: the Sheets web bridge over a fake engine transport and the mocked protocol port.
import JSZip from 'jszip'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  REDACTION_PART_PATH,
  applyRedactionNameMirror,
} from '../../../packages/xlsx-gateway/src/gateway/xlsx-redaction'
import type {
  DesktopApi,
  WorkbookFile,
  WorkbookSaveRequest,
} from '../../../apps/sheets/src/shared/desktop-api'
import { isUniworkViewOnly } from '../../../apps/sheets/src/renderer/ai/view-only-skill'
import { createMockPort, protocolError, type MockPort } from '../../docs/bridge/testing/mock-port'
import { installModuleBridge } from '../../docs/bridge/module-bridge'
import { createSheetsWebApi, pathFor, withExt } from './bridge'
import { sheetsHostGrants, sheetsWebCapabilities } from './capabilities'
import {
  ENGINE_UNAVAILABLE,
  EngineUnavailableError,
  isEngineUnavailable,
  type EngineOpenInput,
  type SheetsEngineTransport,
} from './engine/transport'
import { createUnavailableTransport } from './engine/unavailable'
import type { AskFn } from './notice'
import { runConflictDialog, type ConflictIo, type ConflictOutcome } from '../shared/conflict-dialog'
import {
  DRAFTS_DB,
  DRAFTS_STORE,
  createDraftRecovery,
  createIdbDraftStore,
  decryptDraft,
  type DraftChoice,
  type DraftRecord,
  type DraftRecovery,
} from '../../docs/bridge/draft-recovery'
import { webLanguage } from '../../docs/bridge/browser'
import { webText } from '../shared/i18n/strings-web'
import { createFakeIdb } from '../../docs/bridge/testing/fake-idb'
import { frameDocVersion } from '../shared/comments/doc-version'
import { AI_RUN_IDLE_GRACE_MS, frameAiRun } from '../shared/ai-run'

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

const enc = (s: string) => new TextEncoder().encode(s)
const dec = (b: ArrayBuffer | Uint8Array | undefined) =>
  b ? new TextDecoder().decode(b instanceof Uint8Array ? b : new Uint8Array(b)) : ''

/** an in-memory engine: a session holds the bytes it was opened from; a save appends the edits */
function fakeTransport(features: Partial<SheetsEngineTransport['features']> = {}) {
  let next = 0
  const sessions = new Map<string, string>()
  const opened: EngineOpenInput[] = []
  const serialized: WorkbookSaveRequest[] = []
  const uuid = () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`
  const workbook = (sessionId: string, name: string): WorkbookFile =>
    ({
      sessionId,
      name,
      sheets: [{ id: 'sheet-1', name: 'Sheet1' }],
      readOnly: false,
    }) as unknown as WorkbookFile
  const transport: SheetsEngineTransport = {
    kind: 'wasm',
    features: { xlsImport: false, pivotRefresh: false, recalcFallback: false, ...features },
    async open(input) {
      opened.push(input)
      const id = uuid()
      sessions.set(id, dec(input.data))
      return workbook(id, input.name)
    },
    readRange: vi.fn(async () => ({ cells: [], rows: [] }) as never),
    readFormulaCells: vi.fn(async () => ({ cells: [] }) as never),
    filterRows: vi.fn(async () => ({ ready: false })),
    readMedia: vi.fn(async () => ({ mediaType: 'image/png', base64: 'AA==' })),
    readWorkbookQueries: async () => [],
    readPivotDefinition: vi.fn(async () => ({}) as never),
    readSlicerState: vi.fn(async () => []),
    recalc: vi.fn(async () => ({ cells: [] })),
    async serialize(request) {
      serialized.push(request)
      const base = sessions.get(request.sessionId)
      if (base === undefined) throw new Error('unknown session')
      const edits = request.edits.map((e) => `${e.row}:${e.column}=${String(e.value)}`).join(',')
      return { data: enc(`${base}|${edits}`).buffer, touchedEntries: ['xl/worksheets/sheet1.xml'] }
    },
    async replaceSession(input) {
      sessions.delete(input.sessionId)
      return transport.open(input)
    },
    close: vi.fn(async (sessionId: string) => {
      sessions.delete(sessionId)
    }),
  }
  return { transport, opened, serialized, sessions }
}

function saveRequest(
  sessionId: string,
  edits: Array<[number, number, number | string]>,
  mode: 'save' | 'save-as' = 'save',
) {
  return {
    sessionId,
    mode,
    edits: edits.map(([row, column, value]) => ({
      sheetId: 'sheet-1',
      row,
      column,
      value,
      writeValue: true,
    })),
  } as unknown as WorkbookSaveRequest
}

const ALL_GRANTS = { save: true, saveAs: true, filePick: true, print: true, exportPdf: true }

function setup(
  opts: {
    grants?: Record<string, boolean>
    ask?: AskFn
    conflict?: (io: ConflictIo) => Promise<ConflictOutcome>
    transport?: SheetsEngineTransport
    features?: Partial<SheetsEngineTransport['features']>
    drafts?: (host: import('../../docs/bridge/draft-recovery').DraftHost) => DraftRecovery
    /** the revision the handshake open reports (G5-03w: an event must be newer than it) */
    revision?: string
    /** SIZE-F1: `init.limits` the host advertises for the session */
    limits?: { max_bytes: number; warn_ratio: number }
    /** the bytes the host serves for Budget.xlsx (default: a tiny text stand-in) */
    fileBytes?: Uint8Array
  } = {},
) {
  const mock = createMockPort({ documentId: 'pending' })
  const file = mock.seed('Budget.xlsx', opts.fileBytes ?? enc('v1'))
  const fake = fakeTransport(opts.features)
  const transport = opts.transport ?? fake.transport
  const print = vi.fn(async () => ({ ok: true }))
  const download = vi.fn()
  const target: Record<string, unknown> = {}
  let api!: ReturnType<typeof createSheetsWebApi>
  const installed = installModuleBridge({
    module: 'sheets',
    frameCapabilities: ALL_GRANTS,
    capabilities: { defaults: sheetsWebCapabilities(transport), grants: sheetsHostGrants },
    client: mock.port,
    target,
    globals: {
      desktopApi: (ctx) => {
        api = createSheetsWebApi(ctx.client, {
          transport,
          capabilities: ctx.capabilities,
          ask: opts.ask ?? (async (o) => o.cancelId),
          conflict: opts.conflict ?? (async () => ({ kind: 'cancelled' })),
          print,
          download,
          locale: () => 'en',
          editorStartMs: 200,
          saveTimeoutMs: 500,
          ...(opts.drafts ? { drafts: opts.drafts } : {}),
        })
        return api.desktopApi
      },
    },
  })
  const desktop = target.desktopApi as typeof api.desktopApi
  return {
    mock,
    file,
    fake,
    transport,
    api,
    desktop,
    caps: installed.capabilities,
    print,
    download,
    async boot(): Promise<WorkbookFile> {
      mock.init({
        ...(opts.limits ? { limits: opts.limits } : {}),
        documentId: file.fileId,
        capabilities: opts.grants ?? ALL_GRANTS,
        ...(opts.revision !== undefined
          ? {
              open: {
                ...mock.openPayload(file.fileId),
                file: { ...file, revision: opts.revision },
              },
            }
          : {}),
      })
      await flush()
      expect(await desktop.hasQueuedWorkbook()).toBe(true)
      const wb = await desktop.selectWorkbook()
      expect(wb).not.toBeNull()
      return wb!
    },
  }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('capabilities', () => {
  it('web defaults: AI, autosave and the C11 sidecar-only keys are off; the recovery tick is on', () => {
    const caps = sheetsWebCapabilities(fakeTransport().transport)
    // the renderer's 30 s recovery tick feeds draft recovery (C18), never a save
    expect(caps.recoveryCopy).toBe(true)
    for (const key of [
      'ai',
      'autoSave',
      'screenshot',
      'recalcFallback',
      'mergeWorkbooks',
      // the open password is a desktop (Electron main) feature
      'workbookPassword',
      'save',
      'saveAs',
      'open',
      'recents',
    ] as const)
      expect(caps[key], key).toBe(false)
    expect(caps.xlsxEngine).toBe(true)
    expect(caps.exportCsv).toBe(true)
  })

  it('the engine stub turns the whole workbook surface off', () => {
    const caps = sheetsWebCapabilities(createUnavailableTransport())
    expect(caps.xlsxEngine).toBe(false)
    expect(caps.xlsImport).toBe(false)
    expect(caps.pivotRefresh).toBe(false)
  })

  it('recalc fallback stays hidden even when the engine supports it (C11)', () => {
    const caps = sheetsWebCapabilities(
      fakeTransport({ recalcFallback: true, pivotRefresh: true, xlsImport: true }).transport,
    )
    expect(caps.recalcFallback).toBe(false)
    expect(caps.mergeWorkbooks).toBe(false)
    expect(caps.pivotRefresh).toBe(true)
    expect(caps.xlsImport).toBe(true)
  })

  it('host grants switch open / recents / save / saveAs on (AI family: ./ai.test.ts)', () => {
    expect(sheetsHostGrants(undefined)).toMatchObject({
      open: false,
      recents: false,
      save: false,
      saveAs: false,
    })
    expect(
      sheetsHostGrants({ filePick: true, save: true, saveAs: true, recents: true }),
    ).toMatchObject({ open: true, recents: true, save: true, saveAs: true })
  })
})

describe('the document’s Mind', () => {
  it('is given to the document the frame was opened for, never to another one', async () => {
    const t = setup()
    Object.assign(t.mock.port, { getToken: async () => 't', refreshToken: async () => 't' })
    t.mock.init({
      documentId: t.file.fileId,
      apiBase: '/api',
      capabilities: { ...ALL_GRANTS, mindDocument: true },
    })
    await flush()

    expect(await t.desktop.mindHost!(undefined)).not.toBeNull()
    expect(await t.desktop.mindHost!(pathFor(t.file))).not.toBeNull()
    expect(await t.desktop.mindHost!(pathFor({ fileId: 'other', name: 'Copy.xlsx' }))).toBeNull()
    expect(t.desktop.mindKey!(pathFor({ ...t.file, name: 'Renamed.xlsx' }))).toBe(t.file.fileId)
  })

  it('counts a Mind turn as an AI run of the frame, which the new-version reload waits for', () => {
    vi.useFakeTimers()
    const t = setup()
    t.desktop.mindRun!(true, () => {})
    expect(frameAiRun.running()).toBe(true)
    t.desktop.mindRun!(false)
    vi.advanceTimersByTime(AI_RUN_IDLE_GRACE_MS)
    expect(frameAiRun.running()).toBe(false)
    vi.useRealTimers()
  })
})

describe('open', () => {
  it('boot: the host document bytes reach the engine; the renderer gets a bridge path', async () => {
    const t = setup()
    const wb = await t.boot()
    expect(t.fake.opened).toHaveLength(1)
    expect(dec(t.fake.opened[0]!.data)).toBe('v1')
    expect(t.fake.opened[0]!.name).toBe('Budget.xlsx')
    expect(wb.path).toBe(pathFor(t.file))
    expect(wb.readOnly).toBe(false)
    expect(t.mock.calls.filter((c) => c.type === 'api.open')).toHaveLength(1)
    // nothing more queued: File > Open goes to the host picker
    expect(t.api.state.currentFileId()).toBe(t.file.fileId)
  })

  it('init.open bytes are used without another api.open round trip', async () => {
    const t = setup()
    t.mock.init({
      documentId: t.file.fileId,
      capabilities: ALL_GRANTS,
      open: t.mock.openPayload(t.file.fileId),
    })
    await flush()
    await t.desktop.selectWorkbook()
    expect(t.mock.calls.filter((c) => c.type === 'api.open')).toHaveLength(0)
  })

  it('File > Open uses file.pick with the xlsx types (xls only when the engine converts)', async () => {
    const t = setup()
    await t.boot()
    const wb = await t.desktop.selectWorkbook()
    expect(wb).not.toBeNull()
    const pick = t.mock.calls.find((c) => c.type === 'file.pick')
    expect(pick?.payload).toEqual({ purpose: 'open', accept: ['xlsx', 'xlsm'] })
  })

  it('without the filePick grant File > Open does nothing', async () => {
    const t = setup({ grants: { save: true } })
    await t.boot()
    expect(await t.desktop.selectWorkbook()).toBeNull()
    expect(t.mock.calls.some((c) => c.type === 'file.pick')).toBe(false)
  })

  it('a view-only frame (no save grant) never reports dirty, whatever the renderer counts', async () => {
    const t = setup({ grants: { open: true } })
    await t.boot()
    t.desktop.notifyPendingEdits(1)
    t.desktop.notifyPendingEdits(3)
    expect(t.mock.dirty.some((d) => d === true)).toBe(false)
    expect(await t.mock.host['doc.closeCheck']({})).toEqual({ dirty: false, autoSave: false })
  })

  it('a host `open` request queues the document and drives the renderer open action', async () => {
    const t = setup()
    await t.boot()
    const other = t.mock.seed('Other.xlsx', enc('other'))
    const actions: string[] = []
    t.desktop.onMenuAction((a) => actions.push(a))
    const res = await t.mock.host.open(t.mock.openPayload(other.fileId))
    expect(res).toEqual({ opened: true, title: 'Other.xlsx' })
    expect(actions).toEqual(['open'])
    const wb = await t.desktop.selectWorkbook()
    expect(wb?.name).toBe('Other.xlsx')
    expect(dec(t.fake.opened.at(-1)!.data)).toBe('other')
  })
})

describe('save', () => {
  it('open -> edit -> save: the engine bytes reach api.save with the etag, never `auto`', async () => {
    const t = setup()
    const wb = await t.boot()
    t.desktop.notifyPendingEdits(2)
    expect(t.mock.dirty.at(-1)).toBe(true)
    const result = await t.desktop.saveWorkbookEdits(
      saveRequest(wb.sessionId, [
        [0, 0, 42],
        [1, 2, 7],
      ]),
    )
    expect(t.fake.serialized).toHaveLength(1)
    const save = t.mock.calls.find((c) => c.type === 'api.save')!
    const payload = save.payload as {
      fileId: string
      data: ArrayBuffer
      etag?: string
      auto?: boolean
    }
    expect(payload.fileId).toBe(t.file.fileId)
    expect(payload.etag).toBe(t.file.etag)
    expect('auto' in payload).toBe(false)
    expect(dec(t.mock.bytesOf(t.file.fileId))).toBe('v1|0:0=42,1:2=7')
    // the session swapped onto the saved bytes
    expect(result.canceled).toBe(false)
    if (result.canceled || 'sessionKept' in result) return
    expect(result.file.sessionId).not.toBe(wb.sessionId)
    expect(result.touchedEntries).toEqual(['xl/worksheets/sheet1.xml'])
    expect(t.fake.sessions.get(result.file.sessionId)).toBe('v1|0:0=42,1:2=7')
    expect(t.fake.sessions.has(wb.sessionId)).toBe(false)
    expect(t.mock.saved).toHaveLength(1)
    expect(t.mock.saved[0]!.initiatedByFrame).toBe(true)
    expect(t.mock.dirty.at(-1)).toBe(false)
    // the next save uses the new etag (no false conflict)
    await t.desktop.saveWorkbookEdits(saveRequest(result.file.sessionId, [[3, 3, 1]]))
    expect(dec(t.mock.bytesOf(t.file.fileId))).toBe('v1|0:0=42,1:2=7|3:3=1')
  })

  it('large edit sets arrive through the chunked transfer and are spliced back in', async () => {
    const t = setup()
    const wb = await t.boot()
    const transferId = '11111111-1111-4111-8111-111111111111'
    await t.desktop.beginSaveEditsTransfer({ sessionId: wb.sessionId, transferId, total: 2 })
    const edits = saveRequest(wb.sessionId, [
      [5, 0, 1],
      [6, 0, 2],
    ]).edits
    await t.desktop.sendSaveEditsChunk({
      sessionId: wb.sessionId,
      transferId,
      seq: 0,
      editsJson: JSON.stringify(edits),
    })
    await t.desktop.saveWorkbookEdits({
      ...saveRequest(wb.sessionId, []),
      editsTransferId: transferId,
    })
    expect(t.fake.serialized[0]!.edits).toHaveLength(2)
    expect('editsTransferId' in t.fake.serialized[0]!).toBe(false)
    expect(dec(t.mock.bytesOf(t.file.fileId))).toBe('v1|5:0=1,6:0=2')
  })

  it.each(['incomplete', 'out of order'] as const)(
    'never saves an %s batch of edits',
    async (fault) => {
      const t = setup()
      const wb = await t.boot()
      const transfer = {
        sessionId: wb.sessionId,
        transferId: '11111111-1111-4111-8111-111111111111',
      }
      await t.desktop.beginSaveEditsTransfer({ ...transfer, total: 2 })
      const chunk = {
        ...transfer,
        editsJson: JSON.stringify(saveRequest(wb.sessionId, [[0, 0, 88]]).edits),
      }
      if (fault === 'out of order') {
        await expect(t.desktop.sendSaveEditsChunk({ ...chunk, seq: 1 })).rejects.toThrow(/order/)
      } else {
        await t.desktop.sendSaveEditsChunk({ ...chunk, seq: 0 })
      }
      await expect(
        t.desktop.saveWorkbookEdits({
          ...saveRequest(wb.sessionId, []),
          editsTransferId: transfer.transferId,
        }),
      ).rejects.toThrow(/transfer/i)
      expect(t.fake.serialized).toEqual([])
      expect(dec(t.mock.bytesOf(t.file.fileId))).toBe('v1')
    },
  )

  it('save as: api.saveAs with an .xlsx name and the source file; a cancelled dialog is a cancel', async () => {
    const t = setup()
    const wb = await t.boot()
    const result = await t.desktop.saveWorkbookEdits(
      saveRequest(wb.sessionId, [[0, 0, 1]], 'save-as'),
    )
    const call = t.mock.calls.find((c) => c.type === 'api.saveAs')!
    expect(call.payload).toMatchObject({ name: 'Budget.xlsx', sourceFileId: t.file.fileId })
    expect(result.canceled).toBe(false)
    if (!result.canceled && 'file' in result)
      expect(result.file.path).toMatch(/^uniwork:\/\/files\/f2\/Budget\.xlsx$/)

    t.mock.override('api.saveAs', () => Promise.reject(protocolError('cancelled')))
    const after = (result as { file: WorkbookFile }).file
    expect(await t.desktop.saveWorkbookEdits(saveRequest(after.sessionId, [], 'save-as'))).toEqual({
      canceled: true,
    })
  })

  it('a host `save` request runs the renderer save flow and answers with the saved file', async () => {
    const t = setup()
    const wb = await t.boot()
    let session = wb.sessionId
    t.desktop.onCloseSaveRequest(() => {
      void t.desktop.saveWorkbookEdits(saveRequest(session, [[0, 0, 9]])).then((r) => {
        if (!r.canceled && 'file' in r) session = r.file.sessionId
        t.desktop.reportCloseSaveResult(true)
      })
    })
    const res = await t.mock.host.save({ reason: 'user' })
    expect(res).toMatchObject({ ok: true, file: { fileId: t.file.fileId } })
    expect(t.mock.saved[0]!.initiatedByFrame).toBe(false)
  })

  it('a host `saveAs` request names the copy', async () => {
    const t = setup()
    const wb = await t.boot()
    // unsubscribed below: the document keydown listener of every bridge outlives its test, so a
    // later Ctrl+Shift+S would reach this handler with a session that no longer exists
    const off = t.desktop.onMenuAction((action) => {
      if (action === 'save-as')
        void t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [], 'save-as'))
    })
    const res = await t.mock.host.saveAs({ name: 'Copy.xlsx' })
    off()
    expect(res).toMatchObject({ ok: true, file: { name: 'Copy.xlsx' } })
  })

  it('a host-declined in-place save (api.save "cancelled") ends as a cancel, not an error', async () => {
    const t = setup()
    const wb = await t.boot()
    t.desktop.notifyPendingEdits(1)
    // SAVE-01 (UNI-1909): the host declines the frame's own save to open its name
    // dialog — resolves quietly like the cancelled Save As dialog (a throw is what
    // the editor turns into its error toast)
    t.mock.override('api.save', () => ({
      ok: false,
      error: { code: 'cancelled', message: 'cancelled', retryable: false },
    }))
    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 5]])),
    ).resolves.toEqual({ canceled: true })
    expect(t.mock.dirty.at(-1)).toBe(true)
  })
})

describe('engine crash and failed session swap', () => {
  it('an engine crash during a save keeps the edits saveable under the same session id (RF 2)', async () => {
    const fake = fakeTransport()
    const crashes = { left: 1 }
    const inner = fake.transport.serialize
    // what createWasmTransport does after a trap: the call fails once, the session is reopened
    // from its retained bytes under the same renderer-facing id, the next call works
    const transport: SheetsEngineTransport = {
      ...fake.transport,
      async serialize(request) {
        if (crashes.left-- > 0) {
          throw Object.assign(new Error('engine_crashed: injected'), { code: 'engine_crashed' })
        }
        return inner(request)
      },
    }
    const t = setup({ transport })
    const wb = await t.boot()
    t.desktop.notifyPendingEdits(1)
    const edits = saveRequest(wb.sessionId, [[0, 0, 42]])
    await expect(t.desktop.saveWorkbookEdits(edits)).rejects.toThrow(/engine_crashed/)
    // nothing reached the host, the workbook is still dirty and its session is still valid
    expect(t.mock.calls.some((c) => c.type === 'api.save')).toBe(false)
    expect(t.mock.dirty.at(-1)).toBe(true)
    const retry = await t.desktop.saveWorkbookEdits(edits)
    expect(retry.canceled).toBe(false)
    expect(dec(t.mock.bytesOf(t.file.fileId))).toBe('v1|0:0=42')
    expect(t.mock.dirty.at(-1)).toBe(false)
  })

  it('the host accepted the bytes but the engine cannot reopen them: dirty and drafts clear, the error surfaces (RF 8)', async () => {
    const fake = fakeTransport()
    const transport: SheetsEngineTransport = {
      ...fake.transport,
      replaceSession: vi.fn(async () => {
        throw new Error('out of memory')
      }),
    }
    const saved = vi.fn(async () => {})
    const t = setup({
      transport,
      drafts: () => ({
        opened: async () => {},
        saved,
        flush: async () => {},
        dispose: () => {},
      }),
    })
    const wb = await t.boot()
    t.desktop.notifyPendingEdits(1)
    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 9]])),
    ).rejects.toThrow(/out of memory/)
    // the version exists on the server
    expect(dec(t.mock.bytesOf(t.file.fileId))).toBe('v1|0:0=9')
    expect(t.mock.saved).toHaveLength(1)
    expect(t.mock.dirty.at(-1)).toBe(false)
    expect(saved).toHaveBeenCalledOnce()
  })
})

describe('save failures', () => {
  it('a network failure surfaces the localized sentence without the browser jargon', async () => {
    const t = setup()
    const wb = await t.boot()
    t.desktop.notifyPendingEdits(1)
    t.mock.override('api.save', () => ({
      ok: false,
      error: { code: 'network', message: 'Failed to fetch' },
    }))
    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 5]])),
    ).rejects.toThrow(/^Saving to UniWork failed\.$/)
    // a server-side failure adds the localized sentence of its status, never the raw status line
    t.mock.override('api.save', () => ({
      ok: false,
      error: { code: 'internal', message: 'Internal Server Error', status: 500 },
    }))
    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 5]])),
    ).rejects.toThrow(
      /^Saving to UniWork failed\. UniWork had a problem saving\. Try again in a moment\.$/,
    )
    expect(t.mock.dirty.at(-1)).toBe(true)
  })

  it.each([
    ['401', 'unauthorized', undefined],
    ['403', 'forbidden', undefined],
    ['403 (organisation)', 'forbidden', 'organization_suspended'],
    ['410', 'not_found', undefined],
  ] as const)(
    'a %s is the new-version bar alone: the save ends cancelled, so the editor raises no error toast',
    async (_label, code, apiCode) => {
      const t = setup()
      const wb = await t.boot()
      t.desktop.notifyPendingEdits(1)
      t.mock.override('api.save', () => ({
        ok: false,
        error: { code, message: 'nope', ...(apiCode ? { details: { apiCode } } : {}) },
      }))
      // resolves (no throw: a throw is what the editor turns into its toast)
      await expect(
        t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 5]])),
      ).resolves.toEqual({ canceled: true })
      expect(document.querySelector('.uw-remote-bar--error')).not.toBeNull()
      // the edits are still pending
      expect(t.mock.dirty.at(-1)).toBe(true)
    },
  )

  it('Save As answered 403 is the bar alone too', async () => {
    const t = setup()
    const wb = await t.boot()
    t.desktop.notifyPendingEdits(1)
    t.mock.override('api.saveAs', () => ({
      ok: false,
      error: { code: 'forbidden', message: 'nope' },
    }))
    await expect(
      t.desktop.saveWorkbookEdits({ ...saveRequest(wb.sessionId, [[0, 0, 5]]), mode: 'save-as' }),
    ).resolves.toEqual({ canceled: true })
    expect(document.querySelector('.uw-remote-bar--error')).not.toBeNull()
  })

  it('an error the bar does not own still throws for the editor to report', async () => {
    const t = setup()
    const wb = await t.boot()
    t.desktop.notifyPendingEdits(1)
    t.mock.override('api.save', () => ({
      ok: false,
      error: { code: 'internal', message: 'boom', status: 500 },
    }))
    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 5]])),
    ).rejects.toThrow(/Saving to UniWork failed/)
    expect(document.querySelector('.uw-remote-bar')).toBeNull()
  })
})

describe('save conflicts', () => {
  /** the conflict dialog choosing Overwrite (confirmed) */
  const overwrite = vi.fn(async (io: ConflictIo): Promise<ConflictOutcome> => {
    const res = await io.overwrite()
    return res.ok
      ? {
          kind: 'overwritten',
          ...(res.versionId ? { versionId: res.versionId } : {}),
          ...(res.file ? { file: res.file } : {}),
        }
      : { kind: 'failed', code: 'internal' }
  })
  /** the conflict dialog choosing Reload latest -> discard and reload */
  const reload = async (io: ConflictIo): Promise<ConflictOutcome> =>
    (await io.reload()) ? { kind: 'reloaded' } : { kind: 'cancelled' }

  it('Overwrite re-reads the head etag and saves again', async () => {
    const t = setup({ conflict: overwrite })
    const wb = await t.boot()
    t.mock.bumpRemote(t.file.fileId) // someone else saved
    const result = await t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]]))
    expect(result.canceled).toBe(false)
    expect(dec(t.mock.bytesOf(t.file.fileId))).toBe('v1|0:0=1')
    expect(t.mock.errors.some((e) => (e.error as { code?: string }).code === 'conflict')).toBe(true)
  })

  it('Reload latest cancels the save and reopens the newest version through the open action', async () => {
    const t = setup({ conflict: reload })
    const wb = await t.boot()
    t.mock.commit(t.file.fileId, enc('v2-remote'))
    const actions: string[] = []
    t.desktop.onMenuAction((a) => actions.push(a))
    const result = await t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]]))
    expect(result).toEqual({ canceled: true })
    expect(actions).toEqual(['open'])
    await t.desktop.selectWorkbook()
    expect(dec(t.fake.opened.at(-1)!.data)).toBe('v2-remote')
    expect(dec(t.mock.bytesOf(t.file.fileId))).toBe('v2-remote')
  })

  it('Cancel keeps the edits and fails the save with the localized reason', async () => {
    const t = setup()
    const wb = await t.boot()
    t.mock.bumpRemote(t.file.fileId)
    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]])),
    ).rejects.toThrow(/newer version/)
    expect(t.fake.sessions.has(wb.sessionId)).toBe(true)
  })

  function hostSaving(t: ReturnType<typeof setup>, wb: WorkbookFile) {
    t.desktop.onCloseSaveRequest(() => {
      void t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]])).then(
        () => t.desktop.reportCloseSaveResult(true),
        () => t.desktop.reportCloseSaveResult(false),
      )
    })
  }

  it('a host-initiated save opens the conflict dialog in the frame; Cancel answers cancelled', async () => {
    const conflict = vi.fn(async (): Promise<ConflictOutcome> => ({ kind: 'cancelled' }))
    const t = setup({ conflict })
    const wb = await t.boot()
    t.mock.bumpRemote(t.file.fileId)
    hostSaving(t, wb)
    const res = await t.mock.host.save({ reason: 'user' })
    expect(conflict).toHaveBeenCalledOnce()
    expect(res).toMatchObject({ ok: false, error: { code: 'cancelled' } })
    expect(t.mock.errors).toHaveLength(0)
  })

  it('a host-initiated save -> Overwrite answers ok with the new version', async () => {
    const t = setup({ conflict: overwrite })
    const wb = await t.boot()
    t.mock.bumpRemote(t.file.fileId)
    hostSaving(t, wb)
    expect(await t.mock.host.save({ reason: 'user' })).toMatchObject({ ok: true, versionId: 'v3' })
  })

  it('a host-initiated save -> Reload answers ok without a versionId', async () => {
    const t = setup({ conflict: reload })
    const wb = await t.boot()
    t.mock.bumpRemote(t.file.fileId)
    hostSaving(t, wb)
    const res = await t.mock.host.save({ reason: 'navigate' })
    expect(res).toMatchObject({ ok: true, file: { fileId: t.file.fileId, versionId: 'v2' } })
    expect(res).not.toHaveProperty('versionId')
  })

  it('a host-initiated save -> Overwrite failed with 403, closed: answers forbidden', async () => {
    const t = setup({ conflict: async () => ({ kind: 'failed', code: 'forbidden' }) })
    const wb = await t.boot()
    t.mock.bumpRemote(t.file.fileId)
    hostSaving(t, wb)
    expect(await t.mock.host.save({ reason: 'user' })).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    })
  })

  it('an Overwrite refused with 403 leaves the bar alone, the save ends cancelled', async () => {
    const t = setup({ conflict: async () => ({ kind: 'failed', code: 'forbidden' }) })
    const wb = await t.boot()
    t.desktop.notifyPendingEdits(1)
    t.mock.bumpRemote(t.file.fileId)
    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]])),
    ).resolves.toEqual({ canceled: true })
    expect(document.querySelector('.uw-remote-bar--error')).not.toBeNull()
  })

  it('the dialog stays open past the host-save timer without a timeout answer', async () => {
    let close!: (o: ConflictOutcome) => void
    const t = setup({ conflict: () => new Promise((r) => (close = r)) })
    const wb = await t.boot()
    t.mock.bumpRemote(t.file.fileId)
    hostSaving(t, wb)
    const res = t.mock.host.save({ reason: 'user' })
    // saveTimeoutMs is 500 in these tests
    await new Promise((r) => setTimeout(r, 700))
    close({ kind: 'cancelled' })
    expect(await res).toMatchObject({ ok: false, error: { code: 'cancelled' } })
  })

  it('the real dialog: workbook wording, DOM order Reload latest, Overwrite…, Cancel, focus Cancel; download only with the capability', async () => {
    const t = setup({ conflict: runConflictDialog })
    const wb = await t.boot()
    t.mock.bumpRemote(t.file.fileId)
    const pending = t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]]))
    await vi.waitFor(() =>
      expect(document.querySelector('[data-sheets-web="conflict"] [data-choice]')).not.toBeNull(),
    )
    expect(document.querySelector('h2')!.textContent).toBe('This workbook was changed elsewhere')
    expect(
      [...document.querySelectorAll('[data-choice]')].map((b) => (b as HTMLElement).dataset.choice),
    ).toEqual(['reload', 'overwrite', 'cancel'])
    expect((document.activeElement as HTMLElement).dataset.choice).toBe('cancel')
    ;(document.querySelector('[data-choice="reload"]') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(document.querySelector('[data-choice="discard"]')).not.toBeNull())
    // ALL_GRANTS has no `download`: no download choice
    expect(document.querySelector('[data-choice="download"]')).toBeNull()
    ;(document.querySelector('.ow-dlg-close') as HTMLButtonElement).click()
    await expect(pending).rejects.toThrow(/newer version/)
  })
})

describe('view-only (no save grant)', () => {
  it('view-only: the workbook counts as UniWork view-only for the AI (read tools only)', async () => {
    const t = setup({ grants: { filePick: true } })
    const wb = await t.boot()
    expect(isUniworkViewOnly(wb)).toBe(true)
    const edit = await setup().boot()
    expect(isUniworkViewOnly(edit)).toBe(false)
    // an editing workbook keeps its desktop-equivalent flags: Save stays tied to pending edits
    expect(edit.uniworkBound).toBeUndefined()
  })

  it('the workbook opens read-only and every save is refused before the engine runs', async () => {
    const t = setup({ grants: { filePick: true } })
    const wb = await t.boot()
    expect(wb.readOnly).toBe(true)
    expect(t.caps.save).toBe(false)
    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]])),
    ).rejects.toThrow(/View only/)
    expect(t.fake.serialized).toHaveLength(0)
    expect(t.mock.calls.some((c) => c.type === 'api.save' || c.type === 'api.saveAs')).toBe(false)
    expect(await t.mock.host.save({ reason: 'user' })).toMatchObject({
      ok: false,
      error: { code: 'unsupported' },
    })
  })
})

describe('encrypted workbook open', () => {
  it('says the web version cannot open a password-protected workbook, without engine jargon', async () => {
    const fake = fakeTransport()
    const encrypted = {
      ...fake.transport,
      open: async () => {
        throw new Error(
          'This workbook is password-protected and must be decrypted by the host application.',
        )
      },
    }
    const t = setup({ transport: encrypted })
    t.mock.init({ documentId: t.file.fileId, capabilities: ALL_GRANTS })
    await flush()
    const err = await t.desktop.selectWorkbook().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    const message = (err as Error).message
    expect(message).toMatch(/password/i)
    expect(message).toMatch(/desktop app/i)
    expect(message).not.toMatch(/host application|decrypted/i)
    // a refusal for this reason is not a size refusal: the host hears no open_refused
    expect(t.mock.openRefused).toEqual([])
  })
})

describe("encrypted workbook open: the web engine's zip error", () => {
  const oleBytes = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0])

  async function openWith(bytes: Uint8Array, engineMessage: string) {
    const fake = fakeTransport()
    const failing = {
      ...fake.transport,
      open: async () => {
        throw new Error(engineMessage)
      },
    }
    const t = setup({ transport: failing, fileBytes: bytes })
    t.mock.init({ documentId: t.file.fileId, capabilities: ALL_GRANTS })
    await flush()
    return t.desktop.selectWorkbook().catch((e: unknown) => e)
  }

  it('an OLE2 container the engine rejects as a zip is told as a password-protected workbook', async () => {
    const err = await openWith(oleBytes, 'invalid Zip archive: Could not find EOCD')
    expect((err as Error).message).toMatch(/password/i)
    expect((err as Error).message).toMatch(/desktop app/i)
    expect((err as Error).message).not.toMatch(/EOCD|Zip archive/i)
  })

  it('a zip error on bytes that are not an OLE2 container keeps the engine message', async () => {
    const err = await openWith(enc('not a package'), 'invalid Zip archive: Could not find EOCD')
    expect((err as Error).message).toMatch(/EOCD/)
  })
})

describe('too large and open refusal (SIZE-F1)', () => {
  it('the open fails with too_large and the host hears open_refused + fatal too_large; saves are refused', async () => {
    const fake = fakeTransport()
    const tooLarge = {
      ...fake.transport,
      open: async () => {
        throw Object.assign(new Error('too_large: 513 MB of worksheet XML'), {
          code: 'too_large',
          worksheetXmlBytes: 513 * 1048576,
          limitBytes: 512 * 1048576,
        })
      },
    }
    const t = setup({ transport: tooLarge })
    t.mock.init({ documentId: t.file.fileId, capabilities: ALL_GRANTS })
    await flush()
    const err = await t.desktop.selectWorkbook().catch((e: unknown) => e)
    expect((err as { code?: string }).code).toBe('too_large')
    expect(t.mock.openRefused).toEqual([
      {
        reason: 'too_large_to_open',
        bytes: 2,
        measure: {
          kind: 'worksheet_xml_bytes',
          value: 513 * 1048576,
          limit: 512 * 1048576,
        },
      },
    ])
    const fatal = t.mock.errors.filter((e) => (e.error as { code?: string }).code === 'too_large')
    expect(fatal).toHaveLength(1)
    expect(fatal[0]!.fatal).toBe(true)
    // the sizes the host needs for its one-sentence reason (visual round 2, S-07)
    expect(fatal[0]!.error).toMatchObject({
      details: { worksheetXmlBytes: 513 * 1048576, limitBytes: 512 * 1048576 },
    })
    await expect(t.desktop.saveWorkbookEdits(saveRequest('s1', [[0, 0, 1]]))).rejects.toThrow(
      /513 MB/,
    )
    expect(await t.desktop.writeWorkbookRecovery(saveRequest('s1', [[0, 0, 1]]))).toEqual({
      ok: false,
    })
    expect(await t.mock.host.save({ reason: 'user' })).toMatchObject({
      ok: false,
      error: { code: 'too_large' },
    })
    expect(await t.mock.host.saveAs({ name: 'Copy.xlsx' })).toMatchObject({
      ok: false,
      error: { code: 'too_large' },
    })
    expect(t.mock.calls.filter((c) => c.type === 'api.save' || c.type === 'api.saveAs')).toEqual([])
  })

  it('engine out of memory emits one open_refused + fatal too_large, blocks saves, and resets when another documentId opens', async () => {
    const fake = fakeTransport()
    let failOom = true
    const oomTransport: SheetsEngineTransport = {
      ...fake.transport,
      async open(input) {
        if (failOom) {
          throw new Error(
            'open_workbook failed: memory allocation of 67108864 bytes failed (out of memory)',
          )
        }
        return fake.transport.open(input)
      },
    }
    const t = setup({ transport: oomTransport })
    t.mock.init({ documentId: t.file.fileId, capabilities: ALL_GRANTS })
    await flush()
    const err = await t.desktop.selectWorkbook().catch((e: unknown) => e)
    expect((err as { code?: string }).code).toBe('too_large')
    expect(t.mock.openRefused).toEqual([
      {
        reason: 'engine_out_of_memory',
        bytes: 2,
      },
    ])
    const fatal = t.mock.errors.filter((e) => (e.error as { code?: string }).code === 'too_large')
    expect(fatal).toHaveLength(1)
    expect(fatal[0]!.fatal).toBe(true)
    expect(await t.mock.host.save({ reason: 'user' })).toMatchObject({
      ok: false,
      error: { code: 'too_large' },
    })
    expect(t.mock.calls.filter((c) => c.type === 'api.save')).toEqual([])

    // Opening another documentId resets the refused state and allows saving
    failOom = false
    const other = t.mock.seed('Small.xlsx', enc('small-v1'))
    await t.mock.host.open(t.mock.openPayload(other.fileId))
    const wb = await t.desktop.selectWorkbook()
    expect(wb?.name).toBe('Small.xlsx')
    await t.desktop.saveWorkbookEdits(saveRequest(wb!.sessionId, [[0, 0, 99]]))
    expect(t.mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(1)
  })

  it.each([
    [
      // Rust std::alloc::default_alloc_error_hook (library/std/src/alloc.rs)
      'Rust alloc error without "out of memory" suffix',
      () => new Error('memory allocation of 67108864 bytes failed'),
      'too_large',
    ],
    [
      // Rust alloc error wrapped by EngineCrashedError (web/modules/sheets/engine/host.ts:41-52)
      'EngineCrashedError wrapping Rust alloc failure',
      () =>
        Object.assign(
          new Error(
            'engine_crashed: the workbook engine stopped (unreachable): memory allocation of 67108864 bytes failed',
          ),
          { code: 'engine_crashed' },
        ),
      'engine_crashed',
    ],
    [
      // V8 WebAssembly memory instantiate/grow failure (v8/src/wasm/wasm-js.cc)
      'V8 Cannot allocate Wasm memory',
      () => new RangeError('Cannot allocate Wasm memory'),
      'too_large',
    ],
    [
      // V8 ArrayBuffer allocation failure (v8/src/builtins/builtins-arraybuffer.cc)
      'V8 Array buffer allocation failed',
      () => new RangeError('Array buffer allocation failed'),
      'too_large',
    ],
  ])(
    'classifies real OOM form (%s) as engine_out_of_memory + fatal too_large without overwriting an existing err.code (d2-3, d3-1)',
    async (_label, makeError, expectedCode) => {
      const fake = fakeTransport()
      const transport: SheetsEngineTransport = {
        ...fake.transport,
        async open() {
          throw makeError()
        },
      }
      const t = setup({ transport })
      t.mock.init({ documentId: t.file.fileId, capabilities: ALL_GRANTS })
      await flush()
      const err = await t.desktop.selectWorkbook().catch((e: unknown) => e)
      expect((err as { code?: string }).code).toBe(expectedCode)
      expect(t.mock.openRefused).toEqual([
        {
          reason: 'engine_out_of_memory',
          bytes: 2,
        },
      ])
      const fatal = t.mock.errors.filter((e) => (e.error as { code?: string }).code === 'too_large')
      expect(fatal).toHaveLength(1)
      expect(fatal[0]!.fatal).toBe(true)
    },
  )

  it('does not classify bare engine_crashed "(unreachable)" with no memory text as open_refused and preserves its own code (d3-1)', async () => {
    const fake = fakeTransport()
    const transport: SheetsEngineTransport = {
      ...fake.transport,
      async open() {
        throw Object.assign(
          new Error('engine_crashed: the workbook engine stopped (unreachable)'),
          {
            code: 'engine_crashed',
          },
        )
      },
    }
    const t = setup({ transport })
    t.mock.init({ documentId: t.file.fileId, capabilities: ALL_GRANTS })
    await flush()
    const err = await t.desktop.selectWorkbook().catch((e: unknown) => e)
    expect((err as { code?: string }).code).toBe('engine_crashed')
    expect(t.mock.openRefused).toEqual([])
    expect(t.mock.errors).toEqual([])
  })

  it('treats zip "cannot be inflated" as a corrupt file (not open_refused) and keeps declared/total uncompressed size gates as too_large_to_open (d2-4)', async () => {
    const fake = fakeTransport()
    let failureMsg =
      'zip rejected: part xl/worksheets/sheet1.xml cannot be inflated: invalid block type'
    const transport: SheetsEngineTransport = {
      ...fake.transport,
      async open() {
        throw new Error(failureMsg)
      },
    }
    const corrupt = setup({ transport })
    corrupt.mock.init({ documentId: corrupt.file.fileId, capabilities: ALL_GRANTS })
    await flush()
    const corruptErr = await corrupt.desktop.selectWorkbook().catch((e: unknown) => e)
    expect((corruptErr as { code?: string }).code).not.toBe('too_large')
    expect(corrupt.mock.openRefused).toEqual([])

    failureMsg =
      'zip rejected: part xl/worksheets/sheet1.xml declares 300000000 uncompressed bytes (over the 268435456 per-part limit)'
    const declared = setup({ transport })
    declared.mock.init({ documentId: declared.file.fileId, capabilities: ALL_GRANTS })
    await flush()
    const declaredErr = await declared.desktop.selectWorkbook().catch((e: unknown) => e)
    expect((declaredErr as { code?: string }).code).toBe('too_large')
    expect(declared.mock.openRefused).toEqual([
      {
        reason: 'too_large_to_open',
        bytes: 2,
      },
    ])

    failureMsg = 'zip rejected: total uncompressed size 600000000 exceeds the 536870912 limit'
    const total = setup({ transport })
    total.mock.init({ documentId: total.file.fileId, capabilities: ALL_GRANTS })
    await flush()
    const totalErr = await total.desktop.selectWorkbook().catch((e: unknown) => e)
    expect((totalErr as { code?: string }).code).toBe('too_large')
    expect(total.mock.openRefused).toEqual([
      {
        reason: 'too_large_to_open',
        bytes: 2,
      },
    ])
  })
})

describe('keyboard accelerators (the desktop File menu keys)', () => {
  const press = (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', {
      key,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
      ...init,
    })
    document.dispatchEvent(event)
    return event
  }

  it('Ctrl+S saves, Ctrl+Shift+S saves as, Ctrl+P prints; the browser defaults are suppressed', async () => {
    const t = setup()
    await t.boot()
    const actions: string[] = []
    const off = t.desktop.onMenuAction((a) => actions.push(a))
    expect(press('s').defaultPrevented).toBe(true)
    press('S', { shiftKey: true })
    press('p')
    off()
    expect(actions).toEqual(['save', 'save-as', 'print'])
  })

  it('view-only: Ctrl+S is swallowed but saves nothing', async () => {
    const t = setup({ grants: { filePick: true } })
    await t.boot()
    const actions: string[] = []
    const off = t.desktop.onMenuAction((a) => actions.push(a))
    expect(press('s').defaultPrevented).toBe(true)
    off()
    expect(actions).toEqual([])
  })
})

describe('engine unavailable', () => {
  it('the stub answers engine-unavailable for every operation; close is a no-op', async () => {
    const stub = createUnavailableTransport()
    expect(stub.kind).toBe('unavailable')
    for (const op of [
      () => stub.open({ name: 'a.xlsx', data: new ArrayBuffer(0), locale: 'en' }),
      () => stub.readRange({} as never),
      () => stub.readFormulaCells({} as never),
      () => stub.readMedia({} as never),
      () => stub.readPivotDefinition({} as never),
      () => stub.readSlicerState({} as never),
      () => stub.recalc({} as never),
      () => stub.serialize({} as never),
    ]) {
      const err = await op().catch((e: unknown) => e)
      expect(err).toBeInstanceOf(EngineUnavailableError)
      expect((err as EngineUnavailableError).code).toBe(ENGINE_UNAVAILABLE)
    }
    await expect(stub.close('x')).resolves.toBeUndefined()
    expect(isEngineUnavailable({ code: ENGINE_UNAVAILABLE })).toBe(true)
    expect(isEngineUnavailable(new Error(`${ENGINE_UNAVAILABLE}: x`))).toBe(true)
    expect(isEngineUnavailable(new Error('other'))).toBe(false)
  })

  it('the open fails with the typed code and the host hears about it once (non-fatal)', async () => {
    const t = setup({ transport: createUnavailableTransport() })
    expect(t.caps.xlsxEngine).toBe(false)
    t.mock.init({ documentId: t.file.fileId, capabilities: ALL_GRANTS })
    await flush()
    const err = await t.desktop.selectWorkbook().catch((e: unknown) => e)
    expect(isEngineUnavailable(err)).toBe(true)
    const reported = t.mock.errors.filter(
      (e) => (e.error as { code?: string }).code === 'unsupported',
    )
    expect(reported).toHaveLength(1)
    expect(reported[0]!.fatal).toBe(false)
  })
})

describe('hidden and browser features', () => {
  let t: ReturnType<typeof setup>
  it('recalc fallback and pivot refresh reject while hidden', async () => {
    t = setup()
    await t.boot()
    await expect(t.desktop.recalcWorkbook({} as never)).rejects.toThrow(/not available/i)
    await expect(t.desktop.readPivotDefinition({} as never)).rejects.toThrow(/not available/i)
    await expect(t.desktop.readSlicerState({} as never)).rejects.toThrow(/not available/i)
    expect(t.transport.recalc).not.toHaveBeenCalled()
    expect(t.transport.readSlicerState).not.toHaveBeenCalled()
  })

  it('pivot refresh reaches the engine once it supports it', async () => {
    t = setup({ features: { pivotRefresh: true } })
    await t.boot()
    await t.desktop.readPivotDefinition({} as never)
    expect(t.transport.readPivotDefinition).toHaveBeenCalledOnce()
    await t.desktop.readSlicerState({} as never)
    expect(t.transport.readSlicerState).toHaveBeenCalledOnce()
  })

  it('CSV export downloads UTF-8 with a BOM; print and PDF go through the print dialog', async () => {
    t = setup()
    await t.boot()
    const csv = await t.desktop.exportCsv({
      fileName: 'Budget.xlsx',
      content: 'a,b',
      hasFormulas: false,
    })
    expect(csv).toEqual({ canceled: false, path: 'Budget.csv' })
    const [name, blob] = t.download.mock.calls[0] as [string, Blob]
    expect(name).toBe('Budget.csv')
    expect(new Uint8Array(await blob.arrayBuffer()).slice(0, 3)).toEqual(
      new Uint8Array([0xef, 0xbb, 0xbf]),
    )
    const req = { fileName: 'Budget.xlsx', html: '<p>x</p>' } as never
    expect(await t.desktop.printWorkbook(req)).toEqual({ ok: true })
    expect(await t.desktop.exportPdf(req)).toEqual({
      canceled: false,
      path: 'Budget.pdf (print dialog)',
    })
    expect(t.print).toHaveBeenCalledTimes(2)
  })

  it('merge and AI-only entries answer typed no-ops; the desktop recovery dialog never opens', async () => {
    t = setup()
    await t.boot()
    const prompts: unknown[] = []
    const recovery = t.desktop as unknown as Pick<
      DesktopApi,
      'onRecoveryPrompt' | 'replyRecoveryPrompt'
    >
    recovery.onRecoveryPrompt((p) => prompts.push(p))
    recovery.replyRecoveryPrompt(true)
    expect(prompts).toEqual([])
    expect(await t.desktop.selectWorkbooksForMerge()).toBeNull()
    expect(await t.desktop.autoRenameWorkbook('s', 'x')).toEqual({ renamed: false })
    // AI is off here: the module's stub answers and a job handed over with ai.start is refused
    expect(await t.desktop.consumeAiPreset()).toBeNull()
    await expect(t.mock.host['ai.start']({ handoffId: 'h1', text: 'Draft' })).rejects.toMatchObject(
      { code: 'unsupported' },
    )
    expect(t.desktop.getPathForFile({} as File)).toBe('')
    expect(withExt('A.xlsm', '.csv')).toBe('A.csv')
  })

  it('a renamed file reaches the renderer by its new name', async () => {
    t = setup()
    await t.boot()
    const names: string[] = []
    t.desktop.onWorkbookRenamed((n) => names.push(n))
    t.mock.rename(t.file.fileId, 'Renamed.xlsx')
    expect(names).toEqual(['Renamed.xlsx'])
  })

  it('close-check reports the dirty flag and never autosave', async () => {
    t = setup()
    await t.boot()
    t.desktop.notifyPendingEdits(1)
    expect(await t.mock.host['doc.closeCheck']({})).toEqual({ dirty: true, autoSave: false })
  })
})

describe('draft recovery (C18)', () => {
  const SCOPE_DOC = 'f1'

  async function draftSetup(answer: DraftChoice = 'restore', grants?: Record<string, boolean>) {
    const fake = createFakeIdb()
    const store = createIdbDraftStore(fake.idb)
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ])
    const grant = { key, scope: `u1:${SCOPE_DOC}` }
    const prompt = vi.fn(async () => answer)
    const t = setup({
      ...(grants ? { grants } : {}),
      drafts: (host) =>
        createDraftRecovery({
          module: 'sheets',
          host,
          prompt,
          store,
          recovery: () => grant,
          intervalMs: 3_600_000,
          target: new EventTarget() as unknown as Window,
        }),
    })
    expect(t.file.fileId).toBe(SCOPE_DOC)
    const records = () =>
      (fake.store(DRAFTS_DB, DRAFTS_STORE) ?? new Map<string, unknown>()) as Map<
        string,
        DraftRecord
      >
    const decrypted = async () => {
      const out: string[] = []
      for (const [k, r] of records()) out.push(dec((await decryptDraft(key, k, r)) ?? undefined))
      return out
    }
    return { t, prompt, records, decrypted, key, store }
  }

  /** a dirty session whose recovery tick stored the draft "v1|0:0=5" */
  async function writeDraft(d: Awaited<ReturnType<typeof draftSetup>>) {
    const wb = await d.t.boot()
    d.t.desktop.notifyPendingEdits(1)
    expect(await d.t.desktop.writeWorkbookRecovery(saveRequest(wb.sessionId, [[0, 0, 5]]))).toEqual(
      { ok: true },
    )
    return wb
  }

  it('the recovery tick stores an encrypted xlsx draft without any save', async () => {
    const d = await draftSetup()
    const wb = await writeDraft(d)
    expect(d.prompt).not.toHaveBeenCalled() // nothing stored at boot
    expect(d.t.fake.serialized).toHaveLength(1)
    expect(d.t.mock.calls.some((c) => c.type === 'api.save' || c.type === 'api.saveAs')).toBe(false)
    expect(d.t.mock.saved).toHaveLength(0)
    // the session was not swapped
    expect(d.t.fake.sessions.get(wb.sessionId)).toBe('v1')
    const [[recordKey, record]] = [...d.records()]
    expect(recordKey).toMatch(new RegExp(`^u1:${SCOPE_DOC}:${d.t.file.etag}:[0-9a-f]{16}$`))
    expect(record!.module).toBe('sheets')
    expect(dec(record!.ciphertext)).not.toContain('0:0=5')
    expect(await d.decrypted()).toEqual(['v1|0:0=5'])
  })

  it('a clean, view-only or other document writes nothing', async () => {
    const d = await draftSetup()
    const wb = await d.t.boot()
    // not dirty
    expect(await d.t.desktop.writeWorkbookRecovery(saveRequest(wb.sessionId, [[0, 0, 1]]))).toEqual(
      { ok: false },
    )
    expect(d.records().size).toBe(0)

    const v = await draftSetup('restore', { filePick: true })
    const vw = await v.t.boot()
    v.t.desktop.notifyPendingEdits(1)
    expect(await v.t.desktop.writeWorkbookRecovery(saveRequest(vw.sessionId, [[0, 0, 1]]))).toEqual(
      { ok: false },
    )
    expect(v.t.fake.serialized).toHaveLength(0)
  })

  it('Restore opens the draft bytes as restoredFromRecovery and keeps the workbook dirty', async () => {
    const first = await draftSetup()
    await writeDraft(first)
    // a new frame (the tab crashed) over the same browser store and session key
    const prompt = vi.fn(async () => 'restore' as DraftChoice)
    const t = setup({
      drafts: (host) =>
        createDraftRecovery({
          module: 'sheets',
          host,
          prompt,
          store: first.store,
          recovery: () => ({ key: first.key, scope: `u1:${SCOPE_DOC}` }),
          intervalMs: 3_600_000,
          target: new EventTarget() as unknown as Window,
        }),
    })
    const wb = await t.boot()
    expect(prompt).toHaveBeenCalledOnce()
    expect(dec(t.fake.opened.at(-1)!.data)).toBe('v1|0:0=5')
    expect(wb.restoredFromRecovery).toBe(true)
    expect(t.api.state.isDirty()).toBe(true)
    expect(t.mock.dirty.at(-1)).toBe(true)
    // the restored journal is empty: the renderer's 0 must not clear dirty
    t.desktop.notifyPendingEdits(0)
    expect(t.api.state.isDirty()).toBe(true)
    expect(await t.mock.host['doc.closeCheck']({})).toEqual({ dirty: true, autoSave: false })

    // Save (restoreWriteBack, no edits) goes to the same file with the current etag
    const result = await t.desktop.saveWorkbookEdits({
      ...saveRequest(wb.sessionId, []),
      restoreWriteBack: true,
    } as WorkbookSaveRequest)
    const save = t.mock.calls.find((c) => c.type === 'api.save')!
    expect(save.payload).toMatchObject({ fileId: t.file.fileId, etag: t.file.etag })
    expect(dec(t.mock.bytesOf(t.file.fileId))).toBe('v1|0:0=5|')
    expect(result.canceled).toBe(false)
    if (!result.canceled && 'file' in result)
      expect(result.file.restoredFromRecovery).not.toBe(true)
    expect(t.api.state.isDirty()).toBe(false)
    t.desktop.notifyPendingEdits(0)
    expect(t.api.state.isDirty()).toBe(false)
    await flush()
    await new Promise((r) => setTimeout(r, 0))
    expect(first.records().size).toBe(0)
  })

  it('Discard opens the server bytes and deletes the draft', async () => {
    const first = await draftSetup()
    await writeDraft(first)
    const prompt = vi.fn(async () => 'discard' as DraftChoice)
    const t = setup({
      drafts: (host) =>
        createDraftRecovery({
          module: 'sheets',
          host,
          prompt,
          store: first.store,
          recovery: () => ({ key: first.key, scope: `u1:${SCOPE_DOC}` }),
          intervalMs: 3_600_000,
          target: new EventTarget() as unknown as Window,
        }),
    })
    const wb = await t.boot()
    expect(prompt).toHaveBeenCalledOnce()
    expect(dec(t.fake.opened.at(-1)!.data)).toBe('v1')
    expect(wb.restoredFromRecovery).not.toBe(true)
    expect(t.api.state.isDirty()).toBe(false)
    expect(first.records().size).toBe(0)
  })

  it('a successful save deletes the draft', async () => {
    const d = await draftSetup()
    const wb = await writeDraft(d)
    expect(d.records().size).toBe(1)
    await d.t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 5]]))
    await flush()
    await new Promise((r) => setTimeout(r, 0))
    expect(d.records().size).toBe(0)
  })
})

export type { MockPort }

// G5-03w: a newer version saved elsewhere (doc.remoteVersion)
describe('new version on UniWork (doc.remoteVersion)', () => {
  const event = (fileId: string, revision: string) => ({
    document_id: fileId,
    revision,
    version_id: `v${revision}`,
    saved_at: new Date(Date.UTC(2026, 9, 12, 8)).toISOString(),
    author_name: 'Trần An',
  })
  const barText = () => document.querySelector('.uw-remote-bar-text')?.textContent ?? null

  it('clean: the renderer is sent through its open flow with the head bytes', async () => {
    const t = setup({ revision: '10' })
    await t.boot()
    const actions: string[] = []
    const off = t.desktop.onMenuAction((a) => actions.push(a))
    t.mock.commit(t.file.fileId, enc('head'))
    t.mock.override('api.open', (payload) => {
      const open = t.mock.openPayload((payload as { fileId: string }).fileId)
      return { ...open, file: { ...open.file, revision: '12', versionId: 'v12' } }
    })
    t.mock.sendRemoteVersion(event(t.file.fileId, '12'))
    await vi.waitFor(() => expect(actions).toContain('open'))
    const wb = await t.desktop.selectWorkbook()
    off()
    expect(wb).not.toBeNull()
    expect(dec(t.fake.opened.at(-1)!.data)).toBe('head')
    expect(t.mock.calls.filter((c) => c.type === 'api.open').at(-1)!.payload).toEqual({
      fileId: t.file.fileId,
      versionId: 'v12',
    })
  })

  it('dirty: nothing is opened and the warn bar offers Reload', async () => {
    const t = setup({ revision: '10' })
    await t.boot()
    const actions: string[] = []
    const off = t.desktop.onMenuAction((a) => actions.push(a))
    t.desktop.notifyPendingEdits(1)
    t.mock.sendRemoteVersion(event(t.file.fileId, '12'))
    await vi.waitFor(() => expect(barText()).toContain('12'))
    off()
    expect(actions).not.toContain('open')
    expect(t.fake.opened).toHaveLength(1)
    expect(document.querySelector('[data-action="reload"]')).not.toBeNull()
  })

  it('a revoked document locks saving with the status bar', async () => {
    const t = setup({ revision: '10' })
    const wb = await t.boot()
    t.mock.override('api.open', () => {
      throw protocolError('forbidden', 'revoked')
    })
    t.mock.sendRemoteVersion(event(t.file.fileId, '12'))
    await vi.waitFor(() => expect(document.querySelector('.uw-remote-bar--error')).not.toBeNull())
    const off = t.desktop.onMenuAction(() => {})
    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]])),
    ).rejects.toThrow()
    off()
    expect(t.mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(0)
  })

  it('doc.blocked locks at once with pending edits: the bar, saves refused, nothing re-opened', async () => {
    const t = setup({ revision: '10' })
    const wb = await t.boot()
    t.desktop.notifyPendingEdits(1)
    t.mock.sendBlocked({ document_id: t.file.fileId, reason: 'document_deleted' })
    expect(document.querySelector('.uw-remote-bar--error')).not.toBeNull()
    const off = t.desktop.onMenuAction(() => {})
    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]])),
    ).rejects.toThrow()
    off()
    expect(await t.mock.host.save({ reason: 'user' })).toMatchObject({ ok: false })
    expect(t.mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(0)
    expect(t.fake.opened).toHaveLength(1)
  })

  it('doc.blocked with an organisation reason: the bar only, the sheet usable, Save still reaches the host', async () => {
    const t = setup({ revision: '10' })
    const wb = await t.boot()
    t.desktop.notifyPendingEdits(1)
    t.mock.sendBlocked({ document_id: t.file.fileId, reason: 'organization_suspended' })
    expect(barText()).toBe(
      webText(webLanguage(), 'uwRemoteOrgBlockedWeb', {
        reason: webText(webLanguage(), 'uwReasonSuspended'),
      }),
    )
    const off = t.desktop.onMenuAction(() => {})
    await t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]]))
    off()
    expect(t.mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(1)
  })
})

describe('the comments version notifier (G8-12 §3.3)', () => {
  it('the open workbook and every landed save reach frameDocVersion; only the save is announced', async () => {
    const heard: unknown[] = []
    const off = frameDocVersion.onSaved((saved) => heard.push(saved))
    try {
      const t = setup()
      const wb = await t.boot()
      const path = pathFor(t.file)
      expect(frameDocVersion.current()).toEqual({ path, versionId: t.file.versionId })
      expect(heard).toEqual([])
      await t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]]))
      const saved = t.mock.saved.at(-1)!.file
      expect(saved.versionId).not.toBe(t.file.versionId)
      expect(heard).toEqual([{ path, versionId: saved.versionId }])
      expect(frameDocVersion.current()).toEqual({ path, versionId: saved.versionId })
    } finally {
      off()
    }
  })
})

describe('save size gate (SIZE-F1, UNI-1861)', () => {
  it('blocks save and save-as above limits.max_bytes without api.save / api.saveAs and resolves canceled so the editor raises no error toast', async () => {
    const t = setup({ limits: { max_bytes: 64, warn_ratio: 0.5 } })
    const wb = await t.boot()
    // 'v1|0:0=<80 chars>' ≈ 90 bytes > 64 B max_bytes -> blocked before api.save
    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 'x'.repeat(80)]])),
    ).resolves.toEqual({ canceled: true })
    expect(t.mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(0)
    expect(t.mock.saveBlocked).toHaveLength(1)

    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 'x'.repeat(80)]], 'save-as')),
    ).resolves.toEqual({ canceled: true })
    expect(t.mock.calls.filter((c) => c.type === 'api.saveAs')).toHaveLength(0)
    expect(t.mock.saveBlocked).toHaveLength(2)

    // Host-initiated save and saveAs still receive the protocol too_large error
    const offClose = t.desktop.onCloseSaveRequest(() => {
      void t.desktop
        .saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 'x'.repeat(80)]]))
        .then((r) => t.desktop.reportCloseSaveResult(!r.canceled))
    })
    const offMenu = t.desktop.onMenuAction((a) => {
      if (a === 'save-as')
        void t.desktop.saveWorkbookEdits(
          saveRequest(wb.sessionId, [[0, 0, 'x'.repeat(80)]], 'save-as'),
        )
    })
    expect(await t.mock.host.save({ reason: 'user' })).toMatchObject({
      ok: false,
      error: { code: 'too_large' },
    })
    expect(await t.mock.host.saveAs({ name: 'Copy.xlsx' })).toMatchObject({
      ok: false,
      error: { code: 'too_large' },
    })
    offClose()
    offMenu()
  })
})

describe('FRAME-RO-01: capability flags, readOnly profile, and Escape (UNI-1876)', () => {
  it('sheetsWebCapabilities defaults print/exportPdf/exportHtml to false and sheetsHostGrants maps them', () => {
    const caps = sheetsWebCapabilities(fakeTransport().transport)
    expect(caps.print).toBe(false)
    expect(caps.exportPdf).toBe(false)
    expect(caps.exportHtml).toBe(false)
    // the browser prints one dialog per request: an export is never split
    expect(caps.splitExport).toBe(false)
    expect(sheetsHostGrants(undefined)).toMatchObject({
      print: false,
      exportPdf: false,
      exportHtml: false,
    })
    expect(sheetsHostGrants({ print: true, exportPdf: true, exportHtml: true })).toMatchObject({
      print: true,
      exportPdf: true,
      exportHtml: true,
    })
  })

  it('save: false with saveAs: true refuses in-place save and allows Save As', async () => {
    const t = setup({ grants: { save: false, saveAs: true, print: true, exportPdf: true } })
    const wb = await t.boot()
    expect(wb.readOnly).toBe(true)
    expect(t.caps.save).toBe(false)
    expect(t.caps.saveAs).toBe(true)

    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]], 'save')),
    ).rejects.toThrow("View only: you can't save changes to this workbook.")
    expect(await t.mock.host.save({ reason: 'user' })).toMatchObject({
      ok: false,
      error: { code: 'unsupported' },
    })
    expect(t.mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(0)

    const savedAs = await t.desktop.saveWorkbookEdits(
      saveRequest(wb.sessionId, [[0, 0, 2]], 'save-as'),
    )
    expect(savedAs.canceled).toBe(false)
    expect(t.mock.calls.filter((c) => c.type === 'api.saveAs')).toHaveLength(1)
  })

  it('save: true with saveAs: false allows in-place save and refuses Save As and exportCsv (D2)', async () => {
    const t = setup({ grants: { save: true, saveAs: false, print: true, exportPdf: true } })
    const wb = await t.boot()
    expect(wb.readOnly).toBe(false)
    expect(t.caps.save).toBe(true)
    expect(t.caps.saveAs).toBe(false)

    const saved = await t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]], 'save'))
    expect(saved.canceled).toBe(false)
    expect(t.mock.calls.filter((c) => c.type === 'api.save')).toHaveLength(1)

    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 2]], 'save-as')),
    ).rejects.toThrow("View only: you can't save changes to this workbook.")
    expect(await t.mock.host.saveAs({ name: 'Copy.xlsx' })).toMatchObject({
      ok: false,
      error: { code: 'unsupported' },
    })
    expect(
      await t.desktop.exportCsv({ fileName: 'Budget.csv', content: 'a,b', hasFormulas: false }),
    ).toEqual({
      canceled: false,
      error: "View only: you can't save changes to this workbook.",
    })
    expect(t.download).not.toHaveBeenCalled()
    expect(t.mock.calls.filter((c) => c.type === 'api.saveAs')).toHaveLength(0)
  })

  it('print and exportPdf capabilities gate host print and desktopApi printWorkbook / exportPdf independently', async () => {
    const req = { fileName: 'Budget.xlsx', html: '<p>x</p>' } as never
    const noPrint = setup({ grants: { save: true, saveAs: true, print: false, exportPdf: true } })
    await noPrint.boot()
    expect(noPrint.caps.print).toBe(false)
    expect(noPrint.caps.exportPdf).toBe(true)
    expect(await noPrint.desktop.printWorkbook(req)).toEqual({
      ok: false,
      error: "View only: you can't save changes to this workbook.",
    })
    expect(await noPrint.mock.host.print({ mode: 'dialog' })).toEqual({ printed: false })
    expect(noPrint.print).not.toHaveBeenCalled()
    const offPdf = noPrint.desktop.onMenuAction((a) => {
      if (a === 'export-pdf') void noPrint.desktop.exportPdf(req)
    })
    expect(await noPrint.mock.host.print({ mode: 'pdf' })).toEqual({ printed: true })
    offPdf()
    expect(noPrint.print).toHaveBeenCalledTimes(1)

    const noPdf = setup({ grants: { save: true, saveAs: true, print: true, exportPdf: false } })
    await noPdf.boot()
    expect(noPdf.caps.print).toBe(true)
    expect(noPdf.caps.exportPdf).toBe(false)
    expect(await noPdf.desktop.exportPdf(req)).toEqual({
      canceled: false,
      error: "View only: you can't save changes to this workbook.",
    })
    expect(await noPdf.mock.host.print({ mode: 'pdf' })).toEqual({ printed: false })
    expect(noPdf.print).not.toHaveBeenCalled()
    const offPrint = noPdf.desktop.onMenuAction((a) => {
      if (a === 'print') void noPdf.desktop.printWorkbook(req)
    })
    expect(await noPdf.mock.host.print({ mode: 'dialog' })).toEqual({ printed: true })
    offPrint()
    expect(noPdf.print).toHaveBeenCalledTimes(1)
  })

  it('readOnly profile clamps save/saveAs/exportHtml off, marks workbook readOnly + uniworkBound, and keeps granted print and exportPdf (D3)', async () => {
    const t = setup()
    t.mock.init({
      profile: 'readOnly',
      documentId: t.file.fileId,
      capabilities: {
        save: true,
        saveAs: true,
        print: true,
        exportPdf: true,
        exportHtml: true,
      },
    })
    await flush()
    const wb = (await t.desktop.selectWorkbook())!
    expect(wb.readOnly).toBe(true)
    expect(wb.uniworkBound).toBe(true)
    expect(t.caps).toMatchObject({
      save: false,
      saveAs: false,
      exportHtml: false,
      print: true,
      exportPdf: true,
    })

    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]], 'save')),
    ).rejects.toThrow("View only: you can't save changes to this workbook.")
    await expect(
      t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, [[0, 0, 1]], 'save-as')),
    ).rejects.toThrow("View only: you can't save changes to this workbook.")
    expect(await t.mock.host.save({ reason: 'user' })).toMatchObject({
      ok: false,
      error: { code: 'unsupported' },
    })
    expect(await t.mock.host.saveAs({ name: 'Copy.xlsx' })).toMatchObject({
      ok: false,
      error: { code: 'unsupported' },
    })
    expect(
      await t.desktop.exportCsv({ fileName: 'Budget.csv', content: 'a,b', hasFormulas: false }),
    ).toEqual({
      canceled: false,
      error: "View only: you can't save changes to this workbook.",
    })
    expect(
      t.mock.calls.filter((c) => c.type === 'api.save' || c.type === 'api.saveAs'),
    ).toHaveLength(0)

    // D3: granted print and exportPdf stay available in readOnly profile
    const req = { fileName: 'Budget.xlsx', html: '<p>x</p>' } as never
    expect(await t.desktop.printWorkbook(req)).toEqual({ ok: true })
    expect(await t.desktop.exportPdf(req)).toEqual({
      canceled: false,
      path: 'Budget.pdf (print dialog)',
    })
    expect(t.print).toHaveBeenCalledTimes(2)
  })
})

describe('readWorkbookRedactions', () => {
  const WORKBOOK_XML =
    '<workbook xmlns:r="urn:r"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'
  const MARK = {
    startRow: 1,
    endRow: 1,
    startColumn: 1,
    endColumn: 1,
    label: 'client phone',
    previousFill: '#FF0000',
  }
  const STATES = [{ sheetName: 'Sheet1', marks: [MARK] }]
  /** B2 still has the fill of a withheld cell */
  const FILLED = {
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/styles.xml':
      '<styleSheet><fills><fill><patternFill patternType="solid"><fgColor rgb="FFE8E1F5"/>' +
      '</patternFill></fill></fills><cellXfs><xf fillId="0"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row r="2"><c r="B2" s="0"/></row></sheetData></worksheet>',
  }

  async function buildZip(entries: Record<string, string>): Promise<Uint8Array> {
    const zip = new JSZip()
    for (const [name, content] of Object.entries({ ...FILLED, ...entries })) zip.file(name, content)
    return zip.generateAsync({ type: 'uint8array' })
  }

  it('loads marks when the workbook has a redactions part', async () => {
    const bytes = await buildZip({
      'xl/workbook.xml': applyRedactionNameMirror(WORKBOOK_XML, STATES, ['Sheet1']),
      [REDACTION_PART_PATH]: JSON.stringify({
        version: 1,
        sheets: [{ name: 'Sheet1', marks: [MARK] }],
      }),
    })
    const t = setup({ fileBytes: bytes })
    const wb = await t.boot()
    expect(await t.desktop.readWorkbookRedactions({ sessionId: wb.sessionId })).toEqual({
      status: 'ok',
      source: 'part',
      states: STATES,
    })
  })

  it('recovers marks when the workbook only has the defined-name mirror', async () => {
    const bytes = await buildZip({
      'xl/workbook.xml': applyRedactionNameMirror(WORKBOOK_XML, STATES, ['Sheet1']),
    })
    const t = setup({ fileBytes: bytes })
    const wb = await t.boot()
    expect(await t.desktop.readWorkbookRedactions({ sessionId: wb.sessionId })).toEqual({
      status: 'ok',
      source: 'mirror',
      states: [{ sheetName: 'Sheet1', marks: [{ ...MARK, previousFill: undefined }] }],
    })
  })

  it('says the places are not known when the cell lost the fill', async () => {
    const bytes = await buildZip({
      'xl/workbook.xml': applyRedactionNameMirror(WORKBOOK_XML, STATES, ['Sheet1']),
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData/></worksheet>',
    })
    const t = setup({ fileBytes: bytes })
    const wb = await t.boot()
    expect(await t.desktop.readWorkbookRedactions({ sessionId: wb.sessionId })).toMatchObject({
      status: 'places-unknown',
      states: [{ sheetName: 'Sheet1', marks: [{ startRow: 1, label: 'client phone' }] }],
    })
  })

  it('believes a record whose note fits the zip directory, with the fill lost', async () => {
    const entries = {
      'xl/workbook.xml': WORKBOOK_XML,
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData/></worksheet>',
    }
    const { files } = await JSZip.loadAsync(await buildZip(entries))
    const parts = Object.fromEntries(
      Object.keys(entries).map((name) => {
        const { crc32 } = (files[name] as never as { _data: { crc32: number } })._data
        return [name, (crc32 >>> 0).toString(16).padStart(8, '0')]
      }),
    )
    const status = async (note: object) => {
      const record = { version: 1, sheets: [{ name: 'Sheet1', marks: [MARK] }], parts: note }
      const fileBytes = await buildZip({
        ...entries,
        [REDACTION_PART_PATH]: JSON.stringify(record),
      })
      const t = setup({ fileBytes })
      const wb = await t.boot()
      return (await t.desktop.readWorkbookRedactions({ sessionId: wb.sessionId })).status
    }
    expect(await status(parts)).toBe('ok')
    expect(await status({ ...parts, 'xl/workbook.xml': '00000000' })).toBe('places-unknown')
  })

  it('returns absent (no error bar) when the workbook has neither part nor mirror', async () => {
    const bytes = await buildZip({ 'xl/workbook.xml': WORKBOOK_XML })
    const t = setup({ fileBytes: bytes })
    const wb = await t.boot()
    expect(await t.desktop.readWorkbookRedactions({ sessionId: wb.sessionId })).toEqual({
      status: 'absent',
    })
  })

  it('returns unreadable when the redactions part is corrupt and there is no mirror', async () => {
    const bytes = await buildZip({
      'xl/workbook.xml': WORKBOOK_XML,
      [REDACTION_PART_PATH]: JSON.stringify({
        version: 2,
        sheets: [{ name: 'Sheet1', marks: [MARK] }],
      }),
    })
    const t = setup({ fileBytes: bytes })
    const wb = await t.boot()
    const res = await t.desktop.readWorkbookRedactions({ sessionId: wb.sessionId })
    expect(res.status).toBe('unreadable')
    if (res.status === 'unreadable') expect(res.error).toContain('version')
  })

  it('re-reads marks from the saved bytes after a save swaps the session', async () => {
    const initialBytes = await buildZip({ 'xl/workbook.xml': WORKBOOK_XML })
    const savedBytes = await buildZip({
      'xl/workbook.xml': applyRedactionNameMirror(WORKBOOK_XML, STATES, ['Sheet1']),
      [REDACTION_PART_PATH]: JSON.stringify({
        version: 1,
        sheets: [{ name: 'Sheet1', marks: [MARK] }],
      }),
    })
    const fake = fakeTransport()
    fake.transport.serialize = async () => ({
      data: savedBytes.slice().buffer,
      touchedEntries: ['xl/workbook.xml', REDACTION_PART_PATH],
    })
    const t = setup({ fileBytes: initialBytes, transport: fake.transport })
    const wb = await t.boot()
    expect(await t.desktop.readWorkbookRedactions({ sessionId: wb.sessionId })).toEqual({
      status: 'absent',
    })
    const saved = await t.desktop.saveWorkbookEdits(saveRequest(wb.sessionId, []))
    expect(saved.canceled).toBe(false)
    if (saved.canceled || 'sessionKept' in saved) return
    expect(await t.desktop.readWorkbookRedactions({ sessionId: saved.file.sessionId })).toEqual({
      status: 'ok',
      source: 'part',
      states: STATES,
    })
  })
})
