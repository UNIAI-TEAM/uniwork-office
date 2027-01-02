/**
 * @vitest-environment jsdom
 */
/**
 * The shell preload's S18 action bridge (contract G8-17 §2/§3). Every action
 * reply main sends is checked here before the renderer sees it: the renderer
 * dereferences `value.title` and `error` directly, so a result of the wrong
 * shape must become `malformed_response` (R1-9) exactly as the other pushes are
 * validated. The upload cancel (FX10) names its upload through the channel and
 * upload-progress events carry that id, so a stale dialog's event is dropped.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UNIWORK_DOC_CHANNELS } from '../src/shared/home-api'

interface ActionsBridge {
  uniworkRenameDocument(
    documentId: string,
    name: string,
    options?: { shareWithWorkspace?: boolean },
  ): Promise<unknown>
  uniworkArchiveDocument(documentId: string): Promise<unknown>
  uniworkArchiveImpact(documentId: string): Promise<unknown>
  uniworkCopyDocument(input: unknown): Promise<unknown>
  uniworkPurgeDocument(documentId: unknown): Promise<unknown>
  uniworkCancelUploadDocument(uploadId: string): Promise<void>
  onUniworkUploadProgress(cb: (event: unknown) => void): () => void
  uniworkFolderTree(workspaceId: string): Promise<unknown>
  uniworkListChildren(q: unknown): Promise<unknown>
  uniworkSearchDocuments(q: unknown): Promise<unknown>
  uniworkCreateFolder(i: unknown): Promise<unknown>
  uniworkMoveDocument(i: unknown): Promise<unknown>
  onUniworkTreeChanged(cb: (event: unknown) => void): () => void
  uniworkEnsureMyFolder(workspaceId: string): Promise<unknown>
  uniworkFirstSave(input: unknown): Promise<unknown>
  uniworkFirstSaveOpenAck(path: string): Promise<unknown>
  onUniworkFirstSaveOpen(cb: (request: { path: string }) => void): () => void
  uniworkListSharedByMe(q: unknown): Promise<unknown>
  uniworkListTrash(q: unknown): Promise<unknown>
  uniworkListSources(q: unknown): Promise<unknown>
  uniworkDownloadSource(input: unknown): Promise<unknown>
}

/**
 * The preload with an electron mock, exposing what it hands to the renderer.
 * `reply` is what every `invoke` resolves with (main's answer).
 */
async function loadBridge(reply: unknown) {
  vi.resetModules()
  const handlers = new Map<string, (event: unknown, raw: unknown) => void>()
  const invoked: Array<{ channel: string; args: unknown[] }> = []
  const exposed: Record<string, unknown> = {}
  vi.doMock('electron', () => ({
    contextBridge: {
      exposeInMainWorld: (key: string, value: unknown) => void (exposed[key] = value),
    },
    ipcRenderer: {
      on: (channel: string, cb: (event: unknown, raw: unknown) => void) => {
        handlers.set(channel, cb)
      },
      invoke: async (channel: string, ...args: unknown[]) => {
        invoked.push({ channel, args })
        return reply
      },
      send: () => undefined,
      removeListener: (channel: string, cb: unknown) => {
        if (handlers.get(channel) === cb) handlers.delete(channel)
      },
    },
    webUtils: { getPathForFile: () => '' },
  }))
  await import('../src/preload/index')
  return { bridge: exposed.aiOffice as unknown as ActionsBridge, invoked, handlers }
}

afterEach(() => {
  vi.doUnmock('electron')
  vi.resetModules()
})

describe('the S18 action result crossing the preload (R1-9)', () => {
  it('answers malformed_response for a result of neither shape', async () => {
    const bad: unknown[] = [
      undefined,
      null,
      'x',
      7,
      { ok: true },
      { ok: true, value: 7 },
      { ok: true, value: null },
      { ok: true, value: [] },
      { ok: false },
      { ok: false, error: 7 },
      { ok: false, error: '' },
      { ok: 'yes', value: { id: 'doc_1' } },
    ]
    for (const reply of bad) {
      const { bridge } = await loadBridge(reply)
      expect(await bridge.uniworkRenameDocument('doc_1', 'A.docx')).toEqual({
        ok: false,
        error: 'malformed_response',
      })
    }
  })

  it('passes both well-formed branches through unchanged', async () => {
    const value = { ok: true, value: { id: 'doc_1', title: 'A.docx' } }
    const created = await loadBridge(value)
    expect(await created.bridge.uniworkRenameDocument('doc_1', 'A.docx')).toEqual(value)

    // a field error and a cancelled upload are ordinary strings main may answer
    for (const error of ['forbidden', 'name_too_long', 'upload_cancelled']) {
      const denied = await loadBridge({ ok: false, error })
      expect(await denied.bridge.uniworkArchiveDocument('doc_1')).toEqual({ ok: false, error })
    }
  })
})

describe('the upload cancel and progress of the preload (FX10)', () => {
  it('invokes the cancel channel with the id, never without one', async () => {
    const { bridge, invoked } = await loadBridge(undefined)
    const cancels = () =>
      invoked.filter((call) => call.channel === UNIWORK_DOC_CHANNELS.cancelUpload)
    await bridge.uniworkCancelUploadDocument('up-1')
    expect(cancels()).toEqual([{ channel: UNIWORK_DOC_CHANNELS.cancelUpload, args: ['up-1'] }])
    // a missing or empty id names no upload: nothing is invoked
    await bridge.uniworkCancelUploadDocument('')
    await bridge.uniworkCancelUploadDocument(undefined as unknown as string)
    expect(cancels()).toHaveLength(1)
  })

  it('drops an upload-progress push without an uploadId', async () => {
    const { bridge, handlers } = await loadBridge(undefined)
    const seen: unknown[] = []
    bridge.onUniworkUploadProgress((event) => seen.push(event))
    const push = handlers.get(UNIWORK_DOC_CHANNELS.uploadProgress)!
    // the shape before FX10 (no uploadId) belongs to no upload: dropped
    push({}, { path: 'C:/Q4.docx', loaded: 0, total: 10 })
    push({}, { uploadId: '', path: 'C:/Q4.docx', loaded: 0, total: 10 })
    push({}, { uploadId: 'up-1', path: 'C:/Q4.docx', loaded: 0, total: 10 })
    expect(seen).toEqual([{ uploadId: 'up-1', path: 'C:/Q4.docx', loaded: 0, total: 10 }])
  })

  it('passes a known phase through and omits any other phase (BIGUP-A1)', async () => {
    const { bridge, handlers } = await loadBridge(undefined)
    const seen: unknown[] = []
    bridge.onUniworkUploadProgress((event) => seen.push(event))
    const push = handlers.get(UNIWORK_DOC_CHANNELS.uploadProgress)!
    push({}, { uploadId: 'up-1', path: 'C:/Q4.docx', loaded: 5, total: 10, phase: 'uploading' })
    // BIGUP-A1: the server-verification state must reach the dialog unchanged
    push({}, { uploadId: 'up-1', path: 'C:/Q4.docx', loaded: 10, total: 10, phase: 'checking' })
    // a phase main never defined is dropped, not passed on
    push({}, { uploadId: 'up-1', path: 'C:/Q4.docx', loaded: 10, total: 10, phase: 'nope' })
    push({}, { uploadId: 'up-1', path: 'C:/Q4.docx', loaded: 10, total: 10, phase: 7 })
    push({}, { uploadId: 'up-1', path: 'C:/Q4.docx', loaded: 10, total: 10 })
    expect(seen).toStrictEqual([
      { uploadId: 'up-1', path: 'C:/Q4.docx', loaded: 5, total: 10, phase: 'uploading' },
      { uploadId: 'up-1', path: 'C:/Q4.docx', loaded: 10, total: 10, phase: 'checking' },
      { uploadId: 'up-1', path: 'C:/Q4.docx', loaded: 10, total: 10 },
      { uploadId: 'up-1', path: 'C:/Q4.docx', loaded: 10, total: 10 },
      { uploadId: 'up-1', path: 'C:/Q4.docx', loaded: 10, total: 10 },
    ])
  })
})

describe('the FD-11 folder bridge members (FD11-A-R1-03)', () => {
  it('invokes each of the five folder channels with its argument and guards the reply', async () => {
    const okReply = { ok: true, value: { id: 'fold_1' } }
    const { bridge, invoked } = await loadBridge(okReply)
    invoked.length = 0

    expect(await bridge.uniworkFolderTree('ws_1')).toEqual(okReply)
    expect(await bridge.uniworkListChildren({ workspaceId: 'ws_1', parentId: null })).toEqual(
      okReply,
    )
    expect(
      await bridge.uniworkSearchDocuments({ workspaceId: 'ws_1', query: 'Q4', kind: 'all' }),
    ).toEqual(okReply)
    expect(
      await bridge.uniworkCreateFolder({
        workspaceId: 'ws_1',
        parentId: 'fold_1',
        title: 'Specs',
      }),
    ).toEqual(okReply)
    expect(await bridge.uniworkMoveDocument({ documentId: 'doc_1', parentId: 'fold_1' })).toEqual(
      okReply,
    )

    expect(invoked).toEqual([
      { channel: UNIWORK_DOC_CHANNELS.folderTree, args: ['ws_1'] },
      {
        channel: UNIWORK_DOC_CHANNELS.listChildren,
        args: [{ workspaceId: 'ws_1', parentId: null }],
      },
      {
        channel: UNIWORK_DOC_CHANNELS.searchDocuments,
        args: [{ workspaceId: 'ws_1', query: 'Q4', kind: 'all' }],
      },
      {
        channel: UNIWORK_DOC_CHANNELS.createFolder,
        args: [{ workspaceId: 'ws_1', parentId: 'fold_1', title: 'Specs' }],
      },
      {
        channel: UNIWORK_DOC_CHANNELS.moveDocument,
        args: [{ documentId: 'doc_1', parentId: 'fold_1' }],
      },
    ])
  })

  it('guards onUniworkTreeChanged with asUniworkTreeChanged and removes the subscriber on unsubscribe', async () => {
    const { bridge, handlers } = await loadBridge(undefined)
    const seen: unknown[] = []
    const off = bridge.onUniworkTreeChanged((event) => seen.push(event))
    const push = handlers.get(UNIWORK_DOC_CHANNELS.treeChanged)!

    // malformed payloads without a non-empty string workspaceId are dropped
    push({}, null)
    push({}, {})
    push({}, { workspaceId: '' })
    push({}, { workspaceId: 42 })
    push({}, { workspaceId: 'ws_1', extra: 'ignored' })
    expect(seen).toEqual([{ workspaceId: 'ws_1' }])

    // unsubscribing stops further deliveries
    off()
    push({}, { workspaceId: 'ws_2' })
    expect(seen).toEqual([{ workspaceId: 'ws_1' }])
  })
})

describe('the SAVE-01 first-save bridge members (S01-R1-7)', () => {
  it('invokes the first-save, ensure-my-folder and ack channels with their args', async () => {
    const okReply = { ok: true, value: { id: 'doc_9' } }
    const { bridge, invoked } = await loadBridge(okReply)
    invoked.length = 0

    expect(
      await bridge.uniworkFirstSave({
        tabPath: 'C:/tmp/Draft.docx',
        title: 'Draft.docx',
        workspaceId: 'ws_1',
        target: { kind: 'my_folder' },
      }),
    ).toEqual(okReply)
    expect(await bridge.uniworkEnsureMyFolder('ws_1')).toEqual(okReply)
    await bridge.uniworkFirstSaveOpenAck('C:/tmp/Draft.docx')

    expect(invoked).toEqual([
      {
        channel: UNIWORK_DOC_CHANNELS.firstSave,
        args: [
          {
            tabPath: 'C:/tmp/Draft.docx',
            title: 'Draft.docx',
            workspaceId: 'ws_1',
            target: { kind: 'my_folder' },
          },
        ],
      },
      { channel: UNIWORK_DOC_CHANNELS.ensureMyFolder, args: ['ws_1'] },
      { channel: UNIWORK_DOC_CHANNELS.firstSaveOpenAck, args: ['C:/tmp/Draft.docx'] },
    ])
  })

  it('delivers first-save-open pushes with a non-empty path and drops the rest', async () => {
    const { bridge, handlers } = await loadBridge(undefined)
    const seen: unknown[] = []
    const off = bridge.onUniworkFirstSaveOpen((request) => seen.push(request))
    const push = handlers.get(UNIWORK_DOC_CHANNELS.firstSaveOpen)!

    push({}, null)
    push({}, {})
    push({}, { path: '' })
    push({}, { path: 42 })
    push({}, 'C:/tmp/Draft.docx')
    push({}, { path: 'C:/tmp/Draft.docx', extra: 'ignored' })
    expect(seen).toEqual([{ path: 'C:/tmp/Draft.docx' }])
    // unsubscribing removes the listener itself: nothing remains to push to
    off()
    expect(handlers.get(UNIWORK_DOC_CHANNELS.firstSaveOpen)).toBeUndefined()
  })

  it('guards firstSave answers like every action reply', async () => {
    // a reply of neither branch becomes malformed_response; the first-save
    // error codes pass through verbatim for the dialog to key off
    const bad = await loadBridge({ ok: 'yes' })
    expect(
      await bad.bridge.uniworkFirstSave({
        tabPath: 'C:/tmp/D.docx',
        title: 'D.docx',
        workspaceId: 'ws_1',
        target: { kind: 'my_folder' },
      }),
    ).toEqual({ ok: false, error: 'malformed_response' })

    for (const error of [
      'first_save_flush_failed',
      'first_save_bind_failed',
      'first_save_orphaned',
      'first_save_made_earlier',
      'invalid_destination',
    ]) {
      const denied = await loadBridge({ ok: false, error })
      expect(await denied.bridge.uniworkEnsureMyFolder('ws_1')).toEqual({ ok: false, error })
      expect(
        await denied.bridge.uniworkFirstSave({
          tabPath: 'C:/tmp/D.docx',
          title: 'D.docx',
          workspaceId: 'ws_1',
          target: { kind: 'my_folder' },
        }),
      ).toEqual({ ok: false, error })
    }
  })

  it('routes uniworkListSharedByMe and uniworkListTrash through their IPC channels', async () => {
    const page = { ok: true, value: { documents: [], nextCursor: null } }
    const { bridge, invoked } = await loadBridge(page)
    invoked.length = 0

    expect(
      await bridge.uniworkListSharedByMe({
        workspaceId: 'ws_1',
        format: 'docx',
        updatedBy: 'u_1',
      }),
    ).toEqual(page)
    expect(
      await bridge.uniworkListTrash({
        workspaceId: 'ws_1',
        cursor: 'c_1',
        limit: 25,
      }),
    ).toEqual(page)

    expect(invoked).toEqual([
      {
        channel: UNIWORK_DOC_CHANNELS.listSharedByMe,
        args: [{ workspaceId: 'ws_1', format: 'docx', updatedBy: 'u_1' }],
      },
      {
        channel: UNIWORK_DOC_CHANNELS.listTrash,
        args: [{ workspaceId: 'ws_1', cursor: 'c_1', limit: 25 }],
      },
    ])
  })
})

describe('the document sources bridge (UNI-1961)', () => {
  it('routes uniworkListSources and uniworkDownloadSource through their IPC channels', async () => {
    const reply = { ok: true, value: { items: [], nextCursor: null } }
    const { bridge, invoked } = await loadBridge(reply)
    invoked.length = 0
    expect(await bridge.uniworkListSources({ workspaceId: 'ws_1', type: 'pdf' })).toEqual(reply)
    expect(
      await bridge.uniworkDownloadSource({
        workspaceId: 'ws_1',
        sourceId: 'task:src_1',
        name: 'a.pdf',
      }),
    ).toEqual(reply)
    expect(invoked).toEqual([
      { channel: UNIWORK_DOC_CHANNELS.listSources, args: [{ workspaceId: 'ws_1', type: 'pdf' }] },
      {
        channel: UNIWORK_DOC_CHANNELS.downloadSource,
        args: [{ workspaceId: 'ws_1', sourceId: 'task:src_1', name: 'a.pdf' }],
      },
    ])
  })

  it('a reply of no result shape is malformed_response', async () => {
    const { bridge } = await loadBridge(undefined)
    expect(await bridge.uniworkListSources({ workspaceId: 'ws_1' })).toEqual({
      ok: false,
      error: 'malformed_response',
    })
  })
})

// UNI-2066 WS-A: the trash confirmation reads the impact of a folder through
// uniwork-doc:archive-impact; the renderer dereferences the counts directly, so
// the preload narrows the reply to exactly the typed shape.
describe('the archive-impact bridge (UNI-2066)', () => {
  it('routes uniworkArchiveImpact through its IPC channel with the id', async () => {
    const reply = {
      ok: true,
      value: { tooLarge: false, folders: 1, documents: 4, relocatedCount: 2 },
    }
    const { bridge, invoked } = await loadBridge(reply)
    invoked.length = 0
    expect(await bridge.uniworkArchiveImpact('fold_1')).toEqual(reply)
    expect(invoked).toEqual([{ channel: UNIWORK_DOC_CHANNELS.archiveImpact, args: ['fold_1'] }])
    expect(UNIWORK_DOC_CHANNELS.archiveImpact).toBe('uniwork-doc:archive-impact')
  })

  it('passes a too-large answer and a refusal through', async () => {
    const tooLarge = { ok: true, value: { tooLarge: true } }
    expect(await (await loadBridge(tooLarge)).bridge.uniworkArchiveImpact('f')).toEqual(tooLarge)
    const refused = { ok: false, error: 'forbidden' }
    expect(await (await loadBridge(refused)).bridge.uniworkArchiveImpact('f')).toEqual(refused)
  })

  it('drops keys the type does not name', async () => {
    const { bridge } = await loadBridge({
      ok: true,
      value: { tooLarge: false, folders: 1, documents: 2, relocatedCount: 0, names: ['secret'] },
    })
    expect(await bridge.uniworkArchiveImpact('f')).toEqual({
      ok: true,
      value: { tooLarge: false, folders: 1, documents: 2, relocatedCount: 0 },
    })
  })

  it.each([
    undefined,
    null,
    'x',
    7,
    { ok: true },
    { ok: true, value: null },
    { ok: true, value: [] },
    { ok: true, value: {} },
    { ok: true, value: { tooLarge: false, folders: 1 } },
    { ok: true, value: { tooLarge: false, folders: -1, documents: 2, relocatedCount: 0 } },
    { ok: true, value: { tooLarge: false, folders: 1.5, documents: 2, relocatedCount: 0 } },
    { ok: true, value: { tooLarge: false, folders: 1, documents: 2, relocatedCount: '1' } },
    { ok: true, value: { tooLarge: 'no', folders: 1, documents: 2, relocatedCount: 0 } },
    { ok: false },
    { ok: false, error: '' },
  ])('answers malformed_response for the reply %j', async (reply) => {
    const { bridge } = await loadBridge(reply)
    expect(await bridge.uniworkArchiveImpact('f')).toEqual({
      ok: false,
      error: 'malformed_response',
    })
  })

  it('does not call main for an empty id', async () => {
    const { bridge, invoked } = await loadBridge({ ok: true, value: { tooLarge: true } })
    invoked.length = 0
    expect(await bridge.uniworkArchiveImpact('')).toEqual({ ok: false, error: 'not_found' })
    expect(invoked).toEqual([])
  })
})

describe('SD-D2: the rename call carries the first-save share flag', () => {
  it('forwards who asked as the third argument, with shareWithWorkspace only when asked for', async () => {
    const { bridge, invoked } = await loadBridge({
      ok: true,
      value: { id: 'doc_1', title: 'A.docx' },
    })
    const owner = { accountId: 'acc_1', organizationId: 'org_1' }
    await bridge.uniworkRenameDocument('doc_1', 'A.docx', { ...owner, shareWithWorkspace: true })
    await bridge.uniworkRenameDocument('doc_1', 'B.docx', owner)
    await bridge.uniworkRenameDocument('doc_1', 'C.docx', { ...owner, shareWithWorkspace: false })
    const renames = invoked.filter((i) => i.channel === UNIWORK_DOC_CHANNELS.renameDocument)
    expect(renames.map((r) => r.args)).toEqual([
      ['doc_1', 'A.docx', { ...owner, shareWithWorkspace: true }],
      ['doc_1', 'B.docx', owner],
      ['doc_1', 'C.docx', owner],
    ])
  })
})

// UNI-2078: the copy bridge. It forwards only the three typed keys and narrows the reply to the
// action-result shape like every other action.
describe('the copy-document bridge (UNI-2078)', () => {
  it('routes uniworkCopyDocument through its IPC channel with only the typed keys', async () => {
    const reply = { ok: true, value: { id: 'copy_1', title: 'Plan (copy).docx' } }
    const { bridge, invoked } = await loadBridge(reply)
    invoked.length = 0
    expect(
      await bridge.uniworkCopyDocument({
        documentId: 'doc_1',
        title: 'Plan v2',
        idempotencyKey: 'dialog-open-key-0001',
        parentId: 'fold_evil',
        consent: 'no',
      }),
    ).toEqual(reply)
    expect(invoked).toEqual([
      {
        channel: UNIWORK_DOC_CHANNELS.copyDocument,
        args: [{ documentId: 'doc_1', title: 'Plan v2', idempotencyKey: 'dialog-open-key-0001' }],
      },
    ])
    expect(UNIWORK_DOC_CHANNELS.copyDocument).toBe('uniwork-doc:copy-document')
  })

  it('leaves out a title and a key the caller did not give', async () => {
    const { bridge, invoked } = await loadBridge({ ok: true, value: { id: 'c' } })
    invoked.length = 0
    await bridge.uniworkCopyDocument({ documentId: 'doc_1' })
    expect(invoked[0]!.args).toEqual([{ documentId: 'doc_1' }])
  })

  it('a refusal passes through and a reply of the wrong shape is malformed_response', async () => {
    const refused = { ok: false, error: 'owner_requires_copy' }
    expect(
      await (await loadBridge(refused)).bridge.uniworkCopyDocument({ documentId: 'd' }),
    ).toEqual(refused)
    for (const bad of [
      undefined,
      null,
      'x',
      7,
      { ok: true },
      { ok: true, value: [] },
      { ok: false },
    ]) {
      expect(await (await loadBridge(bad)).bridge.uniworkCopyDocument({ documentId: 'd' })).toEqual(
        {
          ok: false,
          error: 'malformed_response',
        },
      )
    }
  })

  it('a non-object input is refused before any IPC call', async () => {
    const { bridge, invoked } = await loadBridge({ ok: true, value: { id: 'c' } })
    invoked.length = 0
    expect(await bridge.uniworkCopyDocument(undefined)).toEqual({ ok: false, error: 'not_found' })
    expect(await bridge.uniworkCopyDocument({ documentId: 7 })).toEqual({
      ok: false,
      error: 'not_found',
    })
    expect(invoked).toEqual([])
  })
})

// UNI-2078: the purge bridge. It forwards the id only and narrows the reply to the action result.
describe('the purge-document bridge (UNI-2078)', () => {
  it('routes uniworkPurgeDocument through its IPC channel with the id only', async () => {
    const reply = { ok: true, value: { id: 'doc_1' } }
    const { bridge, invoked } = await loadBridge(reply)
    invoked.length = 0
    expect(await bridge.uniworkPurgeDocument('doc_1')).toEqual(reply)
    expect(invoked).toEqual([{ channel: UNIWORK_DOC_CHANNELS.purgeDocument, args: ['doc_1'] }])
    expect(UNIWORK_DOC_CHANNELS.purgeDocument).toBe('uniwork-doc:purge-document')
  })

  it('a refusal passes through and a reply of the wrong shape is malformed_response', async () => {
    const refused = { ok: false, error: 'document_not_in_trash' }
    expect(await (await loadBridge(refused)).bridge.uniworkPurgeDocument('d')).toEqual(refused)
    for (const bad of [
      undefined,
      null,
      'x',
      7,
      { ok: true },
      { ok: true, value: [] },
      { ok: false },
    ]) {
      expect(await (await loadBridge(bad)).bridge.uniworkPurgeDocument('d')).toEqual({
        ok: false,
        error: 'malformed_response',
      })
    }
  })

  it('a non-string or empty id is refused before any IPC call', async () => {
    const { bridge, invoked } = await loadBridge({ ok: true, value: { id: 'c' } })
    invoked.length = 0
    for (const bad of [undefined, null, 7, '', {}]) {
      expect(await bridge.uniworkPurgeDocument(bad)).toEqual({ ok: false, error: 'not_found' })
    }
    expect(invoked).toEqual([])
  })
})
