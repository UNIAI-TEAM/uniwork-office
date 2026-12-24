import { describe, expect, it, vi } from 'vitest'
import { createNativeNoteClient } from '../src/main/uninote/client'

const ref = { documentId: 'doc_1', workspaceId: 'ws_1' }
const content = {
  type: 'doc' as const,
  content: [
    {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [{ type: 'tableCell', attrs: { colspan: 2 }, content: [{ type: 'paragraph' }] }],
        },
      ],
    },
    { type: 'paragraph', content: [{ type: 'text', text: 'Ghi chú', marks: [{ type: 'bold' }] }] },
  ],
}
const row = {
  id: 'doc_1',
  workspace_id: 'ws_1',
  title: 'Biên bản',
  kind: 'page',
  revision: '9007199254740994',
  content,
  my_level: 'edit',
}
function fixture(doc: Record<string, unknown> = row) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ document: doc }))
  const client = createNativeNoteClient(
    {
      apiOrigin: 'https://uniwork.example',
      fetch,
      isSignedIn: () => true,
      authorized: (fn) => fn('desktop-session'),
    },
    ref,
  )
  return { client, fetch }
}
describe('native UniNote transport', () => {
  it('does not open an admin-only redacted page as a blank document', async () => {
    await expect(
      fixture({ ...row, admin_scope: true, my_level: undefined, content: null }).client.get(),
    ).rejects.toThrow()
  })
  it.each([null, undefined, {}, { type: 'doc', content: 'oops' }, { type: 'doc', content: [] }])(
    'keeps a draft when the server does not acknowledge the body',
    async (ack) => {
      const { client } = fixture({ ...row, content: ack })
      await expect(client.save({ content, revision: '1', key: 'save' }, 'lock_1')).rejects.toThrow()
    },
  )
  it('opens a page without flattening table cells or marks', async () => {
    const { client, fetch } = fixture()
    expect(await client.get()).toMatchObject({ content, editable: true, revision: row.revision })
    expect(fetch.mock.calls[0]?.[0]).toBe('https://uniwork.example/api/v1/documents/doc_1')
  })
  it.each([{ workspace_id: 'other' }, { id: 'other' }, { kind: 'file' }, { content: 'broken' }])(
    'rejects a different target or malformed body instead of opening a blank note',
    async (override) => {
      await expect(fixture({ ...row, ...override }).client.get()).rejects.toThrow()
    },
  )
  it.each([
    { my_level: 'comment' },
    { my_level: 'view' },
    { shelved_at: '2026-12-01' },
    { archived_at: '2026-12-01' },
  ])('keeps the page read-only when the server denies editing', async (override) => {
    expect((await fixture({ ...row, ...override }).client.get()).editable).toBe(false)
  })
  it('sends the exact JSON, base revision and lock via the authenticated desktop transport', async () => {
    const { client, fetch } = fixture()
    const revision = '9007199254740993'
    await client.save({ revision, content, key: 'native-save-1' }, 'lock_1')
    const [, init] = fetch.mock.calls[0]!
    expect(init).toMatchObject({ method: 'PATCH', redirect: 'error', cache: 'no-store' })
    const headers = new Headers(init.headers)
    expect(headers.get('Idempotency-Key')).toBe('native-save-1')
    expect(headers.get('Authorization')).toBe('Bearer desktop-session')
    expect(JSON.parse(String(init.body))).toEqual({ revision, edit_lock_id: 'lock_1', content })
    await expect(client.save({ revision, content, key: 'another' }, '')).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(1)
    await expect(
      client.save({ revision: '9007199254740995', content, key: 'older' }, 'lock_1'),
    ).rejects.toThrow()
  })
  it('confirms a decomposed title that the server stores composed', async () => {
    const title = 'Biên bản họp'
    const { client } = fixture({ ...row, title })
    await expect(
      client.save({ revision: '1', content, title: title.normalize('NFD'), key: 'nfd' }, 'lock_1'),
    ).resolves.toMatchObject({ title })
  })
  it('accepts the unchanged revision the server returns when nothing differs', async () => {
    const { client } = fixture()
    await expect(
      client.save({ revision: row.revision, content, key: 'undone' }, 'lock_1'),
    ).resolves.toMatchObject({ revision: row.revision })
  })
})
