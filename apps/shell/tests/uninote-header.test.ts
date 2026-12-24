import { describe, expect, it } from 'vitest'
import { createNativeNoteClient } from '../src/main/uninote/client'
import type { UniworkDocsClientOptions } from '../src/main/uniwork-docs/client'

const content = {
  type: 'doc' as const,
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'body marker' }] }],
}
function fixture() {
  let row = {
    id: 'page1',
    workspace_id: 'w1',
    kind: 'page',
    revision: '4',
    my_level: 'edit',
    title: 'Old',
    content,
    icon: '📄',
    visibility: 'restricted',
    updated_by: 'member1',
    updated_at: '2026-01-01T09:00:00Z',
  }
  const writes: unknown[] = [],
    reads: string[] = []
  const response = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const options: UniworkDocsClientOptions = {
    apiOrigin: 'http://127.0.0.1:9400',
    isSignedIn: () => true,
    authorized: async (call) => call('synthetic'),
    fetch: async (url, init) => {
      const path = new URL(String(url)).pathname
      if (init?.method === 'PATCH') {
        const b = JSON.parse(String(init.body))
        writes.push(b)
        if (row.my_level !== 'edit') return response({ error: { code: 'forbidden' } }, 403)
        if (b.revision !== row.revision)
          return response({ error: { code: 'document_revision_conflict' } }, 409)
        if (b.edit_lock_id !== 'held') return response({ error: { code: 'edit_lock_lost' } }, 409)
        row = {
          ...row,
          title: b.title ?? row.title,
          content: b.content,
          icon: b.icon ?? row.icon,
          revision: String(BigInt(row.revision) + 1n),
        }
        return response({ document: row })
      }
      reads.push(path)
      if (path.endsWith('/members'))
        return response({
          members: [
            { user_id: 'member1', display_name: 'Mai' },
            { user_id: 'other', display_name: 'Unrelated' },
          ],
        })
      if (path.endsWith('/shares'))
        return response({ my_level: 'edit', shares: [{ active: true }], links: [] })
      return response({ document: row })
    },
  }
  const open = () => createNativeNoteClient(options, { workspaceId: 'w1', documentId: 'page1' })
  return {
    open,
    reads,
    writes,
    change: (patch: Partial<typeof row>) => {
      row = { ...row, ...patch }
    },
  }
}
describe('native note header', () => {
  it('round-trips content, title and icon in one acknowledged PATCH; clearing remains distinct from omission', async () => {
    const f = fixture(),
      client = f.open(),
      initial = await client.get()
    expect(await client.headerDetails()).toEqual({
      documentId: 'page1',
      updatedBy: 'member1',
      author: 'Mai',
      access: 'shared',
    })
    expect(f.reads.sort()).toEqual([
      '/api/v1/documents/page1',
      '/api/v1/documents/page1/shares',
      '/api/v1/workspaces/w1/members',
    ])
    const saved = await client.save(
      { content, title: 'New', icon: '⭐', revision: initial.revision, key: 'one' },
      'held',
    )
    expect(saved.header.icon).toBe('⭐')
    expect(f.writes).toEqual([
      { revision: '4', title: 'New', icon: '⭐', content, edit_lock_id: 'held' },
    ])
    const again = f.open()
    expect(await again.get()).toMatchObject({
      title: 'New',
      content,
      revision: '5',
      header: { icon: '⭐' },
    })
    const cleared = await again.save({ content, icon: null, revision: '5', key: 'two' }, 'held')
    expect(cleared.header.icon).toBeNull()
    expect(await f.open().get()).toMatchObject({ header: { icon: null } })
    await again.save({ content, revision: '6', key: 'three' }, 'held')
    expect(f.writes.at(-1)).not.toHaveProperty('icon')
  })
  it('ordinary stale, read-only and lost-lock saves cannot acknowledge a header change', async () => {
    const f = fixture(),
      client = f.open(),
      old = await client.get()
    f.change({ revision: '5', title: 'Server title' })
    await expect(
      client.save({ content, icon: '⭐', revision: old.revision, key: 'stale' }, 'held'),
    ).rejects.toThrow()
    expect(await f.open().get()).toMatchObject({ title: 'Server title', header: { icon: '📄' } })
    f.change({ my_level: 'view' })
    expect((await client.get()).editable).toBe(false)
    await expect(
      client.save({ content, icon: null, revision: '5', key: 'refused' }, 'held'),
    ).rejects.toThrow()
    const calls = f.writes.length
    await expect(
      client.save({ content, icon: '⭐', revision: '5', key: 'noLock' }, ''),
    ).rejects.toThrow()
    expect(f.writes).toHaveLength(calls)
  })
})
