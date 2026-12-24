import { describe, it, expect, vi } from 'vitest'
import { createNativeNoteClient } from '../src/main/uninote/client'
import { createNoteActions } from '../src/main/uninote/document-actions'

const ref = { workspaceId: 'ws', documentId: 'note' }
function fixture(level: string, respond: (path: string) => unknown) {
  const fetch = vi.fn(async (url: string) => {
    const path = new URL(url).pathname
    if (path === '/api/v1/documents/note')
      return Response.json({
        document: {
          workspace_id: 'ws',
          id: 'note',
          kind: 'page',
          title: 'Note',
          revision: '1',
          my_level: level,
        },
      })
    return Response.json(respond(path))
  })
  const options = {
    apiOrigin: 'https://example.invalid',
    authorized: <T>(call: (t: string) => Promise<T>) => call('fake'),
    isSignedIn: () => true,
    fetch,
  }
  const client = createNativeNoteClient(options, ref)
  return {
    actions: createNoteActions(options, ref, async () => (await client.get()).actions),
    fetch,
  }
}
describe('bound note panels', () => {
  it('rejects a discussion acknowledgement for another page or different body', async () => {
    for (const [document_id, body] of [
      ['other', 'hello'],
      ['note', 'other body'],
    ]) {
      const { actions } = fixture('comment', () => ({
        comment: { id: 'c', document_id, kind: 'discussion', body },
      }))
      await expect(actions.post('hello')).rejects.toMatchObject({ code: 'malformed_response' })
    }
  })
  it('confirms a post whose outer white space the server removes', async () => {
    const { actions, fetch } = fixture('comment', () => ({
      comment: { id: 'c', document_id: 'note', kind: 'discussion', body: 'hello\nthere' },
    }))
    expect(await actions.post('  hello\nthere\n')).toBe('c')
    const sent = (fetch.mock.calls as unknown as [string, RequestInit?][]).find(
      ([, init]) => init?.method === 'POST',
    )
    expect(JSON.parse(String(sent?.[1]?.body))).toMatchObject({ body: 'hello\nthere' })
  })
  it('never treats a share preview or an unrelated result as a confirmed grant', async () => {
    for (const ack of [
      { dry_run: true, results: [{ index: 0, status: 'granted' }] },
      { results: [{ index: 1, status: 'granted' }] },
      { results: [{ index: 0, status: 'revoked' }] },
    ]) {
      const { actions } = fixture('manage', (p) =>
        p.endsWith('/share-candidates')
          ? { items: [{ principal_type: 'user', principal_id: 'person', name: 'Reader' }] }
          : ack,
      )
      await expect(actions.invite({ query: 'Reader', person: 'person' })).rejects.toMatchObject({
        code: 'malformed_response',
      })
    }
  })
  it('refuses a group or a stale candidate before sending a grant', async () => {
    const { actions, fetch } = fixture('manage', () => ({
      items: [{ principal_type: 'workspace', principal_id: 'group', name: 'Everybody' }],
    }))
    await expect(actions.invite({ query: 'Everybody', person: 'group' })).rejects.toMatchObject({
      code: 'forbidden',
    })
    expect(fetch.mock.calls.some(([u]) => new URL(u).pathname.endsWith('/access'))).toBe(false)
  })
  it('does not return other principals or grant creation controls to a reader', async () => {
    const { actions } = fixture('view', () => ({
      my_level: 'manage',
      shares: [{ id: 'g', principal_type: 'user', principal_id: 'secret', level: 'view' }],
    }))
    expect(await actions.access()).toMatchObject({ details: { invite: false }, grants: null })
  })
  it('names the people who hold a grant, keeping the id of an unknown principal', async () => {
    const grant = (id: string, principal_type: string, principal_id: string) => ({
      id,
      principal_type,
      principal_id,
      level: 'edit',
    })
    const { actions } = fixture('manage', (p) =>
      p === '/api/v1/workspaces/ws/members'
        ? { members: [{ user_id: 'member1', display_name: 'Mai' }] }
        : {
            my_level: 'manage',
            shares: [grant('g1', 'user', 'member1'), grant('g2', 'user', 'gone')],
          },
    )
    expect((await actions.access()).grants).toEqual([
      { id: 'g1', principal: 'Mai', level: 'edit' },
      { id: 'g2', principal: 'gone', level: 'edit' },
    ])
  })
  it('still lists the grants when the member names cannot be read', async () => {
    const { actions } = fixture('manage', (p) =>
      p.endsWith('/members')
        ? { error: 'unavailable' }
        : {
            my_level: 'manage',
            shares: [{ id: 'g', principal_type: 'user', principal_id: 'member1', level: 'view' }],
          },
    )
    expect((await actions.access()).grants).toEqual([
      { id: 'g', principal: 'member1', level: 'view' },
    ])
  })
})
