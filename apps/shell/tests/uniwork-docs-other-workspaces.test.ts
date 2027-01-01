import { describe, expect, it, vi } from 'vitest'
import { createUniworkDocsClient, type FetchLike } from '../src/main/uniwork-docs/client'
import { parseOtherWorkspaces } from '../src/main/uniwork-docs/parse'

/**
 * UNI-3045: `GET /workspaces/{ws}/documents/from-other-workspaces`, what others put in front of
 * the person from other workspaces. Lenient row by row as the web; a body that is not a list
 * fails closed, and only `searchable: true` says the server takes `q`.
 */

const ORIGIN = 'https://uniwork.example'
const ROUTE = `${ORIGIN}/api/v1/workspaces/ws_1/documents/from-other-workspaces`
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function setup(body: unknown = { items: [] }, status = 200) {
  const seen: string[] = []
  const fetch = vi.fn<FetchLike>(async (url) => {
    seen.push(url)
    return json(status, body)
  })
  const api = createUniworkDocsClient({
    apiOrigin: ORIGIN,
    authorized: <T>(call: (t: string) => Promise<T>) => call('tok'),
    isSignedIn: () => true,
    fetch,
  })
  return { api, seen }
}

const source = { kind: 'chat', id: 'room-1', title: 'khoi-kho' }
const fileRow = {
  kind: 'file',
  source_file_id: 'chat:att-1',
  name: 'bang-cong.xlsx',
  mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  extension: 'xlsx',
  size_bytes: 120,
  can_open_in_app: true,
  can_save: true,
  source,
  sent_by: { id: 'u-2', name: 'Trần Hà' },
  sent_at: '2026-10-20T03:00:00Z',
  my_level: 'view',
}
const documentRow = {
  kind: 'document',
  name: 'Kế hoạch.docx',
  document: {
    id: 'doc-1',
    workspace_id: 'ws_2',
    workspace: { id: 'ws_2', name: 'Khối Kho', slug: 'kho' },
    title: 'Kế hoạch.docx',
    kind: 'file',
    updated_at: '2026-10-19T03:00:00Z',
    my_level: 'view',
  },
  source: { kind: 'share', id: 'ws_2', title: 'Khối Kho' },
  sent_at: '2026-10-19T04:00:00Z',
  my_level: 'edit',
}

describe('the request', () => {
  it('asks with nothing but a page size', async () => {
    const { api, seen } = setup()
    await api.listOtherWorkspaces({ workspaceId: 'ws_1' })
    await api.listOtherWorkspaces({ workspaceId: 'ws_1', limit: 4 })
    expect(seen).toEqual([`${ROUTE}?limit=50`, `${ROUTE}?limit=4`])
  })

  it('sends the source, one type= per pick, the words and the cursor', async () => {
    const { api, seen } = setup()
    await api.listOtherWorkspaces({
      workspaceId: 'ws_1',
      source: 'meeting',
      types: ['docx', 'pdf'],
      q: '  biên bản ',
      cursor: 'c1',
    })
    const url = new URL(seen[0]!)
    expect(url.searchParams.get('source')).toBe('meeting')
    expect(url.searchParams.getAll('type')).toEqual(['docx', 'pdf'])
    expect(url.searchParams.get('q')).toBe('biên bản')
    expect(url.searchParams.get('cursor')).toBe('c1')
  })

  it('leaves out a source it does not know and empty words', async () => {
    const { api, seen } = setup()
    await api.listOtherWorkspaces({ workspaceId: 'ws_1', source: 'email', q: '   ' })
    expect(seen).toEqual([`${ROUTE}?limit=50`])
  })

  // the route is read by its HTTP status, whatever the body says
  it.each([404, 501])('%i leaves nothing to list, as the web reads it', async (status) => {
    // an older server answers its bare 404, with no UniWork envelope
    for (const body of ['404 page not found', { error: { code: 'not_found' } }]) {
      const { api } = setup(body, status)
      for (const cursor of [undefined, 'c2']) {
        expect(await api.listOtherWorkspaces({ workspaceId: 'ws_1', cursor })).toEqual({
          items: [],
          nextCursor: null,
          searchable: false,
          gone: true,
        })
      }
    }
  })

  it.each([
    [403, { error: { code: 'forbidden' } }, 'forbidden'],
    [403, {}, 'forbidden'],
    [403, { error: { code: 'member_deactivated' } }, 'member_deactivated'],
    [403, { error: { code: 'organization_suspended' } }, 'organization_suspended'],
    [410, {}, 'forbidden'],
    [410, { error: { code: 'workspace_deletion_scheduled' } }, 'forbidden'],
  ])('%i %o is a refusal', async (status, body, code) => {
    const { api } = setup(body, status)
    await expect(api.listOtherWorkspaces({ workspaceId: 'ws_1' })).rejects.toMatchObject({
      code,
      status,
    })
  })

  it('another failure stays a failure', async () => {
    const { api } = setup({}, 502)
    await expect(api.listOtherWorkspaces({ workspaceId: 'ws_1' })).rejects.toMatchObject({
      code: 'server_error',
    })
  })
})

describe('the answer', () => {
  it('reads a document row with its workspace and the level of the list', () => {
    const page = parseOtherWorkspaces({ items: [documentRow], next_cursor: 'n1' }, 'ws_1')
    expect(page.nextCursor).toBe('n1')
    expect(page.searchable).toBe(false)
    expect(page.items).toEqual([
      expect.objectContaining({
        kind: 'document',
        facts: {
          source: 'share',
          title: 'Khối Kho',
          sentBy: null,
          sentAt: '2026-10-19T04:00:00Z',
          level: 'edit',
        },
        document: expect.objectContaining({
          id: 'doc-1',
          workspaceId: 'ws_2',
          workspaceName: 'Khối Kho',
          workspaceSlug: 'kho',
          myLevel: 'edit',
          canEdit: true,
          canManage: false,
        }),
      }),
    ])
  })

  it('reads a file of a chat or a task as a source row', () => {
    const task = { ...fileRow, source_file_id: 'task:att-2', can_save: undefined }
    const page = parseOtherWorkspaces(
      { items: [fileRow, { ...task, source: { kind: 'task', id: 't-1', title: 'KHO-1' } }] },
      'ws_1',
    )
    expect(page.items[0]).toEqual({
      kind: 'file',
      facts: {
        source: 'chat',
        title: 'khoi-kho',
        sentBy: { id: 'u-2', name: 'Trần Hà' },
        sentAt: '2026-10-20T03:00:00Z',
        level: 'view',
      },
      file: {
        id: 'chat:att-1',
        source: 'chat',
        parent: { kind: 'chat_channel', id: 'room-1', title: 'khoi-kho' },
        name: 'bang-cong.xlsx',
        mimeType: fileRow.mime_type,
        extension: 'xlsx',
        sizeBytes: 120,
        updatedAt: '2026-10-20T03:00:00Z',
        owner: { id: 'u-2', name: 'Trần Hà' },
        canOpenInApp: true,
        canSave: true,
      },
    })
    const second = page.items[1]!
    expect(second.kind === 'file' && second.file.parent.kind).toBe('task')
    // absent means false: Save is never offered on a row the server did not vouch for
    expect(second.kind === 'file' && second.file.canSave).toBe(false)
  })

  it('drops a row it cannot act on, never guessing', () => {
    const page = parseOtherWorkspaces(
      {
        items: [
          { ...fileRow, source: { kind: 'email', id: 'm-1', title: 'x' } },
          { ...fileRow, source: { kind: 'meeting', id: 'm-1', title: 'x' } },
          { ...fileRow, source_file_id: '' },
          // an id the download route does not take, and one of the other source
          { ...fileRow, source_file_id: 'att-1' },
          { ...fileRow, source_file_id: 'task:att-1' },
          { ...documentRow, document: undefined },
          { ...fileRow, kind: 'link' },
          { ...documentRow, document: { ...documentRow.document, kind: 'canvas' } },
        ],
      },
      'ws_1',
    )
    expect(page.items).toEqual([])
  })

  it('only true says the server can search', () => {
    expect(parseOtherWorkspaces({ items: [], searchable: true }, 'ws_1').searchable).toBe(true)
    expect(parseOtherWorkspaces({ items: [], searchable: 'true' }, 'ws_1').searchable).toBe(false)
    expect(parseOtherWorkspaces({ items: [] }, 'ws_1').searchable).toBe(false)
  })

  it('fails closed on a body that is not a list', () => {
    for (const raw of [
      null,
      {},
      { items: 'x' },
      { items: [], next_cursor: 3 },
      { items: [null] },
    ]) {
      expect(() => parseOtherWorkspaces(raw, 'ws_1')).toThrow()
    }
  })
})
