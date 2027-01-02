import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeploymentProfile } from '../src/main/uniwork-auth/deployment'
import { TransportError } from '../src/main/uniwork-auth/transport'
import { UniworkDocsService, type ConflictUi } from '../src/main/uniwork-docs/service'

/**
 * UNI-3045: "Lưu vào thư mục" for a file that came by chat or task: one POST to the workspace on
 * screen, the session looked at again once the server has answered, and its refusal kept apart.
 */

const ORIGIN = 'https://uniwork.example'
const WS = 'ws_1'
const SOURCE = 'chat:att_1'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const envelope = (status: number, code: string) => json(status, { error: { code, message: 'x' } })
const saved = () =>
  json(201, {
    document: {
      id: 'doc_new',
      kind: 'file',
      title: 'bang-cong.xlsx',
      workspace_id: WS,
      revision: '1',
      my_level: 'manage',
      parent_id: null,
      updated_at: '2026-10-22T09:00:00Z',
      file: { filename: 'bang-cong.xlsx', mime_type: 'application/octet-stream' },
    },
  })

const profile: DeploymentProfile = {
  deploymentId: 'default',
  apiOrigin: ORIGIN,
  clientId: 'uniwork-office',
  channel: 'stable',
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'uniwork-save-source-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function serviceWith(
  answer: () => Response | Promise<Response> = saved,
  /** what happens while a refused token is renewed; the call then goes again, as session-core does */
  renewing?: () => void,
) {
  const seen: { method: string; path: string; key: string; body: unknown }[] = []
  const treeChanged = vi.fn()
  const who = { accountId: 'acc_1', signedIn: true, orgId: 'org_a' as string | null }
  const ui: ConflictUi = {
    chooseConflict: vi.fn(async () => 'later'),
    confirmDiscard: vi.fn(async () => false),
    pickCopyPath: vi.fn(async () => null),
    showOpenLatestFailed: vi.fn(),
    showCopyFailed: vi.fn(),
    chooseUnsavedClose: vi.fn(async () => 'cancel'),
  }
  const service = new UniworkDocsService({
    userDataDir: dir,
    appVersion: () => '0.0.0',
    profile: () => profile,
    channel: () => 'stable',
    applyProfile: async () => 'unchanged',
    identity: () =>
      who.signedIn
        ? { accountId: who.accountId, deviceSessionId: 'dev_1', deploymentId: 'default' }
        : null,
    keystoreLocked: () => false,
    selectedOrg: () => (who.orgId ? { id: who.orgId, slug: 'acme' } : null),
    authorized: async <T>(call: (token: string) => Promise<T>) => {
      try {
        return await call('tok')
      } catch (error) {
        if (!renewing || !(error instanceof TransportError)) throw error
        renewing()
        return call('tok2')
      }
    },
    fetch: async (url: string, init: RequestInit) => {
      const headers = (init.headers ?? {}) as Record<string, string>
      seen.push({
        method: init.method ?? 'GET',
        path: new URL(url).pathname,
        key: headers['Idempotency-Key'] ?? '',
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      })
      return answer()
    },
    openPath: () => true,
    isPathOpen: () => false,
    pickUploadFile: async () => null,
    pushUploadProgress: () => undefined,
    pushDocRenamed: () => undefined,
    pushTreeChanged: treeChanged,
    notifyPathRenamed: () => undefined,
    notifyTitleRenamed: () => undefined,
    requestModuleSave: () => true,
    reloadPath: () => undefined,
    activePath: () => undefined,
    stopRuntime: () => undefined,
    ui,
    pushStatus: () => undefined,
    pushLaunch: () => undefined,
    reveal: () => undefined,
  })
  return { service, seen, treeChanged, who }
}

const input = {
  workspaceId: WS,
  sourceId: SOURCE,
  folderId: null as string | null,
  // who the picker was opened by
  accountId: 'acc_1',
  organizationId: 'org_a',
}

describe('service.saveSource', () => {
  it('POSTs to the source of that workspace, with the folder, and pushes tree-changed', async () => {
    const { service, seen, treeChanged } = serviceWith()
    const res = await service.saveSource({ ...input, folderId: 'fold_9' })
    expect(res).toMatchObject({ ok: true, value: { id: 'doc_new' } })
    expect(seen).toEqual([
      {
        method: 'POST',
        path: `/api/v1/workspaces/${WS}/documents/sources/chat%3Aatt_1/save`,
        key: expect.any(String),
        body: { parent_id: 'fold_9' },
      },
    ])
    expect(treeChanged).toHaveBeenCalledWith({ workspaceId: WS })
  })

  it('names no parent for the root of the workspace', async () => {
    const { service, seen } = serviceWith()
    await service.saveSource(input)
    expect(seen[0]!.body).toEqual({})
  })

  it('keeps the key of the screen over a retry, and mints one for a malformed key', async () => {
    const { service, seen } = serviceWith()
    await service.saveSource({ ...input, idempotencyKey: 'one-press-key-0001' })
    await service.saveSource({ ...input, idempotencyKey: 'one-press-key-0001' })
    await service.saveSource({ ...input, idempotencyKey: 'no good' })
    expect(seen[0]!.key).toContain('one-press-key-0001')
    expect(seen[1]!.key).toBe(seen[0]!.key)
    expect(seen[2]!.key).not.toContain('no good')
    expect(seen[2]!.key).toBeTruthy()
  })

  it.each([
    { sourceId: '../x' },
    { sourceId: 7 as unknown as string },
    { workspaceId: 'a/b' },
    { folderId: 'a/b' },
  ])('sends nothing for %j', async (bad) => {
    const { service, seen } = serviceWith()
    expect((await service.saveSource({ ...input, ...bad })).ok).toBe(false)
    expect(seen).toHaveLength(0)
  })

  // main moved on before Home heard of it: no status was pushed, so the epoch is the old one
  it.each([
    ['another account signed in', { accountId: 'acc_2' }],
    // manager.selectOrg sets the organization before it waits for loadEntitlements
    ['another organization was selected', { orgId: 'org_b' }],
    ['no organization is selected', { orgId: null }],
  ])('sends nothing when %s after the picker opened', async (_name, moved) => {
    const { service, seen, who } = serviceWith()
    Object.assign(who, moved)
    expect(await service.saveSource(input)).toEqual({ ok: false, error: 'not_signed_in' })
    expect(seen).toHaveLength(0)
  })

  it.each([
    { accountId: '' },
    { accountId: undefined as unknown as string },
    { organizationId: '' },
    { organizationId: undefined as unknown as string },
  ])('sends nothing for an opener that is missing: %j', async (bad) => {
    const { service, seen, who } = serviceWith()
    // a missing id must not equal a missing selection
    if ('organizationId' in bad) who.orgId = null
    expect(await service.saveSource({ ...input, ...bad })).toEqual({
      ok: false,
      error: 'not_signed_in',
    })
    expect(seen).toHaveLength(0)
  })

  it.each([
    ['the copy', saved],
    ['the refusal', () => envelope(403, 'forbidden')],
  ])('tells nothing of %s once another organization is selected', async (_name, result) => {
    let answer!: (res: Response) => void
    const { service, seen, treeChanged, who } = serviceWith(
      () => new Promise<Response>((resolve) => (answer = resolve)),
    )
    const pending = service.saveSource(input)
    await vi.waitFor(() => expect(seen).toHaveLength(1))
    who.orgId = 'org_b'
    answer(result())
    expect(await pending).toEqual({ ok: false, error: 'not_signed_in' })
    expect(treeChanged).not.toHaveBeenCalled()
  })

  it('sends nothing again when another organization was selected before the second send', async () => {
    const who: { change?: () => void } = {}
    const made = serviceWith(
      () => envelope(401, 'unauthorized'),
      () => who.change!(),
    )
    who.change = () => void (made.who.orgId = 'org_b')
    expect(await made.service.saveSource(input)).toEqual({ ok: false, error: 'not_signed_in' })
    expect(made.seen).toHaveLength(1)
  })

  it.each([
    [422, 'source_not_saveable', 'source_not_saveable'],
    [403, 'forbidden', 'permission_revoked'],
    [413, 'file_too_large', 'too_large'],
    [409, 'quota_exceeded', 'quota_exceeded'],
    [500, 'internal', 'server_error'],
  ])('keeps the refusal %i %s', async (status, code, error) => {
    const { service, treeChanged } = serviceWith(() => envelope(status, code))
    expect(await service.saveSource(input)).toMatchObject({ ok: false, error })
    expect(treeChanged).not.toHaveBeenCalled()
  })

  it.each([
    ['another account', (who: { accountId: string }) => void (who.accountId = 'acc_2')],
    ['a sign-out', (who: { signedIn: boolean }) => void (who.signedIn = false)],
  ])('answers nothing of the copy after %s while it ran', async (_name, change) => {
    let answer!: (res: Response) => void
    const { service, seen, treeChanged, who } = serviceWith(
      () => new Promise<Response>((resolve) => (answer = resolve)),
    )
    const pending = service.saveSource(input)
    await vi.waitFor(() => expect(seen).toHaveLength(1))
    change(who)
    answer(saved())
    expect(await pending).toEqual({ ok: false, error: 'not_signed_in' })
    expect(treeChanged).not.toHaveBeenCalled()
  })

  it('tells nothing of a refusal once another account is signed in', async () => {
    let answer!: (res: Response) => void
    const { service, seen, who } = serviceWith(
      () => new Promise<Response>((resolve) => (answer = resolve)),
    )
    const pending = service.saveSource(input)
    await vi.waitFor(() => expect(seen).toHaveLength(1))
    who.accountId = 'acc_2'
    answer(envelope(403, 'forbidden'))
    expect(await pending).toEqual({ ok: false, error: 'not_signed_in' })
  })

  it('sends again after a renewed sign-in of the same person, with the same key', async () => {
    let refused = false
    const { service, seen } = serviceWith(
      () => (refused ? saved() : ((refused = true), envelope(401, 'unauthorized'))),
      () => {},
    )
    expect(await service.saveSource(input)).toMatchObject({ ok: true })
    expect(seen).toHaveLength(2)
    expect(seen[1]!.key).toBe(seen[0]!.key)
  })

  it('sends nothing again when another account signed in before the second send', async () => {
    const who: { change?: () => void } = {}
    const made = serviceWith(
      () => envelope(401, 'unauthorized'),
      () => who.change!(),
    )
    who.change = () => void (made.who.accountId = 'acc_2')
    expect(await made.service.saveSource(input)).toEqual({ ok: false, error: 'not_signed_in' })
    expect(made.seen).toHaveLength(1)
    expect(made.treeChanged).not.toHaveBeenCalled()
  })

  it('takes a 201 with no revision for no success', async () => {
    const { service, treeChanged } = serviceWith(() =>
      json(201, {
        document: { id: 'doc_new', kind: 'file', title: 'x.xlsx', workspace_id: WS },
      }),
    )
    expect((await service.saveSource(input)).ok).toBe(false)
    expect(treeChanged).not.toHaveBeenCalled()
  })

  it('says the folder is archived, and names the depth cap of a tree too deep', async () => {
    const shelved = serviceWith(() => envelope(409, 'document_shelved'))
    expect(await shelved.service.saveSource(input)).toMatchObject({
      ok: false,
      error: 'document_shelved',
    })
    const deep = serviceWith(() => envelope(422, 'document_too_deep'))
    expect(await deep.service.saveSource(input)).toMatchObject({
      ok: false,
      error: 'document_too_deep',
      max: 20,
    })
  })
})
