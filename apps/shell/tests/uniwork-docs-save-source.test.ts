import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeploymentProfile } from '../src/main/uniwork-auth/deployment'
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

function serviceWith(answer: () => Response | Promise<Response> = saved) {
  const seen: { method: string; path: string; key: string; body: unknown }[] = []
  const treeChanged = vi.fn()
  const who = { accountId: 'acc_1', signedIn: true }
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
    selectedOrg: () => ({ id: 'org_a', slug: 'acme' }),
    authorized: <T>(call: (token: string) => Promise<T>) => call('tok'),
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

const input = { workspaceId: WS, sourceId: SOURCE, folderId: null as string | null }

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
})
