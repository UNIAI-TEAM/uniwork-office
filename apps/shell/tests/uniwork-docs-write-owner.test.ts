import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryCredentialStore } from './uniwork-auth-fakes'
import type { DeploymentProfile } from '../src/main/uniwork-auth/deployment'
import { AccountManager } from '../src/main/uniwork-auth/manager'
import {
  TransportError,
  type DesktopSession,
  type UniworkTransport,
} from '../src/main/uniwork-auth/transport'
import { createSequentialRunner } from '../src/main/uniwork-docs/folder-upload/sequential-runner'
import type { AppFolderUploadPlan } from '../src/main/uniwork-docs/folder-upload/scan'
import { UniworkDocsService, type ConflictUi } from '../src/main/uniwork-docs/service'

/**
 * UNI-3045: a write goes out only if the account and the organization are still the ones it was
 * started for. Main reads, waits or renews the sign-in before it sends, and another person may
 * sign in meanwhile; the request must not go out under their token.
 */

const ORIGIN = 'https://uniwork.example'
const WS = 'ws_1'
const OWNER = { accountId: 'acc_1', organizationId: 'org_a' }
const REFUSED = { ok: false, error: 'not_signed_in' }

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const envelope = (status: number, code: string) => json(status, { error: { code, message: 'x' } })
const document = (status = 200, extra: Record<string, unknown> = {}) =>
  json(status, {
    document: {
      id: 'doc_1',
      kind: 'file',
      title: 'a.docx',
      workspace_id: WS,
      revision: '2',
      my_level: 'manage',
      visibility: 'private',
      parent_id: null,
      updated_at: '2026-10-22T09:00:00Z',
      file: { filename: 'a.docx', mime_type: 'application/octet-stream' },
      ...extra,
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
  dir = mkdtempSync(join(tmpdir(), 'uniwork-write-owner-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const session = () =>
  json(201, {
    session_id: 'ups_1',
    status: 'open',
    part_size: 8 * 1024 * 1024,
    total_parts: 1,
    completed_parts: [],
    parts: [
      {
        part_number: 1,
        method: 'PUT',
        url: 'https://storage.example/part/1',
        headers: {},
        expires_at: '2099-01-01T00:00:00Z',
      },
    ],
    expires_at: '2099-01-01T00:00:00Z',
  })

interface Seen {
  method: string
  path: string
}

interface Options {
  /** runs as a request arrives, before its answer: the world moves on while main waits */
  onRequest?: (request: Seen) => void | Promise<void>
  /** an answer of its own for a request; undefined = the usual one */
  answer?: (request: Seen) => Response | undefined
  /** runs while a refused token is renewed; the call then goes again, as session-core does */
  renewing?: () => void
  /** who main sees; left out, the fields of `who` */
  accountId?: () => string | undefined
  orgId?: () => string | undefined
  /** the server takes anything over 4 bytes in parts */
  large?: boolean
}

function serviceWith(options: Options = {}) {
  const seen: Seen[] = []
  const who = { accountId: 'acc_1', orgId: 'org_a' as string | null }
  const accountId = options.accountId ?? (() => who.accountId)
  const orgId = options.orgId ?? (() => who.orgId ?? undefined)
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
    identity: () => {
      const account = accountId()
      return account
        ? { accountId: account, deviceSessionId: 'dev_1', deploymentId: 'default' }
        : null
    },
    keystoreLocked: () => false,
    selectedOrg: () => {
      const id = orgId()
      return id ? { id, slug: 'acme' } : null
    },
    authorized: async <T>(call: (token: string) => Promise<T>) => {
      try {
        return await call('tok')
      } catch (error) {
        if (!options.renewing || !(error instanceof TransportError)) throw error
        options.renewing()
        return call('tok2')
      }
    },
    fetch: async (url: string, init: RequestInit) => {
      const request = { method: init.method ?? 'GET', path: new URL(url).pathname }
      // the limits read of an upload is not about a document
      const documents = /\/(documents|upload-sessions|part)\b/.test(request.path)
      if (documents) seen.push(request)
      await options.onRequest?.(request)
      if (options.large) {
        if (request.path === '/api/v1/config') {
          return json(200, {
            limits: { upload_max_bytes: 1 << 26, chunked_upload_threshold_bytes: 4 },
          })
        }
        if (request.path.endsWith('/upload-sessions')) return session()
        if (request.path.startsWith('/part/')) {
          return new Response(null, { status: 200, headers: { ETag: '"e1"' } })
        }
      }
      if (!documents) return envelope(404, 'not_found')
      return options.answer?.(request) ?? document(request.method === 'POST' ? 201 : 200)
    },
    openPath: () => true,
    isPathOpen: () => false,
    pickUploadFile: async () => null,
    pushUploadProgress: () => undefined,
    pushDocRenamed: () => undefined,
    pushTreeChanged: () => undefined,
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
  // the parts go to storage on their own signed addresses, with nobody's token
  const writes = () =>
    seen.filter((request) => request.method !== 'GET' && !request.path.startsWith('/part/'))
  return { service, seen, writes, who }
}

function localFile(name = 'a.docx'): string {
  const path = join(dir, name)
  writeFileSync(path, 'PK\u0003\u0004 not much of a document')
  return path
}

type Call = (service: UniworkDocsService, owner: typeof OWNER) => Promise<unknown>

/** the calls that send at once */
const UNREAD: Array<[string, Call]> = [
  [
    'createFolder',
    (service, owner) =>
      service.createFolder({ workspaceId: WS, parentId: null, title: 'F', ...owner }),
  ],
  [
    'createBlank',
    (service, owner) =>
      service.createDocument({
        workspaceId: WS,
        folderId: null,
        name: 'a.docx',
        format: 'docx',
        ...owner,
      }),
  ],
  [
    'createPage',
    (service, owner) =>
      service.createPage({ workspaceId: WS, folderId: null, name: 'Note', ...owner }),
  ],
  [
    'createFile (upload)',
    (service, owner) =>
      service.uploadDocument({
        workspaceId: WS,
        folderId: null,
        path: localFile(),
        uploadId: 'up_1',
        ...owner,
      }),
  ],
  [
    'createFile (first save)',
    (service, owner) =>
      service.firstSave({
        workspaceId: WS,
        tabPath: localFile('b.docx'),
        title: 'b.docx',
        target: { kind: 'my_folder' },
        ...owner,
      }),
  ],
]

/** the calls that read the document first */
const READ_FIRST: Array<[string, Call]> = [
  [
    'moveDocument',
    (service, owner) => service.moveDocument({ documentId: 'doc_1', parentId: 'fold_1', ...owner }),
  ],
  ['rename', (service, owner) => service.renameDocument('doc_1', 'b.docx', owner)],
  ['copyDocument', (service, owner) => service.copyDocument({ documentId: 'doc_1', ...owner })],
]

const MOVED: Array<[string, Partial<{ accountId: string; orgId: string | null }>]> = [
  ['another account signed in', { accountId: 'acc_2' }],
  ['another organization was selected', { orgId: 'org_b' }],
]

describe('a write goes out for the person and organization that started it', () => {
  describe.each([...UNREAD, ...READ_FIRST])('%s', (_name, call) => {
    it('sends for them', async () => {
      const { service, writes } = serviceWith()
      await call(service, OWNER)
      expect(writes().length).toBeGreaterThan(0)
    })

    it.each(MOVED)('sends nothing when %s after it was started', async (_case, moved) => {
      const { service, writes, who } = serviceWith()
      Object.assign(who, moved)
      expect(await call(service, OWNER)).toEqual(REFUSED)
      expect(writes()).toEqual([])
    })

    it('sends nothing for a caller that does not say who started it', async () => {
      const { service, writes } = serviceWith()
      expect(await call(service, {} as typeof OWNER)).toEqual(REFUSED)
      expect(writes()).toEqual([])
    })

    it('does not show the answer to somebody else', async () => {
      const made = serviceWith({
        onRequest: (request) => {
          if (request.method !== 'GET') made.who.accountId = 'acc_2'
        },
      })
      expect(await call(made.service, OWNER)).toEqual(REFUSED)
    })

    it('does not show the refusal to somebody else', async () => {
      const made = serviceWith({
        answer: (request) => {
          if (request.method === 'GET') return undefined
          made.who.accountId = 'acc_2'
          return envelope(403, 'forbidden')
        },
      })
      expect(await call(made.service, OWNER)).toEqual(REFUSED)
    })
  })

  it.each(UNREAD)(
    '%s is not sent again once the renewed sign-in is not theirs',
    async (_name, call) => {
      const made = serviceWith({
        answer: () => envelope(401, 'unauthorized'),
        renewing: () => void (made.who.accountId = 'acc_2'),
      })
      expect(await call(made.service, OWNER)).toEqual(REFUSED)
      expect(made.writes()).toHaveLength(1)
    },
  )

  it.each(READ_FIRST)(
    '%s sends nothing when the person changes between the read and the write',
    async (_name, call) => {
      const made = serviceWith({
        onRequest: (request) => {
          if (request.method === 'GET') made.who.accountId = 'acc_2'
        },
      })
      expect(await call(made.service, OWNER)).toEqual(REFUSED)
      expect(made.writes()).toEqual([])
    },
  )

  it("moveDocument asks again before the second try after the server's conflict", async () => {
    let reads = 0
    const made = serviceWith({
      onRequest: (request) => {
        if (request.method === 'GET' && ++reads === 2) made.who.accountId = 'acc_2'
      },
      answer: (request) =>
        request.method === 'POST' ? envelope(409, 'revision_conflict') : undefined,
    })
    expect(
      await made.service.moveDocument({ documentId: 'doc_1', parentId: 'fold_1', ...OWNER }),
    ).toEqual(REFUSED)
    expect(made.writes()).toHaveLength(1)
  })

  it('a first save that changed hands between its rename and its move does not move', async () => {
    const made = serviceWith()
    const renamed = await made.service.renameDocument('doc_1', 'b.docx', OWNER)
    expect(renamed).toMatchObject({ ok: true })
    made.who.accountId = 'acc_2'
    expect(
      await made.service.moveDocument({ documentId: 'doc_1', parentId: 'fold_1', ...OWNER }),
    ).toEqual(REFUSED)
    expect(made.writes().map((request) => request.method)).toEqual(['PATCH'])
  })

  /** a file over the threshold: a session is opened, then completed into the document */
  const LARGE: Array<[string, Call]> = [
    [
      'upload',
      (service, owner) =>
        service.uploadDocument({
          workspaceId: WS,
          folderId: 'fold_1',
          path: localFile('big.md'),
          uploadId: 'up_1',
          ...owner,
        }),
    ],
    [
      'first save',
      (service, owner) =>
        service.firstSave({
          workspaceId: WS,
          tabPath: localFile('big.md'),
          title: 'big.md',
          target: { kind: 'folder', folderId: 'fold_1' },
          ...owner,
        }),
    ],
  ]

  describe.each(LARGE)('a large %s', (_name, call) => {
    it('opens and completes its session for them', async () => {
      const { service, writes } = serviceWith({ large: true })
      await call(service, OWNER)
      expect(writes().map((request) => request.path)).toEqual(
        expect.arrayContaining([
          `/api/v1/workspaces/${WS}/documents/upload-sessions`,
          '/api/v1/upload-sessions/ups_1/complete',
        ]),
      )
    })

    it.each(MOVED)('is not completed once %s while its parts went up', async (_case, moved) => {
      const made = serviceWith({
        large: true,
        onRequest: (request) => {
          if (request.method === 'PUT') Object.assign(made.who, moved)
        },
      })
      expect(await call(made.service, OWNER)).toEqual(REFUSED)
      expect(made.writes().filter((request) => request.path.endsWith('/complete'))).toEqual([])
    })
  })

  it('a queued upload sends nothing more once the person changed', async () => {
    const made = serviceWith({
      onRequest: (request) => {
        if (request.method === 'POST') made.who.orgId = 'org_b'
      },
    })
    const files = ['one.docx', 'two.docx', 'three.docx'].map((name, index) => ({
      index,
      path: name,
      size: 10,
    }))
    const paths = files.map((file) => localFile(file.path))
    let uploads = 0
    const runner = createSequentialRunner({
      uploadOne: (input) => made.service.uploadDocument(input),
      cancelOne: () => undefined,
      newUploadId: () => `up_${++uploads}`,
    })
    const done = new Promise<{ failed: number; failures?: { code: string }[] }>((resolve) => {
      runner.start(
        {
          files,
          totals: { files: 3, bytes: 30 },
        } as unknown as AppFolderUploadPlan,
        {
          runId: 'run_1',
          workspaceId: WS,
          parentId: 'fold_1',
          shareWithWorkspace: false,
          ...OWNER,
          filePath: (index) => paths[index]!,
          onProgress: (progress) => {
            if (progress.phase === 'done') resolve(progress)
          },
        },
      )
    })
    const report = await done
    expect(made.writes()).toHaveLength(1)
    // the rest of the batch is not even tried
    expect(uploads).toBe(1)
    expect(report.failed).toBe(3)
    expect(report.failures?.map((failure) => failure.code)).toEqual([
      'not_signed_in',
      'not_signed_in',
      'not_signed_in',
    ])
  })

  it('an organization selected in the account manager stops a move already under way', async () => {
    const session: DesktopSession = {
      accountId: 'acc_1',
      deviceSessionId: 'dev_1',
      sessionId: 'sess_1',
      deploymentId: 'default',
      accessToken: 'at_1',
      refreshToken: 'rt_1',
      expiresIn: 900,
      refreshExpiresIn: 3600,
    }
    let planHeld = false
    const transport = {
      start: vi.fn(async () => ({ authorizationUrl: `${ORIGIN}/auth/desktop/authorize` })),
      exchange: vi.fn(async () => session),
      refresh: vi.fn(async () => session),
      logout: vi.fn(async () => undefined),
      me: vi.fn(async () => ({ id: 'acc_1', email: 'mai@example.com', displayName: 'Mai' })),
      orgs: vi.fn(async () => [
        { id: 'org_a', name: 'Acme', slug: 'acme', role: 'owner', status: 'active' },
        { id: 'org_b', name: 'Beta', slug: 'beta', role: 'member', status: 'active' },
      ]),
      orgMembership: vi.fn(async () => ({ role: 'member' })),
      // the plan of the next organization may take long: nothing waits for it
      billing: vi.fn((orgId: string) =>
        planHeld && orgId === 'org_b'
          ? new Promise<never>(() => undefined)
          : Promise.resolve({ planCode: 'starter', planName: 'S', status: 'active', features: [] }),
      ),
    } satisfies UniworkTransport
    const manager = new AccountManager({
      resolveProfile: () => profile,
      createTransport: () => transport,
      credentials: createMemoryCredentialStore(),
      openBrowser: async () => undefined,
      persistSelectedOrgId: () => undefined,
      readSelectedOrgId: () => ({ accountId: 'acc_1', orgId: 'org_a' }),
    })
    await manager.login()
    const { state } = transport.start.mock.calls.at(-1)![0] as unknown as { state: string }
    await manager.completeCallback(
      `uniwork-office://auth/callback?code=c1&state=${encodeURIComponent(state)}`,
    )
    expect(manager.status().org?.id).toBe('org_a')
    planHeld = true

    const made = serviceWith({
      accountId: () => manager.status().profile?.accountId,
      orgId: () => manager.status().org?.id,
      onRequest: async (request) => {
        if (request.method !== 'GET') return
        void manager.selectOrg('org_b')
        await vi.waitFor(() => expect(manager.status().org?.id).toBe('org_b'))
      },
    })
    expect(
      await made.service.moveDocument({ documentId: 'doc_1', parentId: 'fold_1', ...OWNER }),
    ).toEqual(REFUSED)
    expect(made.writes()).toEqual([])
  })
})
