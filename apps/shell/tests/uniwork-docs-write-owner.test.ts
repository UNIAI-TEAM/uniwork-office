import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { readFile } from 'node:fs/promises'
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
import type { FolderUploadRunProgress } from '../src/main/uniwork-docs/folder-upload/runner-port'
import type { AppFolderUploadPlan } from '../src/main/uniwork-docs/folder-upload/scan'
import { UniworkDocsService, type ConflictUi } from '../src/main/uniwork-docs/service'
import { FIRST_SAVES_STORE_REGISTRATION, firstSaveKey } from '../src/main/uniwork-sync/first-saves'
import { createSafeStorageKeyProvider } from '../src/main/uniwork-sync/keys'
import { createSyncStoreAccess } from '../src/main/uniwork-sync/session-store'
import { createStoreLayer } from '../src/main/uniwork-sync/store'
import { SYNC_STORE_REGISTRATIONS } from '../src/main/uniwork-sync/session-store'
import {
  UPLOAD_SESSIONS_STORE_REGISTRATION,
  uploadSessionKey,
} from '../src/main/uniwork-sync/upload-sessions'
import { pathKey } from '../src/shared/path-key'
import { createLockableSafeStorage } from '../src/main/uniwork-sync/test-kit/compliance'

/**
 * UNI-3045: a write goes out only if the account and the organization are still the ones it was
 * started for. Main reads, waits or renews the sign-in before it sends, and another person may
 * sign in meanwhile; the request must not go out under their token.
 */

const ORIGIN = 'https://uniwork.example'
const WS = 'ws_1'
const OWNER = { accountId: 'acc_1', organizationId: 'org_a' }
const REFUSED = { ok: false, error: 'not_signed_in' }

const CONTENT = 'PK\u0003\u0004 not much of a document'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const envelope = (status: number, code: string) => json(status, { error: { code, message: 'x' } })
const document = (status = 200, extra: Record<string, unknown> = {}) =>
  json(status, {
    document: {
      organization_id: 'org_a',
      current_version: 1,
      id: 'doc_1',
      kind: 'file',
      title: 'a.docx',
      workspace_id: WS,
      revision: '1',
      my_level: 'manage',
      visibility: 'private',
      parent_id: null,
      updated_at: '2026-10-22T09:00:00Z',
      file: {
        filename: 'a.docx',
        mime_type: 'application/octet-stream',
        version: 1,
        size_bytes: CONTENT.length,
        checksum_sha256: createHash('sha256').update(CONTENT).digest('hex'),
      },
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

const session = (parts = 1) =>
  json(201, {
    session_id: 'ups_1',
    status: 'open',
    part_size: Math.ceil(CONTENT.length / parts),
    total_parts: parts,
    completed_parts: [],
    parts: Array.from({ length: parts }, (_, index) => ({
      part_number: index + 1,
      method: 'PUT',
      url: `https://storage.example/part/${index + 1}`,
      headers: {},
      expires_at: '2099-01-01T00:00:00Z',
    })),
    expires_at: '2099-01-01T00:00:00Z',
  })

interface Seen {
  method: string
  path: string
  key?: string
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
  /** the server takes anything over 4 bytes, in this many parts */
  large?: number
  /** an editor holds the local file: runs when main asks it to write, before it answers */
  flushing?: () => void
  /** runs as main looks whether a local copy is open, in the middle of following a new title */
  looking?: () => void
  /** runs once a file of the sync store is read, before its bytes are handed on */
  storeRead?: (path: string) => void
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
  const layer = createStoreLayer({
    root: join(dir, 'sync-store'),
    keys: createSafeStorageKeyProvider({
      safeStorage: createLockableSafeStorage(),
      dir: join(dir, 'sync-store-keys'),
    }),
    budgetBytes: 1 << 20,
    clock: () => Date.now(),
    fs: {
      readFile: async (path) => {
        const bytes = await readFile(path)
        options.storeRead?.(path)
        return bytes
      },
    },
  })
  for (const registration of SYNC_STORE_REGISTRATIONS) layer.register(registration)
  const scope = () => ({ deploymentId: 'default', accountId: accountId() ?? '' })
  const syncStore = createSyncStoreAccess({ layer, scope })
  /** the first saves (or upload sessions) the store of whoever is signed in remembers */
  const records = async (store = FIRST_SAVES_STORE_REGISTRATION.name) => {
    const open = await layer.open(scope())
    if (open.kind !== 'ok') throw new Error(open.kind)
    return open.store.records(store)
  }
  const attempts = async (store?: string) => (await (await records(store)).values!()).length
  /** what the windows were told */
  const told: string[] = []
  const service: UniworkDocsService = new UniworkDocsService({
    syncStore,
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
      const headers = (init.headers ?? {}) as Record<string, string>
      const request = {
        method: init.method ?? 'GET',
        path: new URL(url).pathname,
        key: headers['Idempotency-Key'],
      }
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
        if (request.path.endsWith('/upload-sessions')) {
          return options.answer?.(request) ?? session(options.large)
        }
        if (request.path.startsWith('/part/')) {
          const done = new Response(null, { status: 200, headers: { ETag: '"e1"' } })
          return options.answer?.(request) ?? done
        }
      }
      if (!documents) return envelope(404, 'not_found')
      return options.answer?.(request) ?? document(request.method === 'POST' ? 201 : 200)
    },
    openPath: () => true,
    isPathOpen: () => {
      options.looking?.()
      return !!options.flushing
    },
    pickUploadFile: async () => null,
    pushUploadProgress: () => void told.push('progress'),
    pushDocRenamed: () => undefined,
    pushTreeChanged: () => void told.push('tree'),
    notifyPathRenamed: () => void told.push('path'),
    notifyTitleRenamed: () => void told.push('title'),
    requestModuleSave: (path) => {
      options.flushing?.()
      queueMicrotask(() => service.onUserSave(path))
      return true
    },
    reloadPath: () => undefined,
    activePath: () => undefined,
    stopRuntime: () => undefined,
    ui,
    pushStatus: () => void told.push('status'),
    pushLaunch: () => undefined,
    reveal: () => undefined,
  })
  // the parts go to storage on their own signed addresses, with nobody's token; the lock of a
  // bound copy is the editor's
  const writes = () =>
    seen.filter(
      (request) =>
        request.method !== 'GET' &&
        !request.path.startsWith('/part/') &&
        !request.path.includes('lock'),
    )
  return { service, seen, writes, who, told, attempts, records }
}

function localFile(name = 'a.docx'): string {
  const path = join(dir, name)
  writeFileSync(path, CONTENT)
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
          if (request.method === 'GET') return
          made.who.accountId = 'acc_2'
          made.told.length = 0
        },
      })
      expect(await call(made.service, OWNER)).toEqual(REFUSED)
      expect(made.told).toEqual([])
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
      const { service, writes } = serviceWith({ large: 1 })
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
        large: 1,
        onRequest: (request) => {
          if (request.method === 'PUT') Object.assign(made.who, moved)
        },
      })
      expect(await call(made.service, OWNER)).toEqual(REFUSED)
      expect(made.writes().filter((request) => request.path.endsWith('/complete'))).toEqual([])
    })
  })

  const firstSave = (service: UniworkDocsService, owner = OWNER) =>
    service.firstSave({
      workspaceId: WS,
      tabPath: join(dir, 'b.docx'),
      title: 'b.docx',
      target: { kind: 'my_folder' },
      ...owner,
    })
  const THEIRS = { accountId: 'acc_2', organizationId: 'org_a' }
  const held = () => {
    let release = () => undefined as void
    const gate = new Promise<void>((resolve) => (release = resolve))
    return { gate, release: () => release() }
  }

  describe('a first save of a file whose save already runs', () => {
    it('joins it for the one who started it', async () => {
      localFile('b.docx')
      const { gate, release } = held()
      const made = serviceWith({
        onRequest: (request) => (request.method === 'POST' ? gate : undefined),
      })
      const first = firstSave(made.service)
      const second = firstSave(made.service)
      await vi.waitFor(() => expect(made.writes()).toHaveLength(1))
      release()
      expect(await first).toMatchObject({ ok: true })
      expect(await second).toMatchObject({ ok: true })
      expect(made.writes()).toHaveLength(1)
    })

    it('tells nothing of it to a dialog of somebody else', async () => {
      localFile('b.docx')
      const { gate, release } = held()
      const made = serviceWith({
        onRequest: (request) => (request.method === 'POST' ? gate : undefined),
      })
      const first = firstSave(made.service)
      const old = firstSave(made.service, THEIRS)
      release()
      expect(await old).toEqual(REFUSED)
      expect(await first).toMatchObject({ ok: true })
    })

    it('starts a save of its own for the next one signed in', async () => {
      localFile('b.docx')
      const { gate, release } = held()
      const made = serviceWith({
        onRequest: (request) => (request.method === 'POST' ? gate : undefined),
      })
      const first = firstSave(made.service)
      await vi.waitFor(() => expect(made.writes()).toHaveLength(1))
      made.who.accountId = 'acc_2'
      const next = firstSave(made.service, THEIRS)
      release()
      expect(await first).toEqual(REFUSED)
      expect(await next).toMatchObject({ ok: true })
      expect(made.writes()).toHaveLength(2)
    })
  })

  it('a save started again after a switch and back waits for the one still under way', async () => {
    const original = localFile('b.docx')
    const { gate, release } = held()
    let reading = false
    const made = serviceWith({
      onRequest: (request) => {
        if (request.method !== 'GET' || !request.path.endsWith('/doc_1') || reading) return
        reading = true
        return gate
      },
    })
    const first = firstSave(made.service)
    await vi.waitFor(() => expect(reading).toBe(true))
    for (const org of ['org_b', 'org_a']) {
      made.who.orgId = org
      made.service.noteSelectedOrg(org)
    }
    const second = firstSave(made.service)
    // time enough to finish for one that waits for nobody
    await Promise.race([second, new Promise((resolve) => setTimeout(resolve, 400))])
    // the person goes on editing: the bound copy when there is one, or else the file
    const store = made.service.store.dirFor('default', 'acc_1', 'doc_1')
    const copies = (() => {
      try {
        return readdirSync(store).filter((name) => name.endsWith('.docx'))
      } catch {
        return []
      }
    })()
    const edited = copies[0] ? join(store, copies[0]) : original
    writeFileSync(edited, 'edited meanwhile')
    release()
    expect(await first).toEqual(REFUSED)
    const answer = await second
    expect(readFileSync(edited, 'utf8')).toBe('edited meanwhile')
    // it finds the document the first one bound
    expect(answer).toMatchObject({ ok: false, error: 'conflict' })
    expect(made.writes()).toHaveLength(1)
  })

  it('a save that fails to bind after a switch of organization leaves one document', async () => {
    const path = localFile('b.docx')
    const ids = new Map<string, string>()
    const trashed = new Set<string>()
    const server = (request: Seen) => {
      if (request.path.endsWith('/archive')) {
        trashed.add(request.path.split('/').at(-2)!)
        return document(200)
      }
      if (!request.path.endsWith('/documents/files')) return undefined
      const id = ids.get(request.key!) ?? `doc_${ids.size + 1}`
      ids.set(request.key!, id)
      return document(201, { id })
    }
    let reads = 0
    const made = serviceWith({
      answer: (request) => {
        if (request.method === 'GET' && request.path.endsWith('/doc_1') && ++reads === 1) {
          made.who.orgId = 'org_b'
          return envelope(500, 'internal')
        }
        return server(request)
      },
    })
    expect(await firstSave(made.service)).toEqual(REFUSED)
    // the same person saves the same file in the other organization, which does not take it now
    const elsewhere = serviceWith({ orgId: () => 'org_b', answer: () => envelope(503, 'busy') })
    expect(
      await elsewhere.service.firstSave({
        workspaceId: 'ws_2',
        tabPath: path,
        title: 'b.docx',
        target: { kind: 'my_folder' },
        accountId: 'acc_1',
        organizationId: 'org_b',
      }),
    ).toMatchObject({ ok: false })
    // and goes back after a restart
    const back = serviceWith({
      answer: (request) => {
        const id = request.path.split('/').at(-1)!
        return request.method === 'GET' && id.startsWith('doc_')
          ? document(200, { id })
          : server(request)
      },
    })
    expect(await firstSave(back.service)).toMatchObject({ ok: true })
    expect([...new Set(ids.values())].filter((id) => !trashed.has(id))).toHaveLength(1)
  })

  describe('the upload session an earlier try left', () => {
    /** each account has one of this file, for another folder */
    const leftBehind = async (path: string) => {
      for (const accountId of ['acc_1', 'acc_2']) {
        const made = serviceWith({
          large: 1,
          accountId: () => accountId,
          answer: (request) =>
            request.method === 'PUT' ? new Response(null, { status: 400 }) : undefined,
        })
        const sent = await upload(made.service, path, 'fold_9', { ...OWNER, accountId })
        expect(sent).toMatchObject({ ok: false })
        expect(await made.attempts(UPLOAD_SESSIONS_STORE_REGISTRATION.name)).toBe(1)
      }
    }
    const upload = (
      service: UniworkDocsService,
      path: string,
      folderId: string | null,
      owner = OWNER,
    ) => service.uploadDocument({ workspaceId: WS, folderId, path, uploadId: 'up_1', ...owner })
    const save = (service: UniworkDocsService, path: string) =>
      service.firstSave({
        workspaceId: WS,
        tabPath: path,
        title: 'big.md',
        target: { kind: 'my_folder' },
        ...OWNER,
      })
    const myFolder = (request: Seen) =>
      request.path.endsWith('/my-folder')
        ? document(200, {
            id: 'fold_my',
            kind: 'folder',
            system_kind: 'my_folder',
            file: undefined,
          })
        : undefined
    const ended = (seen: Seen[]) => seen.filter((request) => request.method === 'DELETE')

    it.each([
      ['an upload', (service: UniworkDocsService, path: string) => upload(service, path, null)],
      ['a first save', save],
    ] as const)('is ended by %s of its owner for another folder', async (_name, call) => {
      const path = localFile('big.md')
      await leftBehind(path)
      const made = serviceWith({ large: 1, answer: myFolder })
      await call(made.service, path)
      expect(ended(made.seen)).toHaveLength(1)
    })

    it.each(
      (
        [
          ['an upload', (service, path) => upload(service, path, null)],
          ['a first save', save],
        ] as Array<[string, (service: UniworkDocsService, path: string) => Promise<unknown>]>
      ).flatMap(([name, call]) =>
        ['/config', '/my-folder'].map((point) => [name, point, call] as const),
      ),
    )('is not ended by %s once another account signed in at %s', async (_name, point, call) => {
      const path = localFile('big.md')
      await leftBehind(path)
      const made = serviceWith({
        large: 1,
        answer: myFolder,
        onRequest: (request) => {
          if (request.path.endsWith(point)) made.who.accountId = 'acc_2'
        },
      })
      expect(await call(made.service, path)).toEqual(REFUSED)
      expect(made.who.accountId).toBe('acc_2')
      expect(ended(made.seen)).toEqual([])
      expect(await made.attempts(UPLOAD_SESSIONS_STORE_REGISTRATION.name)).toBe(1)
    })

    it('is kept for the next account when an upload under way is cancelled', async () => {
      const path = localFile('big.md')
      await leftBehind(path)
      const { gate, release } = held()
      const made = serviceWith({
        large: 1,
        onRequest: (request) => (request.method === 'PUT' ? gate : undefined),
      })
      const sending = upload(made.service, path, 'fold_1')
      await vi.waitFor(() =>
        expect(made.seen.filter((request) => request.method === 'PUT')).toHaveLength(1),
      )
      // the one its owner had left for the other folder
      expect(ended(made.seen)).toHaveLength(1)
      made.who.accountId = 'acc_2'
      made.service.cancelUpload('up_1')
      release()
      expect(await sending).toEqual(REFUSED)
      expect(ended(made.seen)).toHaveLength(1)
      expect(await made.attempts(UPLOAD_SESSIONS_STORE_REGISTRATION.name)).toBe(1)
    })
  })

  it.each(MOVED)(
    'an old save dialog wakes no editor and leaves no record: %s',
    async (_c, moved) => {
      localFile('b.docx')
      const flushing = vi.fn()
      const made = serviceWith({ flushing })
      Object.assign(made.who, moved)
      expect(await firstSave(made.service)).toEqual(REFUSED)
      expect(flushing).not.toHaveBeenCalled()
      expect(await made.attempts()).toBe(0)
    },
  )

  it.each([undefined, 1])(
    'a first save leaves no record when the person changes while the editor writes (parts: %s)',
    async (large) => {
      localFile('b.docx')
      const made = serviceWith({ large, flushing: () => void (made.who.orgId = 'org_b') })
      expect(await firstSave(made.service)).toEqual(REFUSED)
      expect(await made.attempts()).toBe(0)
      expect(made.writes()).toEqual([])
    },
  )

  it.each(MOVED)(
    'a first save is bound for its owner but told to nobody: %s during the last read',
    async (_case, moved) => {
      localFile('b.docx')
      const made = serviceWith({
        onRequest: (request) => {
          if (request.method === 'GET' && request.path.endsWith('/doc_1')) {
            Object.assign(made.who, moved)
          }
        },
      })
      expect(await firstSave(made.service)).toEqual(REFUSED)
      expect(made.told).toEqual([])
      // the document stays, and so does its local copy
      expect(made.writes()).toHaveLength(1)
      const copy = join(made.service.store.dirFor('default', 'acc_1', 'doc_1'), 'binding.json')
      expect(JSON.parse(readFileSync(copy, 'utf8'))).toMatchObject({ documentId: 'doc_1' })
    },
  )

  it('a created document is not archived because the next person may not read it', async () => {
    localFile('b.docx')
    let refuse = true
    const made = serviceWith({
      answer: (request) => {
        if (request.method !== 'GET' || !request.path.endsWith('/doc_1') || !refuse) return
        made.who.accountId = 'acc_2'
        return envelope(404, 'not_found')
      },
    })
    expect(await firstSave(made.service)).toEqual(REFUSED)
    expect(made.writes()).toHaveLength(1)
    // its owner finds it again: the same attempt, the same document
    refuse = false
    made.who.accountId = 'acc_1'
    expect(await firstSave(made.service)).toMatchObject({ ok: true, value: { id: 'doc_1' } })
    expect(made.writes()).toHaveLength(1)
  })

  describe.each([
    ['small', undefined],
    ['large', 1],
  ])(
    'a first save tried again by its owner after somebody else signed in: %s file',
    (_s, large) => {
      // the parts of a Word file are looked into first, and this one is not much of a document
      const file = large ? 'b.md' : 'b.docx'
      const save = (service: UniworkDocsService, more: Record<string, unknown> = {}) =>
        service.firstSave({
          workspaceId: WS,
          tabPath: join(dir, file),
          title: file,
          target: { kind: 'my_folder' },
          ...more,
          ...OWNER,
        })
      const sum = (content: string) => createHash('sha256').update(content).digest('hex')
      /** the server's documents, its keys and its upload sessions, over every restart of the app */
      const cloud = () => {
        const docs = new Map<
          string,
          {
            content: string
            version: number
            revision: number
            trashed?: boolean
            extra?: Record<string, unknown>
          }
        >()
        const byKey = new Map<string, string>()
        const sessions = new Map<string, { doc?: string; gone?: boolean }>()
        const archived: string[] = []
        const state = { docs, sessions, archived, bytes: CONTENT, answer }
        const make = () => {
          const id = `doc_${docs.size + 1}`
          docs.set(id, { content: state.bytes, version: 1, revision: 1 })
          return id
        }
        const view = (id: string, status = 200) => {
          const doc = docs.get(id)!
          return document(status, {
            id,
            revision: String(doc.revision),
            current_version: doc.version,
            parent_id: 'fold_my',
            ...(doc.trashed ? { archived_at: '2026-12-01T00:00:00Z' } : {}),
            ...doc.extra,
            file: {
              filename: file,
              mime_type: 'application/octet-stream',
              version: doc.version,
              size_bytes: doc.content.length,
              checksum_sha256: sum(doc.content),
            },
          })
        }
        function answer(request: Seen): Response | undefined {
          const parts = request.path.split('/')
          const last = parts.at(-1)!
          const before = parts.at(-2)!
          if (last === 'my-folder') {
            return document(200, { id: 'fold_my', kind: 'folder', file: undefined })
          }
          if (last === 'archive') {
            archived.push(before)
            docs.get(before)!.trashed = true
            return view(before)
          }
          if (request.method === 'POST' && last === 'files') {
            if (!byKey.has(request.key!)) byKey.set(request.key!, make())
            return view(byKey.get(request.key!)!, 201)
          }
          if (last === 'upload-sessions') {
            if (!byKey.has(request.key!)) {
              byKey.set(request.key!, `ups_${sessions.size + 1}`)
              sessions.set(byKey.get(request.key!)!, {})
            }
            return opened(byKey.get(request.key!)!)
          }
          // the storage knows no upload that was put together: it answers in its own words
          if (parts[1] === 'part') {
            return sessions.get(before)!.doc ? new Response('<Error/>', { status: 404 }) : undefined
          }
          const sent = sessions.get(last === 'complete' ? before : last)
          if (sent?.gone) return envelope(410, 'upload_session_expired')
          if (sent && last === 'complete') return view((sent.doc ??= make()))
          if (sent && request.method === 'GET') return opened(last, sent.doc ? 'completed' : 'open')
          if (docs.has(last) && request.method === 'GET') return view(last)
          return undefined
        }
        /** an opened session and a repeated key give no status, whatever became of the session */
        const opened = (id: string, status?: string) =>
          json(200, {
            session_id: id,
            ...(status ? { status } : {}),
            part_size: CONTENT.length,
            total_parts: 1,
            completed_parts: [],
            ...(status === 'completed'
              ? {}
              : {
                  parts: [
                    {
                      part_number: 1,
                      method: 'PUT',
                      url: `https://storage.example/part/${id}/1`,
                      headers: {},
                      expires_at: '2099-01-01T00:00:00Z',
                    },
                  ],
                }),
            expires_at: '2099-01-01T00:00:00Z',
          })
        return state
      }
      type Cloud = ReturnType<typeof cloud>

      /** the document is made, then the next person signs in and may not read it */
      const interrupted = async (server: Cloud, more = {}) => {
        const made = serviceWith({
          large,
          answer: (request) => {
            if (request.method !== 'GET' || !/\/doc_\d+$/.test(request.path)) {
              return server.answer(request)
            }
            made.who.accountId = 'acc_2'
            return envelope(404, 'not_found')
          },
        })
        expect(await save(made.service, more)).toEqual(REFUSED)
        expect(server.archived).toEqual([])
      }
      const again = async (server: Cloud, answer = server.answer, more = {}) => {
        const made = serviceWith({ large, answer })
        const saved = await save(made.service, more)
        return { saved, records: await made.attempts(), service: made.service }
      }
      const copyOf = (service: UniworkDocsService, id: string) => {
        try {
          return readdirSync(service.store.dirFor('default', 'acc_1', id))
        } catch {
          return []
        }
      }

      it('is bound to the same document when nobody changed it', async () => {
        localFile(file)
        const server = cloud()
        await interrupted(server)
        const { saved, service } = await again(server)
        expect(saved).toMatchObject({ ok: true, value: { id: 'doc_1' } })
        expect(server.docs.size).toBe(1)
        expect(copyOf(service, 'doc_1')).toContain(file)
      })

      const EDITED = { content: 'edited on the web', version: 2, revision: 2 }
      const AS_MADE = { content: CONTENT, version: 1, revision: 1 }
      const REFUSAL = { ok: false, error: 'first_save_made_earlier' }
      /** the refusal: nothing written, made or trashed, and the record stays, however often */
      const refused = async (server: Cloud, answer = server.answer, more = {}) => {
        const before = structuredClone([...server.docs])
        for (let time = 0; time < 2; time += 1) {
          const { saved, records, service } = await again(server, answer, more)
          expect(saved).toEqual(REFUSAL)
          expect(copyOf(service, 'doc_1')).toEqual([])
          expect(records).toBe(1)
        }
        expect([...server.docs]).toEqual(before)
        expect(server.archived).toEqual([])
      }

      it.each([
        ['edited', EDITED],
        ['edited and put back', { ...AS_MADE, version: 3, revision: 3 }],
        ['renamed or moved', { ...AS_MADE, revision: 2 }],
        ['put in the trash', { ...AS_MADE, trashed: true }],
        ['archived', { ...AS_MADE, extra: { shelved_at: '2026-12-01T00:00:00Z' } }],
        ['left to read only', { ...AS_MADE, extra: { my_level: 'view' } }],
        ['now in another workspace', { ...AS_MADE, extra: { workspace_id: 'ws_9' } }],
      ])('refuses when the document was %s meanwhile', async (_case, doc) => {
        localFile(file)
        const server = cloud()
        await interrupted(server)
        server.docs.set('doc_1', doc)
        await refused(server)
      })

      it('refuses when the document is not in the folder of this save', async () => {
        localFile(file)
        const server = cloud()
        const more = { target: { kind: 'folder', folderId: 'fold_1' } }
        await interrupted(server, more)
        await refused(server, server.answer, more)
        server.docs.set('doc_1', { ...AS_MADE, extra: { parent_id: 'fold_1' } })
        expect((await again(server, server.answer, more)).saved).toMatchObject({ ok: true })
      })

      it.each([
        [403, 'document_restricted'],
        [403, 'forbidden'],
        [404, 'not_found'],
        [410, 'document_deleted'],
      ])('refuses when UniWork answers %s %s for the document', async (status, code) => {
        localFile(file)
        const server = cloud()
        await interrupted(server)
        await refused(server, (request) =>
          request.method === 'GET' && request.path.endsWith('/doc_1')
            ? envelope(status, code)
            : server.answer(request),
        )
      })

      it.each([404, 410, 502])(
        'can be tried again after a bare %s, which is not an answer of UniWork',
        async (status) => {
          localFile(file)
          const server = cloud()
          await interrupted(server)
          const { saved, records } = await again(server, (request) =>
            request.method === 'GET' && request.path.endsWith('/doc_1')
              ? new Response('<html>', { status })
              : server.answer(request),
          )
          expect(saved).toMatchObject({ ok: false, error: 'server_error' })
          expect(records).toBe(1)
          expect(server.archived).toEqual([])
          expect((await again(server)).saved).toMatchObject({ ok: true, value: { id: 'doc_1' } })
          expect(server.docs.size).toBe(1)
        },
      )

      it.each([
        [
          'is refused',
          (server: Cloud) => void server.docs.set('doc_1', EDITED),
          undefined,
          REFUSAL,
        ],
        [
          'cannot read the document',
          () => undefined,
          () => new Response('<html>', { status: 502 }),
          { ok: false, error: 'server_error' },
        ],
      ] as const)(
        'sends nothing when it is tried twice after one restart and %s',
        async (_case, change, read, answered) => {
          localFile(file)
          const server = cloud()
          await interrupted(server)
          change(server)
          const made = serviceWith({
            large,
            answer: (request) =>
              (request.path.endsWith('/doc_1') && read?.()) || server.answer(request),
          })
          for (let time = 0; time < 2; time += 1) {
            expect(await save(made.service)).toMatchObject(answered)
          }
          expect(made.seen.filter((request) => request.method !== 'GET')).toEqual([])
          expect(server.docs.size).toBe(1)
          // the id is still on record: the next start asks for the document again
          const next = serviceWith({ large, answer: server.answer })
          await save(next.service)
          expect(next.seen.some((request) => request.path.endsWith('/doc_1'))).toBe(true)
          expect(server.docs.size).toBe(1)
        },
      )

      it.each([
        ['a stray file', 'copy.tmp'],
        ['a binding that cannot be read', 'binding.json'],
      ])('refuses while the local folder holds only %s', async (_case, stray) => {
        localFile(file)
        const server = cloud()
        await interrupted(server)
        const made = serviceWith({ large, answer: server.answer })
        const folder = made.service.store.dirFor('default', 'acc_1', 'doc_1')
        mkdirSync(folder, { recursive: true })
        writeFileSync(join(folder, stray), 'half')
        const restarted = serviceWith({ large, answer: server.answer })
        for (const { service, seen, attempts } of [made, made, restarted]) {
          expect(await save(service)).toEqual(REFUSAL)
          expect(seen.filter((request) => request.method !== 'GET')).toEqual([])
          expect(await attempts()).toBe(1)
        }
        expect(server.docs.size).toBe(1)
        // the way out, in the same run
        expect(await save(restarted.service, { title: `new ${file}` })).toMatchObject({
          ok: true,
          value: { id: 'doc_2' },
        })
        expect(server.archived).toEqual([])
        expect(readdirSync(folder)).toEqual([stray])
        expect(readFileSync(join(folder, stray), 'utf8')).toBe('half')
      })

      it('takes no document of another file whose path and title read the same together', async () => {
        const kind = file.slice(1)
        const first = { tabPath: localFile(`a${kind}`), title: `v2${kind}Plan` }
        const second = { tabPath: localFile(`a${kind}v2${kind}`), title: 'Plan' }
        const server = cloud()
        await interrupted(server, first)
        let lost = true
        const made = serviceWith({
          large,
          answer: (request) =>
            lost && request.method === 'GET' && request.path.endsWith('/doc_1')
              ? new Response('<html>', { status: 502 })
              : server.answer(request),
        })
        expect(await save(made.service, first)).toMatchObject({ ok: false, error: 'server_error' })
        lost = false
        expect(await save(made.service, second)).toMatchObject({ ok: true, value: { id: 'doc_2' } })
        expect(await save(made.service, first)).toMatchObject({ ok: true, value: { id: 'doc_1' } })
        expect(server.docs.size).toBe(2)
        expect(server.archived).toEqual([])
      })

      it('finds the record an installed app wrote, by the fingerprint it writes', async () => {
        const path = localFile(file)
        const server = cloud()
        await interrupted(server)
        const made = serviceWith({ large, answer: server.answer })
        const key = pathKey(path)
        await (
          await made.records()
        ).write(
          firstSaveKey('defaultacc_1', key),
          Buffer.from(
            JSON.stringify({
              idempotencyKey: 'of_the_installed_app',
              fingerprint: sum(`defaultacc_1${WS}${key}${file}my_folder${sum(CONTENT)}`),
              documentId: 'doc_1',
              state: 'pending',
              at: '2026-12-01T00:00:00Z',
            }),
          ),
        )
        expect(await save(made.service)).toMatchObject({ ok: true, value: { id: 'doc_1' } })
        expect(server.docs.size).toBe(1)
      })

      it('neither binds nor trashes a document of its own whose folder holds something', async () => {
        localFile(file)
        const server = cloud()
        const made = serviceWith({ large, answer: server.answer })
        const folder = made.service.store.dirFor('default', 'acc_1', 'doc_1')
        mkdirSync(folder, { recursive: true })
        writeFileSync(join(folder, 'copy.tmp'), 'half')
        expect(await save(made.service)).toEqual(REFUSAL)
        expect(server.archived).toEqual([])
        expect(readdirSync(folder)).toEqual(['copy.tmp'])
        expect(await made.attempts()).toBe(1)
      })

      it('makes a new document at once under another name', async () => {
        localFile(file)
        const server = cloud()
        await interrupted(server)
        server.docs.set('doc_1', EDITED)
        const made = serviceWith({ large, answer: server.answer })
        expect(await save(made.service)).toEqual(REFUSAL)
        expect(await save(made.service, { title: `new ${file}` })).toMatchObject({
          ok: true,
          value: { id: 'doc_2' },
        })
        expect(server.docs.get('doc_1')).toEqual(EDITED)
        expect(server.archived).toEqual([])
      })

      it('does not trash the document when this device cannot keep the copy', async () => {
        localFile(file)
        const server = cloud()
        await interrupted(server)
        const made = serviceWith({ large, answer: server.answer })
        vi.spyOn(made.service.store, 'write').mockRejectedValue(new Error('disk full'))
        expect(await save(made.service)).toMatchObject({ ok: false, error: 'first_save_orphaned' })
        expect(server.archived).toEqual([])
        expect((await again(server)).saved).toMatchObject({ ok: true, value: { id: 'doc_1' } })
      })

      describe('a document this very try made, whose bind fails', () => {
        const failing = async (server: Cloud, answer = server.answer) => {
          const made = serviceWith({ large, answer })
          vi.spyOn(made.service.store, 'write').mockRejectedValue(new Error('disk full'))
          return { saved: await save(made.service), records: await made.attempts() }
        }
        const STAYED = { ok: false, error: 'first_save_orphaned', documentId: 'doc_1' }

        it('goes to the trash when nobody changed it, and the next try makes another', async () => {
          localFile(file)
          const server = cloud()
          expect(await failing(server)).toMatchObject({
            saved: { ok: false, error: 'first_save_bind_failed' },
            records: 0,
          })
          expect(server.archived).toEqual(['doc_1'])
          expect((await again(server)).saved).toMatchObject({ ok: true, value: { id: 'doc_2' } })
        })

        it('stays when somebody changed it meanwhile', async () => {
          localFile(file)
          const server = cloud()
          let reads = 0
          const answer = (request: Seen) => {
            if (request.method === 'GET' && request.path.endsWith('/doc_1') && ++reads === 2) {
              server.docs.set('doc_1', EDITED)
            }
            return server.answer(request)
          }
          expect(await failing(server, answer)).toMatchObject({ saved: STAYED, records: 1 })
          expect(server.archived).toEqual([])
          await refused(server)
        })

        it('stays when it cannot be read again', async () => {
          localFile(file)
          const server = cloud()
          let reads = 0
          const answer = (request: Seen) =>
            request.method === 'GET' && request.path.endsWith('/doc_1') && ++reads === 2
              ? envelope(500, 'internal')
              : server.answer(request)
          expect(await failing(server, answer)).toMatchObject({ saved: STAYED, records: 1 })
          expect(server.archived).toEqual([])
          expect((await again(server)).saved).toMatchObject({ ok: true, value: { id: 'doc_1' } })
        })

        it('stays when the next person signs in during that read', async () => {
          localFile(file)
          const server = cloud()
          let reads = 0
          const made = serviceWith({
            large,
            answer: (request) => {
              if (request.method === 'GET' && request.path.endsWith('/doc_1') && ++reads === 2) {
                made.who.accountId = 'acc_2'
              }
              return server.answer(request)
            },
          })
          vi.spyOn(made.service.store, 'write').mockRejectedValue(new Error('disk full'))
          expect(await save(made.service)).toEqual(REFUSED)
          expect(server.archived).toEqual([])
        })
      })

      it('writes no copy of a document this try made that holds other bytes', async () => {
        localFile(file)
        const server = cloud()
        server.bytes = 'the file as it was for a moment'
        const made = serviceWith({ large, answer: server.answer })
        const copies = [
          vi.spyOn(made.service.store, 'writeWorkingCopy'),
          vi.spyOn(made.service.store, 'copyIntoWorkingCopy'),
        ]
        expect(await save(made.service)).toMatchObject({
          ok: false,
          error: 'first_save_bind_failed',
        })
        for (const copy of copies) expect(copy).not.toHaveBeenCalled()
        expect(server.archived).toEqual(['doc_1'])
      })

      it('refuses a document this try made that somebody edited before it was bound', async () => {
        localFile(file)
        const server = cloud()
        const made = serviceWith({
          large,
          answer: (request) => {
            if (request.method === 'GET' && request.path.endsWith('/doc_1')) {
              server.docs.set('doc_1', EDITED)
            }
            return server.answer(request)
          },
        })
        expect(await save(made.service)).toEqual(REFUSAL)
        expect(server.archived).toEqual([])
        expect(copyOf(made.service, 'doc_1')).toEqual([])
        await refused(server)
      })

      it('finds the document whose making was answered to somebody else', async () => {
        localFile(file)
        const server = cloud()
        const made = serviceWith({
          large,
          answer: (request) => {
            if (/\/(files|complete)$/.test(request.path)) made.who.accountId = 'acc_2'
            return server.answer(request)
          },
        })
        expect(await save(made.service)).toEqual(REFUSED)
        expect((await again(server)).saved).toMatchObject({ ok: true, value: { id: 'doc_1' } })
        expect(server.docs.size).toBe(1)
      })

      if (!large) return

      it('refuses the document of a file that changed while it went up in an earlier try', async () => {
        localFile(file)
        const server = cloud()
        server.bytes = 'the file as it was for a moment'
        await interrupted(server)
        await refused(server)
      })

      it('trashes what it made in one request after the server found the file too small', async () => {
        localFile(file)
        const server = cloud()
        const made = serviceWith({
          large,
          answer: (request) =>
            request.path.endsWith('/upload-sessions')
              ? envelope(422, 'upload_session_too_small')
              : server.answer(request),
        })
        vi.spyOn(made.service.store, 'write').mockRejectedValue(new Error('disk full'))
        expect(await save(made.service)).toMatchObject({
          ok: false,
          error: 'first_save_bind_failed',
        })
        expect(server.archived).toEqual(['doc_1'])
      })

      it('finds the document by its session when the id could not be put on record', async () => {
        localFile(file)
        const server = cloud()
        const sessions = UPLOAD_SESSIONS_STORE_REGISTRATION.name
        const made = serviceWith({
          large,
          answer: (request) =>
            request.method === 'GET' && request.path.endsWith('/doc_1')
              ? envelope(500, 'internal')
              : server.answer(request),
        })
        const store = made.service as unknown as {
          saveFirstSaveRecord(attempt: { documentId?: string }, state: unknown): Promise<boolean>
        }
        const real = store.saveFirstSaveRecord.bind(made.service)
        vi.spyOn(store, 'saveFirstSaveRecord').mockImplementation(async (attempt, state) =>
          attempt.documentId ? false : real(attempt, state),
        )
        expect(await save(made.service)).toMatchObject({ ok: false, error: 'first_save_orphaned' })
        expect(await made.attempts(sessions)).toBe(1)
        const back = serviceWith({ large, answer: server.answer })
        expect(await save(back.service)).toMatchObject({ ok: true, value: { id: 'doc_1' } })
        expect(server.docs.size).toBe(1)
        expect(await back.attempts(sessions)).toBe(0)
      })

      describe('the unfinished upload of the same file into another folder', () => {
        const sessions = UPLOAD_SESSIONS_STORE_REGISTRATION.name
        const unfinished = (service: UniworkDocsService) =>
          service.uploadDocument({
            workspaceId: WS,
            folderId: 'fold_9',
            path: join(dir, file),
            uploadId: 'up_1',
            ...OWNER,
          })
        /** the storage takes no part, so the upload stays unfinished */
        const noParts = (server: Cloud) => (request: Seen) =>
          request.method === 'PUT' ? new Response(null, { status: 400 }) : server.answer(request)

        it('is kept when the document on record is bound', async () => {
          localFile(file)
          const server = cloud()
          await interrupted(server)
          const made = serviceWith({ large, answer: noParts(server) })
          expect(await unfinished(made.service)).toMatchObject({ ok: false })
          const back = serviceWith({ large, answer: server.answer })
          expect(await save(back.service)).toMatchObject({ ok: true, value: { id: 'doc_1' } })
          expect(await back.attempts(sessions)).toBe(1)
        })

        it.each([
          ['is kept though this save had kept a session of its own', true, false, 1],
          ['is kept though it is put on record while that session is looked at', false, true, 1],
          ['is not there: the session this save had kept goes', false, false, 0],
        ])('%s', async (_case, other, meanwhile, left) => {
          const path = localFile(file)
          const server = cloud()
          let lost = true
          let looked: (() => void) | undefined
          const made = serviceWith({
            large,
            storeRead: (read) => {
              if (read.includes(sessions)) looked?.()
            },
            answer: (request) =>
              lost && request.method === 'GET' && request.path.endsWith('/doc_1')
                ? envelope(500, 'internal')
                : noPartsAfter(request),
          })
          const noPartsAfter = (request: Seen) =>
            server.docs.size ? noParts(server)(request) : server.answer(request)
          const store = made.service as unknown as {
            saveFirstSaveRecord(attempt: { documentId?: string }, state: unknown): Promise<boolean>
          }
          const refusing = vi.spyOn(store, 'saveFirstSaveRecord').mockResolvedValue(false)
          expect(await save(made.service)).toMatchObject({
            ok: false,
            error: 'first_save_orphaned',
          })
          expect(await made.attempts(sessions)).toBe(1)
          refusing.mockRestore()
          lost = false
          if (other) expect(await unfinished(made.service)).toMatchObject({ ok: false })
          const records = await made.records(sessions)
          const [kept] = (await records.values!()).map((value) =>
            JSON.parse(Buffer.from(value).toString('utf8')),
          )
          let put: Promise<unknown> | undefined
          if (meanwhile) {
            const { size, mtimeMs } = statSync(path)
            const next = Buffer.from(JSON.stringify({ ...kept, sessionId: 'ups_next' }))
            looked = () => {
              put ??= records.write(uploadSessionKey(path, size, mtimeMs), next)
            }
          }
          expect(await save(made.service)).toMatchObject({ ok: true, value: { id: 'doc_1' } })
          looked = undefined
          if (meanwhile) expect(await put).toEqual({ kind: 'ok' })
          const after = (await records.values!()).map((value) => Buffer.from(value).toString())
          expect(after).toHaveLength(left)
          if (meanwhile) expect(after[0]).toContain('ups_next')
        })
      })

      it('makes one document of a session that a cancelled upload had left', async () => {
        const path = localFile(file)
        const server = cloud()
        const { gate, release } = held()
        const made = serviceWith({
          large,
          answer: server.answer,
          onRequest: (request) => (request.method === 'PUT' ? gate : undefined),
        })
        const sending = made.service.uploadDocument({
          workspaceId: WS,
          folderId: 'fold_my',
          path,
          uploadId: 'up_1',
          ...OWNER,
        })
        await vi.waitFor(() =>
          expect(made.seen.some((request) => request.method === 'PUT')).toBe(true),
        )
        made.who.orgId = 'org_b'
        made.service.cancelUpload('up_1')
        release()
        expect(await sending).toEqual(REFUSED)
        await interrupted(server)
        expect(server.sessions.size).toBe(1)
        expect((await again(server)).saved).toMatchObject({ ok: true, value: { id: 'doc_1' } })
        expect(server.docs.size).toBe(1)
      })

      it('makes one document when its key had to be replaced', async () => {
        localFile(file)
        const server = cloud()
        const real = server.answer
        server.answer = (request) => {
          if (request.path.endsWith('/ups_1/complete')) server.sessions.get('ups_1')!.gone = true
          return real(request)
        }
        await interrupted(server)
        expect(server.sessions.size).toBe(2)
        expect((await again(server)).saved).toMatchObject({ ok: true, value: { id: 'doc_1' } })
        expect(server.docs.size).toBe(1)
      })
    },
  )

  it.each(
    (
      [
        ['move', READ_FIRST[0]![1]],
        ['rename', READ_FIRST[1]![1]],
      ] as Array<[string, Call]>
    ).flatMap(([name, call]) => MOVED.map(([what, moved]) => [name, what, moved, call] as const)),
  )('a %s tells no window its new title once %s', async (_name, _what, moved, call) => {
    localFile('b.docx')
    expect(await firstSave(serviceWith().service)).toMatchObject({ ok: true })
    // the next start of the app finds the copy on disk, and no editor holds it
    const made = serviceWith({
      answer: (request) =>
        request.method === 'GET' ? undefined : document(200, { title: 'c.docx', revision: '3' }),
      looking: () => void Object.assign(made.who, moved),
    })
    expect(await call(made.service, OWNER)).toEqual(REFUSED)
    expect(made.who).not.toEqual({ accountId: 'acc_1', orgId: 'org_a' })
    // the tree of a rename is told before, while it is still theirs
    expect(made.told.filter((what) => what !== 'tree')).toEqual([])
  })

  describe.each(LARGE)('the parts of a large %s', (_name, call) => {
    const parts = (seen: Seen[]) => seen.filter((request) => request.path.startsWith('/part/'))

    it.each(MOVED)('stop once %s', async (_case, moved) => {
      const made = serviceWith({
        large: 7,
        onRequest: (request) => {
          if (request.method === 'PUT') Object.assign(made.who, moved)
        },
      })
      expect(await call(made.service, OWNER)).toEqual(REFUSED)
      expect(parts(made.seen)).toHaveLength(1)
    })

    it('are not tried again once the person changed during the pause', async () => {
      const made = serviceWith({
        large: 1,
        answer: (request) => {
          if (request.method !== 'PUT') return undefined
          setTimeout(() => void (made.who.accountId = 'acc_2'), 20)
          return new Response(null, { status: 503 })
        },
      })
      expect(await call(made.service, OWNER)).toEqual(REFUSED)
      expect(parts(made.seen)).toHaveLength(1)
    })
  })

  it.each(MOVED)('a first save asks no editor to write once %s', async (_case, moved) => {
    const flushing = vi.fn()
    const { service, who, told, attempts } = serviceWith({ flushing })
    const saving = service.firstSave({
      workspaceId: WS,
      tabPath: localFile(),
      title: 'a.docx',
      target: { kind: 'my_folder' },
      ...OWNER,
    })
    // its records are being read
    Object.assign(who, moved)
    expect(await saving).toEqual(REFUSED)
    expect(flushing).not.toHaveBeenCalled()
    expect(told).toEqual([])
    expect(await attempts()).toBe(0)
  })

  it.each(MOVED)(
    'an upload does not say what is wrong with its file once %s',
    async (_c, moved) => {
      const { service, who, told } = serviceWith()
      const sending = service.uploadDocument({
        workspaceId: WS,
        folderId: null,
        path: join(dir, 'gone.docx'),
        uploadId: 'up_1',
        ...OWNER,
      })
      Object.assign(who, moved)
      expect(await sending).toEqual(REFUSED)
      expect(told).toEqual([])
    },
  )

  it('an upload shows no progress of a file that was read for somebody else', async () => {
    const made = serviceWith({
      // the limits are read before the file is
      onRequest: (request) => {
        if (request.path === '/api/v1/config') made.who.orgId = 'org_b'
      },
    })
    const { service, writes, told } = made
    const sent = await service.uploadDocument({
      workspaceId: WS,
      folderId: null,
      path: localFile(),
      uploadId: 'up_1',
      ...OWNER,
    })
    expect(made.who.orgId).toBe('org_b')
    expect(sent).toEqual(REFUSED)
    expect(writes()).toEqual([])
    expect(told).toEqual([])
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
    const ended = new Promise<FolderUploadRunProgress>((resolve) => {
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
            if (progress.phase !== 'uploading') resolve(progress)
          },
        },
      )
    })
    const report = await ended
    expect(made.writes()).toHaveLength(1)
    // the rest of the batch is not even tried
    expect(uploads).toBe(1)
    // what was never sent did not fail
    expect(report).toMatchObject({
      phase: 'failed',
      error: { code: 'not_signed_in' },
      done: 0,
      failed: 1,
      total: 3,
      failures: [{ path: 'one.docx', code: 'not_signed_in', retryable: false }],
    })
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
