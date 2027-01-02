import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  SignOutProgress,
  UniworkDocLock,
  UniworkDocStatus,
  UniworkLaunchEvent,
} from '../src/shared/home-api'
import { pathKey } from '../src/shared/path-key'
import * as docsPolicy from '../../docs/src/main/uniwork-policy'
import * as htmlPolicy from '../../html/src/main/uniwork-policy'
import * as markdownPolicy from '../../markdown/src/main/uniwork-policy'
import * as pdfPolicy from '../../pdf/src/main/uniwork-policy'
import * as sheetsPolicy from '../../sheets/src/main/uniwork-policy'
import * as slidesPolicy from '../../slides/src/main/uniwork-policy'
import type { DeploymentProfile } from '../src/main/uniwork-auth/deployment'
import { AccountBoundary, type LockOptions } from '../src/main/uniwork-docs/account-boundary'
import {
  BINDING_FILE,
  LAST_OWNER_FILE,
  bindingJson,
  type Binding,
} from '../src/main/uniwork-docs/binding-store'
import { UniworkDocsService, type ConflictUi } from '../src/main/uniwork-docs/service'
import { EditLockSession } from '../src/main/uniwork-edit-lock/session'
import { UniworkDocError } from '../src/main/uniwork-docs/errors'
import { INTENT_STORE_REGISTRATION, createIntentStore } from '../src/main/uniwork-sync/intent-store'
import { createSafeStorageKeyProvider } from '../src/main/uniwork-sync/keys'
import { PARKED_STORE_REGISTRATION, createParkedStore } from '../src/main/uniwork-sync/queue/parked'
import { SIGN_OUT_RECEIPT_WAIT_MS } from '../src/main/uniwork-sync/queue/limits'
import { FEED_CURSORS_REGISTRATION } from '../src/main/uniwork-sync/runtime'
import {
  SYNC_STORE_REGISTRATIONS,
  createSyncStoreAccess,
} from '../src/main/uniwork-sync/session-store'
import { createStoreLayer } from '../src/main/uniwork-sync/store'
import {
  createLockableSafeStorage,
  type LockableSafeStorage,
} from '../src/main/uniwork-sync/test-kit/compliance'

// a disk that answers for the files `holds` names only when `held` ends
const disk = vi.hoisted(() => ({
  held: null as Promise<void> | null,
  holds: (_file: string): boolean => false,
  /** called before a folder is removed; may throw, as if the program had stopped there */
  removing: (_path: string): void => undefined,
  /** a file that is there and that the program cannot read */
  unreadable: '',
}))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const rmSync: typeof fs.rmSync = (path, options) => {
    disk.removing(String(path))
    fs.rmSync(path, options)
  }
  // in the order of the names, as Windows has it; Linux gives any
  const readdirSync = ((path: string, ...rest: []) => {
    const found = fs.readdirSync(path, ...rest) as unknown as Array<string | { name: string }>
    const name = (entry: string | { name: string }) =>
      typeof entry === 'string' ? entry : entry.name
    return found.sort((a, b) => (name(a) < name(b) ? -1 : 1))
  }) as unknown as typeof fs.readdirSync
  const readFileSync = ((file: string, ...rest: []) => {
    if (disk.unreadable && String(file) === disk.unreadable) throw new Error('EBUSY')
    return fs.readFileSync(file, ...rest)
  }) as typeof fs.readFileSync
  const over = { rmSync, readdirSync, readFileSync }
  return { ...fs, ...over, default: { ...fs, ...over } }
})
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  const writeFile: typeof fs.writeFile = async (file, ...rest) => {
    if (disk.holds(`write ${String(file)}`)) await disk.held
    return fs.writeFile(file, ...rest)
  }
  const readFile = (async (file: string, ...rest: []) => {
    if (disk.holds(`read ${String(file)}`)) await disk.held
    return fs.readFile(file, ...rest)
  }) as typeof fs.readFile
  return { ...fs, writeFile, readFile, default: { ...fs, writeFile, readFile } }
})

const TOKEN = 'secret-access-token-0123456789'
const ORIGIN = 'https://uniwork.example'
const profile: DeploymentProfile = {
  deploymentId: 'default',
  apiOrigin: ORIGIN,
  clientId: 'uniwork-office',
  channel: 'stable',
}
const DOC = '01J8X4DOC0N1P2Q3R4S5T6U7'
const enc = (text: string) => new TextEncoder().encode(text)
const hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'uw-sign-out-lock-'))
  mkdirSync(join(dir, 'uniwork-documents'), { recursive: true })
  writeFileSync(
    join(dir, 'uniwork-documents', LAST_OWNER_FILE),
    JSON.stringify({ accountId: 'acc_1', deploymentId: 'default' }),
  )
})
afterEach(() => {
  disk.holds = () => false
  disk.removing = () => undefined
  rmSync(dir, { recursive: true, force: true })
})

const ownerA = { deploymentId: 'default', accountId: 'acc_1' }
const docDir = (docId = DOC, accountId = 'acc_1') =>
  join(dir, 'uniwork-documents', 'default', accountId, docId)
const docPath = (docId = DOC, name = 'Plan.docx', accountId = 'acc_1') =>
  join(docDir(docId, accountId), name)

function seedWorkingCopy(
  opts: {
    docId?: string
    name?: string
    format?: 'docx' | 'xlsx' | 'pptx'
    bytes?: string
    baseBytes?: string
    state?: Binding['state']
    /** the account whose working copy this is (default acc_1) */
    accountId?: string
  } = {},
): string {
  const docId = opts.docId ?? DOC
  const name = opts.name ?? 'Plan.docx'
  const format = opts.format ?? 'docx'
  const bytes = opts.bytes ?? 'v3 base'
  const baseBytes = opts.baseBytes ?? 'v3 base'
  const folder = docDir(docId, opts.accountId)
  const file = docPath(docId, name, opts.accountId)
  mkdirSync(folder, { recursive: true })
  writeFileSync(file, bytes)
  const binding: Binding = {
    schema: 2,
    documentId: docId,
    workspaceId: 'ws_1',
    orgId: 'org_a',
    title: name,
    filename: name,
    format,
    access: 'edit',
    baseRevision: '41',
    baseVersion: 3,
    baseChecksum: hex(enc(baseBytes)),
    state: opts.state ?? (bytes === baseBytes ? 'saved' : 'dirty'),
    minStoreLevel: 2,
    minAppVersion: '0.11.0',
  }
  writeFileSync(join(folder, BINDING_FILE), JSON.stringify(bindingJson(binding), null, 2))
  return file
}

/** every file under `root` whose bytes contain `marker`, sorted (row 8 sweep) */
function filesContaining(root: string, marker: string): string[] {
  const hits: string[] = []
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (readFileSync(full).includes(marker)) hits.push(full)
    }
  }
  walk(root)
  return hits.sort()
}

/** what a module does with the save it was asked for, when it may write */
function savePage(
  { service }: { service: UniworkDocsService },
  path: string,
  text: string,
): boolean {
  if (!service.consumeCapture(path)) return false
  writeFileSync(path, text)
  service.captureSaved(path, false)
  return true
}

function setup(
  opts: {
    account?: string | null
    keystoreLocked?: boolean
    budgetBytes?: number
    openPaths?: string[]
    sleep?: (ms: number) => Promise<void>
    requestModuleSave?: (
      path: string,
      onNotWritten?: () => void,
      mode?: 'save' | 'capture',
    ) => boolean
    fetch?: (url: string, init?: RequestInit) => Promise<Response>
    /** wires the service's own no-prompt close (lockSession step 3) to the open set */
    closeNow?: boolean
    onClosed?: () => void
    /** runs while a write of the sync store has its temp file and not yet its record */
    storeWriting?: (tempFile: string) => Promise<void>
    switchWaitMs?: number
    editorStateOf?: (
      path: string,
    ) => Promise<{ dirty: boolean | null; aiRunning: boolean; aiEpoch: number }>
  } = {},
) {
  const statuses: UniworkDocStatus[] = []
  const launches: UniworkLaunchEvent[] = []
  const locks: UniworkDocLock[] = []
  const progress: SignOutProgress[] = []
  const slept: number[] = []
  const safeStorage: LockableSafeStorage = createLockableSafeStorage()
  let account: string | null = opts.account === undefined ? 'acc_1' : opts.account
  let keystoreLocked = opts.keystoreLocked === true
  const openSet = new Set(opts.openPaths ?? [])

  const layer = createStoreLayer({
    root: join(dir, 'uniwork-sync', 'store'),
    keys: createSafeStorageKeyProvider({ safeStorage, dir: join(dir, 'uniwork-sync', 'keys') }),
    budgetBytes: opts.budgetBytes ?? 1 << 20,
    clock: () => 1_700_000_000_000,
    ...(opts.storeWriting
      ? {
          fs: {
            syncFile: async (path: string) => {
              if (path.endsWith('.tmp')) await opts.storeWriting!(path)
            },
          },
        }
      : {}),
  })
  for (const reg of SYNC_STORE_REGISTRATIONS) layer.register(reg)

  const syncStore = createSyncStoreAccess({
    layer,
    scope: () => (account ? { deploymentId: 'default', accountId: account } : null),
  })

  const ui: ConflictUi = {
    chooseConflict: vi.fn(async () => 'later'),
    confirmDiscard: vi.fn(async () => false),
    pickCopyPath: vi.fn(async () => null),
    showOpenLatestFailed: vi.fn(),
    showCopyFailed: vi.fn(),
    chooseUnsavedClose: vi.fn(async () => 'cancel'),
  }

  const sleep =
    opts.sleep ??
    vi.fn(async (ms: number) => {
      slept.push(ms)
    })

  const requestModuleSave =
    opts.requestModuleSave ??
    vi.fn((_p: string, onNotWritten?: () => void) => {
      onNotWritten?.()
      return false
    })

  const defaultFetch = vi.fn(async (url: string) => {
    const pathname = new URL(url).pathname
    if (pathname.endsWith('/uploads')) {
      return new Response(
        JSON.stringify({
          upload_id: 'up_tok_1',
          checksum_sha256: hex(enc('v4 restored')),
          size_bytes: 11,
          claim_expires_at: '2026-04-17T01:00:00.000Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    if (pathname.endsWith('/versions/commit')) {
      return new Response(
        JSON.stringify({
          document: { id: DOC, revision: '42', current_version: 4 },
          version: { id: 'ver_4', version: 4, checksum_sha256: hex(enc('v4 restored')) },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    return new Response(
      JSON.stringify({
        document: {
          id: DOC,
          organization_id: 'org_a',
          workspace_id: 'ws_1',
          title: 'Plan.docx',
          kind: 'file',
          revision: '41',
          current_version: 3,
          my_level: 'edit',
          file: {
            filename: 'Plan.docx',
            mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            version: 3,
            checksum_sha256: hex(enc('v3 base')),
            size_bytes: 7,
          },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  })

  const fetchFn = opts.fetch ?? defaultFetch

  const service = new UniworkDocsService({
    userDataDir: dir,
    syncStore,
    profile: () => profile,
    identity: () =>
      account ? { accountId: account, deviceSessionId: 'dev_1', deploymentId: 'default' } : null,
    keystoreLocked: () => keystoreLocked,
    selectedOrg: () => ({ id: 'org_a', slug: 'acme' }),
    authorized: <T>(call: (token: string) => Promise<T>) => call(TOKEN),
    fetch: fetchFn as never,
    openPath: vi.fn((p: string) => {
      openSet.add(p)
      return true
    }),
    isPathOpen: vi.fn((p: string) => openSet.has(p)),
    openPaths: () => [...openSet],
    ...(opts.closeNow
      ? {
          closePathNow: (p: string) => {
            openSet.delete(p)
            opts.onClosed?.()
          },
        }
      : {}),
    requestModuleSave,
    reloadPath: vi.fn(),
    activePath: () => undefined,
    reveal: vi.fn(),
    pushStatus: (s) => statuses.push(s),
    pushLaunch: (e) => launches.push(e),
    pushLock: (l) => locks.push(l),
    pushSignOutProgress: (p) => progress.push(p),
    channel: () => 'stable',
    applyProfile: () => ({ ok: true, profile }),
    ui,
    sleep,
    ...(opts.editorStateOf ? { editorStateOf: opts.editorStateOf } : {}),
    ...(opts.switchWaitMs === undefined ? {} : { switchWaitMs: opts.switchWaitMs }),
    now: () => 1_700_000_000_000,
  })

  return {
    service,
    layer,
    syncStore,
    safeStorage,
    statuses,
    locks,
    progress,
    slept,
    openSet,
    requestModuleSave,
    ui,
    fetch: fetchFn,
    setAccount: (next: string | null) => {
      account = next
    },
    /** a switch does not wait for what it still puts into a folder that stays */
    foldersWritten: () =>
      Promise.all(
        (service as unknown as { keeping: Map<string, Promise<boolean>> }).keeping.values(),
      ),
    setKeystoreLocked: (locked: boolean) => {
      keystoreLocked = locked
    },
  }
}

describe('G5-11 sign-out lock-and-keep, N+1 park, and restoreParked', () => {
  it('1. clean sign-out: plan has count=0, locks store (open handle reads interrupted), deletes working copies', async () => {
    const path = seedWorkingCopy({ bytes: 'v3 base', baseBytes: 'v3 base', state: 'saved' })
    const ctx = setup({ openPaths: [path] })
    const opened = await ctx.service.openSyncStore()
    expect(opened.kind).toBe('ok')
    if (opened.kind !== 'ok') throw new Error(opened.kind)
    const recordsBefore = opened.records(INTENT_STORE_REGISTRATION.name)

    const plan = await ctx.service.signOutPlan()
    expect(plan).toEqual({
      count: 0,
      waiting: 0,
      keystoreLocked: false,
      ramOnly: 0,
    })

    const res = await ctx.service.lockSession(ownerA)
    expect(res).toEqual({ ok: true, captureFailed: [] })
    expect(existsSync(docDir())).toBe(false)
    // Open handle from before lockSession now reads 'interrupted'
    expect(await recordsBefore.read(DOC)).toEqual({ kind: 'interrupted' })
    // Store directory still exists on disk (locked, not wiped)
    expect(existsSync(join(dir, 'uniwork-sync', 'store', 'default', 'acc_1'))).toBe(true)
  })

  it('2. dirty sign-out with stored intent and N+1 bytes: plan has count=1, intent ciphertext stays byte-identical, N+1 parked, working copy deleted', async () => {
    const path = seedWorkingCopy({ bytes: 'v5 n+1 on disk', baseBytes: 'v3 base', state: 'dirty' })
    const ctx = setup({ openPaths: [path] })
    const opened = await ctx.layer.open(ownerA)
    if (opened.kind !== 'ok') throw new Error(opened.kind)
    const intents = createIntentStore(opened.store.records(INTENT_STORE_REGISTRATION.name))
    const payload = enc('v4 queued')
    await intents.put(
      DOC,
      {
        v: 2,
        intentId: 'int_1',
        idempotencyKey: 'idem_1',
        documentId: DOC,
        orgId: 'org_a',
        workspaceId: 'ws_1',
        baseRevision: '41',
        baseVersion: 3,
        checksum: hex(payload),
        length: payload.byteLength,
        generation: 1,
        state: 'queued',
        attempt: 0,
        createdAt: '2026-04-17T00:00:00.000Z',
        updatedAt: '2026-04-17T00:00:00.000Z',
      },
      payload,
    )
    const intentDir = join(dir, 'uniwork-sync', 'store', 'default', 'acc_1', 'intents')
    const recFilesBefore = readdirSync(intentDir).filter((f) => f.endsWith('.rec'))
    expect(recFilesBefore).toHaveLength(1)
    const intentBytesBefore = readFileSync(join(intentDir, recFilesBefore[0]!))

    const plan = await ctx.service.signOutPlan()
    expect(plan).toEqual({
      count: 1,
      waiting: 0,
      keystoreLocked: false,
      ramOnly: 0,
    })

    const res = await ctx.service.lockSession(ownerA)
    expect(res).toEqual({ ok: true, captureFailed: [] })
    expect(existsSync(docDir())).toBe(false)

    // Intent .rec file stays byte-identical in intents store; N+1 bytes land in parked
    const intentBytesAfter = readFileSync(join(intentDir, recFilesBefore[0]!))
    expect(intentBytesAfter.equals(intentBytesBefore)).toBe(true)
    const reopen = await ctx.layer.open(ownerA)
    if (reopen.kind !== 'ok') throw new Error(reopen.kind)
    const parked = createParkedStore(reopen.store.records(PARKED_STORE_REGISTRATION.name))
    expect(await parked.list()).toEqual([DOC])
  })

  it('3. dirty sign-out with N+1 in editor/disk: captures via requestModuleSave(..., "capture"), parks N+1, deletes working and recovery copies', async () => {
    const path = seedWorkingCopy({ bytes: 'v3 base', baseBytes: 'v3 base', state: 'saved' })
    const sheetPath = seedWorkingCopy({
      docId: '01J8X4DOCSHEET0000000000',
      name: 'Budget.xlsx',
      format: 'xlsx',
      bytes: 's1',
      baseBytes: 's1',
      state: 'saved',
    })

    // Seed docs-autosave and sheets-autosave recovery copies under the module's
    // real naming (`sha1(path).slice(0,16)` + the module's extension)
    const docsRecoveryDir = join(dir, 'docs-autosave')
    const sheetsRecoveryDir = join(dir, 'sheets-autosave')
    mkdirSync(docsRecoveryDir, { recursive: true })
    mkdirSync(sheetsRecoveryDir, { recursive: true })
    const docHash = createHash('sha1').update(path).digest('hex').slice(0, 16)
    const sheetHash = createHash('sha1').update(sheetPath).digest('hex').slice(0, 16)
    const docRecoveryFile = join(docsRecoveryDir, `${docHash}.docx`)
    const sheetRecoveryFile = join(sheetsRecoveryDir, `${sheetHash}.xlsx`)
    writeFileSync(docRecoveryFile, 'recovery docx')
    writeFileSync(sheetRecoveryFile, 'recovery xlsx')

    let onUserSaveCount = 0
    const ctx = setup({
      openPaths: [path, sheetPath],
      requestModuleSave: vi.fn(
        (targetPath: string, _onNotWritten?: () => void, mode?: 'save' | 'capture') => {
          expect(mode).toBe('capture')
          if (targetPath === path) {
            // Simulate module writing N+1 bytes during capture without triggering onUserSave
            savePage(ctx, path, 'v4 n+1 captured')
          }
          return true
        },
      ),
    })
    const origOnUserSave = ctx.service.onUserSave.bind(ctx.service)
    ctx.service.onUserSave = (p: string) => {
      onUserSaveCount += 1
      origOnUserSave(p)
    }

    ctx.service.noteEditorDirty(path, true)

    const plan = await ctx.service.signOutPlan()
    expect(plan).toEqual({
      count: 1,
      waiting: 0,
      keystoreLocked: false,
      ramOnly: 0,
    })

    const res = await ctx.service.lockSession(ownerA)
    expect(res).toEqual({ ok: true, captureFailed: [] })
    expect(onUserSaveCount).toBe(0)
    expect(ctx.requestModuleSave).toHaveBeenCalledWith(path, expect.any(Function), 'capture')

    // Plaintext working copies and recovery copies are gone
    expect(existsSync(path)).toBe(false)
    expect(existsSync(docRecoveryFile)).toBe(false)
    expect(existsSync(sheetRecoveryFile)).toBe(false)

    // Parked record contains the captured N+1 bytes
    const reopen = await ctx.layer.open(ownerA)
    if (reopen.kind !== 'ok') throw new Error(reopen.kind)
    const parked = createParkedStore(reopen.store.records(PARKED_STORE_REGISTRATION.name))
    const stored = await parked.take(DOC)
    expect(stored).not.toBeNull()
    expect(new TextDecoder().decode(stored!.bytes)).toBe('v4 n+1 captured')
    expect(stored!.binding.state).toBe('dirty')
  })

  it('4. park failure (store_full) aborts lockSession: working copy stays on disk and returns { ok: false }', async () => {
    const path = seedWorkingCopy({
      bytes: 'x'.repeat(2048),
      baseBytes: 'v3 base',
      state: 'dirty',
    })
    // Tiny budget so parked.park returns 'store_full'
    const ctx = setup({ openPaths: [path], budgetBytes: 256 })

    const res = await ctx.service.lockSession(ownerA)
    expect(res).toEqual({ ok: false, captureFailed: [] })
    // Step 4 did NOT run: plaintext working copy is still intact on disk
    expect(existsSync(path)).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('x'.repeat(2048))
  })

  /** an open UniWork page: a lock with no working copy, on a server that always grants */
  const openPage = async (service: UniworkDocsService) => {
    const acquire = vi.fn(async () => ({
      lockId: 'l1',
      expiresAt: '2030-01-01T00:00:00Z',
      heartbeatIntervalMs: 30_000,
      ttlMs: 120_000,
    }))
    const session = new EditLockSession({
      documentId: 'page1',
      path: '',
      editorId: 'e1',
      transport: {
        acquire,
        release: async () => {},
        heartbeat: vi.fn(),
        getState: vi.fn(),
      } as never,
    })
    const close = service.holdEditLock('page1', session)
    await session.acquire()
    return { session, acquire, close }
  }

  it.each([
    ['is refused: an open page takes its right back', 256, 'held', 2],
    ['goes through: an open page stays released', 1 << 20, 'none', 1],
  ])('a sign-out that %s', async (_case, budgetBytes, phase, acquired) => {
    const path = seedWorkingCopy({ bytes: 'x'.repeat(2048), state: 'dirty' })
    const ctx = setup({ openPaths: [path], budgetBytes })
    const page = await openPage(ctx.service)

    await ctx.service.lockSession(ownerA)

    await vi.waitFor(() => expect(page.session.view().phase).toBe(phase))
    expect(page.acquire).toHaveBeenCalledTimes(acquired)
    page.close()
  })

  // the server gives one editor one tenure, so both requests are answered with the same lock
  it.each([
    ['before', [0, 1]],
    ['after', [1, 0]],
  ])(
    'a refused sign-out asks again for a lock still on its way, the old answer coming %s the new one',
    async (_case, order) => {
      const path = seedWorkingCopy({ bytes: 'x'.repeat(2048), state: 'dirty' })
      const ctx = setup({ openPaths: [path], budgetBytes: 256 })
      const answers: (() => void)[] = []
      const release = vi.fn(async () => {})
      const session = new EditLockSession({
        documentId: 'page1',
        path: '',
        editorId: 'e1',
        transport: {
          acquire: () =>
            new Promise((resolve) =>
              answers.push(() =>
                resolve({
                  lockId: 'l1',
                  expiresAt: '2030-01-01T00:00:00Z',
                  heartbeatIntervalMs: 30_000,
                  ttlMs: 120_000,
                }),
              ),
            ),
          release,
          heartbeat: vi.fn(),
          getState: vi.fn(),
        } as never,
      })
      const close = ctx.service.holdEditLock('page1', session)
      void session.acquire()

      expect(await ctx.service.lockSession(ownerA)).toMatchObject({ ok: false })
      await vi.waitFor(() => expect(answers).toHaveLength(2))
      for (const i of order) {
        answers[i]!()
        await new Promise((r) => setTimeout(r, 0))
      }

      expect(session.lockId()).toBe('l1')
      expect(release).not.toHaveBeenCalled()
      close()
    },
  )

  const pageOf = (
    service: UniworkDocsService,
    key: string,
    accountId: string,
    acquire: () => Promise<unknown>,
    deviceSessionId?: string,
  ) => {
    const release = vi.fn(async () => {})
    const session = new EditLockSession({
      documentId: key,
      path: '',
      editorId: 'e-' + key,
      transport: { acquire, release, heartbeat: vi.fn(), getState: vi.fn() } as never,
    })
    const close = service.holdEditLock(key, session, {
      deploymentId: 'default',
      accountId,
      ...(deviceSessionId ? { deviceSessionId } : {}),
    })
    return { session, release, close }
  }
  const granted = async () => ({
    lockId: 'l1',
    expiresAt: '2030-01-01T00:00:00Z',
    heartbeatIntervalMs: 30_000,
    ttlMs: 120_000,
  })

  it('a change of account leaves the new account pages their locks', async () => {
    const ctx = setup()
    const old = pageOf(ctx.service, 'page-old', 'acc_1', granted)
    const next = pageOf(ctx.service, 'page-new', 'acc_2', granted)
    await old.session.acquire()
    await next.session.acquire()

    await ctx.service.lockSession(ownerA, undefined, { switch: true })

    expect(old.release).toHaveBeenCalledTimes(1)
    expect(next.release).not.toHaveBeenCalled()
    expect(next.session.lockId()).toBe('l1')
    old.close()
    next.close()
  })

  it('the clean-up of a session that left spares the same account signed in again', async () => {
    const ctx = setup()
    const left = pageOf(ctx.service, 'page-left', 'acc_1', granted, 's1')
    const back = pageOf(ctx.service, 'page-back', 'acc_1', granted, 's2')
    await left.session.acquire()
    await back.session.acquire()

    const gone = { ...ownerA, deviceSessionId: 's1' }
    await ctx.service.lockSession(gone, undefined, { switch: true })

    expect(left.release).toHaveBeenCalledTimes(1)
    expect(back.release).not.toHaveBeenCalled()
    expect(back.session.lockId()).toBe('l1')
    left.close()
    back.close()
  })

  it('a refused sign-out asks for nothing on behalf of a page that held no lock', async () => {
    const path = seedWorkingCopy({ bytes: 'x'.repeat(2048), state: 'dirty' })
    const ctx = setup({ openPaths: [path], budgetBytes: 256 })
    const acquire = vi.fn(async () => {
      throw new UniworkDocError('edit_locked', {
        editLock: { holderName: 'Lan', since: 's', heldByMe: false } as never,
      })
    })
    const page = pageOf(ctx.service, 'page-busy', 'acc_1', acquire)
    await page.session.acquire()
    expect(page.session.view().phase).toBe('other')

    expect(await ctx.service.lockSession(ownerA)).toMatchObject({ ok: false })

    expect(acquire).toHaveBeenCalledTimes(1)
    expect(page.session.view()).toMatchObject({ phase: 'other', holderName: 'Lan' })
    page.close()
  })

  it('a lock that arrives after its page was closed is given back', async () => {
    const ctx = setup()
    let answer: () => void = () => {}
    const release = vi.fn(async () => {})
    const session = new EditLockSession({
      documentId: 'page1',
      path: '',
      editorId: 'e1',
      transport: {
        acquire: () =>
          new Promise((resolve) => {
            answer = () =>
              resolve({
                lockId: 'l1',
                expiresAt: '2030-01-01T00:00:00Z',
                heartbeatIntervalMs: 30_000,
                ttlMs: 120_000,
              })
          }),
        release,
        heartbeat: vi.fn(),
        getState: vi.fn(),
      } as never,
    })
    const close = ctx.service.holdEditLock('page1', session)
    void session.acquire()
    close()
    await new Promise((r) => setTimeout(r, 0))
    answer()
    await vi.waitFor(() =>
      expect(release).toHaveBeenCalledWith({ documentId: 'page1', lockId: 'l1' }),
    )
  })

  it('a refused sign-out leaves a page closed before it alone', async () => {
    const path = seedWorkingCopy({ bytes: 'x'.repeat(2048), state: 'dirty' })
    const ctx = setup({ openPaths: [path], budgetBytes: 256 })
    const page = await openPage(ctx.service)
    page.close()

    expect(await ctx.service.lockSession(ownerA)).toMatchObject({ ok: false })

    expect(page.acquire).toHaveBeenCalledTimes(1)
    expect(ctx.service.hasEditLocksToRelease()).toBe(false)
  })

  it('window focus wakes a page that was offline, and checks a held one for expiry', async () => {
    const ctx = setup()
    let now = 0
    let online = false
    const session = new EditLockSession({
      documentId: 'page1',
      path: '',
      editorId: 'e1',
      clock: { now: () => now },
      transport: {
        acquire: async () => {
          if (!online) throw new Error('offline')
          return {
            lockId: 'l1',
            expiresAt: '2030-01-01T00:00:00Z',
            heartbeatIntervalMs: 30_000,
            ttlMs: 120_000,
          }
        },
        release: async () => {},
        heartbeat: vi.fn(),
        getState: vi.fn(),
      } as never,
    })
    const close = ctx.service.holdEditLock('page1', session)
    await session.acquire()
    expect(session.view().phase).toBe('unreachable')

    online = true
    ctx.service.noteWindowFocus()
    await vi.waitFor(() => expect(session.view().phase).toBe('held'))

    now = 120_001
    ctx.service.noteWindowFocus()
    expect(session.view().phase).toBe('lost')
    close()
  })

  it('5. in-flight upload/commit during sign-out: emits waiting/done, bounds wait to 30s, transitions to reconciling (or settles committed if within 30s), ignores late response', async () => {
    expect(SIGN_OUT_RECEIPT_WAIT_MS).toBe(30_000)
    const path = seedWorkingCopy({ bytes: 'v4 uploading', baseBytes: 'v3 base', state: 'saving' })
    let releaseUpload: (() => void) | null = null
    const ctx = setup({
      openPaths: [path],
      fetch: vi.fn(
        () =>
          new Promise<Response>((resolveFetch) => {
            releaseUpload = () =>
              resolveFetch(
                new Response(
                  JSON.stringify({
                    upload_id: 'late_tok',
                    checksum_sha256: hex(enc('v4 uploading')),
                    size_bytes: 12,
                    claim_expires_at: '2026-04-17T01:00:00.000Z',
                  }),
                  { status: 200, headers: { 'Content-Type': 'application/json' } },
                ),
              )
          }),
      ),
    })

    // Seed an intent in 'committing' state
    const opened = await ctx.layer.open(ownerA)
    if (opened.kind !== 'ok') throw new Error(opened.kind)
    const intents = createIntentStore(opened.store.records(INTENT_STORE_REGISTRATION.name))
    const payload = enc('v4 uploading')
    await intents.put(
      DOC,
      {
        v: 2,
        intentId: 'int_inflight_42',
        idempotencyKey: 'idem_inflight_42',
        documentId: DOC,
        orgId: 'org_a',
        workspaceId: 'ws_1',
        baseRevision: '41',
        baseVersion: 3,
        checksum: hex(payload),
        length: payload.byteLength,
        generation: 1,
        state: 'committing',
        attempt: 2,
        createdAt: '2026-04-17T00:00:00.000Z',
        updatedAt: '2026-04-17T00:00:00.000Z',
      },
      payload,
    )

    const plan = await ctx.service.signOutPlan()
    expect(plan).toEqual({
      count: 1,
      waiting: 1,
      keystoreLocked: false,
      ramOnly: 0,
    })

    let waitingCalled = 0
    const res = await ctx.service.lockSession(ownerA, () => {
      waitingCalled += 1
    })
    expect(res).toEqual({ ok: true, captureFailed: [] })
    expect(waitingCalled).toBe(1)
    // `done` belongs to the caller's finally (one per sign-out), not the service
    expect(ctx.progress).toEqual([{ phase: 'waiting' }])
    expect(ctx.slept).toContain(SIGN_OUT_RECEIPT_WAIT_MS)

    // Reopen store and verify record was transitioned to 'reconciling' with same idempotencyKey and attempt
    const reopen = await ctx.layer.open(ownerA)
    if (reopen.kind !== 'ok') throw new Error(reopen.kind)
    const intentsAfter = createIntentStore(reopen.store.records(INTENT_STORE_REGISTRATION.name))
    const rec = await intentsAfter.get(DOC)
    expect(rec).not.toBeNull()
    expect(rec!.intent.state).toBe('reconciling')
    expect(rec!.intent.idempotencyKey).toBe('idem_inflight_42')
    expect(rec!.intent.attempt).toBe(2)

    // Release any late HTTP response: must not resurrect binding.json or overwrite the reconciling record
    releaseUpload?.()
    await Promise.resolve()
    expect(existsSync(docDir())).toBe(false)
  })

  it.each([
    ['queued', 1, 'signed-out'],
    ['reconciling', 5, 'reconciling'],
  ] as const)(
    'UNI-3045: a switch that comes while a save writes %s keeps the intent and its key',
    async (state, nth, shown) => {
      const path = seedWorkingCopy({ bytes: 'v4 restored', baseBytes: 'v3 base', state: 'dirty' })
      let writes = 0
      let locking: Promise<unknown> | undefined
      const ctx = setup({
        // the lock waits for the save, up to its limit, as in the app
        sleep: (ms) => new Promise((resolve) => void setTimeout(resolve, ms).unref()),
        // queued, validating, uploading, committing, and reconciling as the answer is lost
        storeWriting: async (tempFile) => {
          if (!tempFile.includes(INTENT_STORE_REGISTRATION.name)) return
          writes += 1
          if (writes !== nth) return
          ctx.setAccount('acc_2')
          locking = ctx.service.lockSession(ownerA, undefined, { switch: true })
          await Promise.race([
            vi.waitFor(() => expect(existsSync(tempFile)).toBe(false), 200).catch(() => undefined),
            locking,
          ])
        },
      })
      const answer = vi.mocked(ctx.fetch).getMockImplementation()!
      vi.mocked(ctx.fetch).mockImplementation(async (url, init) => {
        if (String(url).endsWith('/versions/commit')) throw new TypeError('fetch failed')
        return answer(url, init)
      })
      const mint = vi.spyOn(
        ctx.service.coordinator as unknown as {
          mintIntent(...args: unknown[]): { idempotencyKey: string }
        },
        'mintIntent',
      )
      expect((await ctx.service.coordinator.save(path))?.binding.state).toBe(shown)
      expect(await locking).toEqual({ ok: true, captureFailed: [] })

      const reopen = await ctx.layer.open(ownerA)
      if (reopen.kind !== 'ok') throw new Error(reopen.kind)
      const intents = createIntentStore(reopen.store.records(INTENT_STORE_REGISTRATION.name))
      const kept = await intents.get(DOC)
      expect(mint).toHaveBeenCalledTimes(1)
      expect(kept?.intent).toMatchObject({
        state,
        idempotencyKey: mint.mock.results[0]!.value.idempotencyKey,
      })
      expect(Buffer.from(kept!.payload).toString()).toBe('v4 restored')
    },
  )

  it('UNI-3045: a switch closes the clean document and the store though a write hangs', async () => {
    const path = seedWorkingCopy({ state: 'saved' })
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const ctx = setup({
      openPaths: [path],
      closeNow: true,
      storeWriting: (tempFile) =>
        tempFile.includes(FEED_CURSORS_REGISTRATION.name) ? held : Promise.resolve(),
    })
    const opened = await ctx.service.openSyncStore()
    if (opened.kind !== 'ok') throw new Error(opened.kind)
    const cursors = opened.records(FEED_CURSORS_REGISTRATION.name)
    const writing = cursors.write('cursor', enc('1'))
    const cursorDir = join(dir, 'uniwork-sync', 'store', 'default', 'acc_1')
    await vi.waitFor(() =>
      expect(readdirSync(join(cursorDir, FEED_CURSORS_REGISTRATION.name))).toHaveLength(1),
    )

    ctx.setAccount('acc_2')
    ctx.service.noteSessionIdentity()
    const plan = ctx.service.planSignOut(ownerA)
    const locking = plan.then(() => ctx.service.lockSession(ownerA, undefined, { switch: true }))
    try {
      await vi.waitFor(async () => {
        expect(ctx.openSet.has(path)).toBe(false)
        expect(await cursors.read('cursor')).toEqual({ kind: 'interrupted' })
      })
      expect(existsSync(docDir())).toBe(false)
    } finally {
      release()
    }
    expect(await writing).toEqual({ kind: 'interrupted' })
    expect(await locking).toEqual({ ok: true, captureFailed: [] })
  })

  describe('a switch while the disk hangs on a write of the store', () => {
    const OTHER = '01J8X4DOCSHEET0000000000'
    const LIMIT = 300

    /** acc_1 types in one document and has unsaved bytes in another; then acc_2 is signed in */
    async function switchOver(hangs: (tempFile: string) => boolean) {
      const typed = seedWorkingCopy({ state: 'saved' })
      const waiting = seedWorkingCopy({
        docId: OTHER,
        name: 'Budget.xlsx',
        format: 'xlsx',
        bytes: 'cells not sent yet',
        baseBytes: 's1',
      })
      const clean = seedWorkingCopy({ docId: '01J8X4DOCCLEAN0000000000', state: 'saved' })
      const ctx = setup({
        openPaths: [typed, waiting, clean],
        closeNow: true,
        switchWaitMs: LIMIT,
        storeWriting: (file) => (hangs(file) ? new Promise(() => {}) : Promise.resolve()),
        requestModuleSave: (path) => {
          savePage(ctx, path, 'typed just before the switch')
          return true
        },
      })
      ctx.service.noteEditorDirty(typed, true)
      const noticeSwitchLoss = vi.fn()
      const boundary = new AccountBoundary({
        switchWaitMs: LIMIT,
        root: join(dir, 'uniwork-documents'),
        openPaths: () => [...ctx.openSet],
        closeDocument: async () => false,
        confirmClose: async () => true,
        closeNow: (p) => ctx.openSet.delete(p),
        aiHistoryPaths: () => [],
        forgetAiHistory: () => undefined,
        forgetLocks: () => undefined,
        closeConflictPrompt: () => undefined,
        planSignOut: (owner) => ctx.service.signOutPlan(owner),
        noticeSwitchLoss,
        lockSession: async (owner, onWaiting, options) => {
          const res = await ctx.service.lockSession(owner, onWaiting, options)
          return { ok: res.ok, lost: res.lost?.length ?? 0 }
        },
      })
      await boundary.enforce(ownerA)
      ctx.setAccount('acc_2')
      ctx.service.noteSessionIdentity()
      const over = boundary.enforce({ deploymentId: 'default', accountId: 'acc_2' })
      const ended = await Promise.race([
        over.then(() => 'switched'),
        new Promise((resolve) => setTimeout(() => resolve('still waiting'), LIMIT + 3_000)),
      ])
      return { ctx, typed, waiting, clean, ended, noticeSwitchLoss }
    }

    it('the next account sees none of its tabs, and nothing of it is lost', async () => {
      const over = await switchOver(() => true)
      expect(over.ended).toBe('switched')
      expect([...over.ctx.openSet]).toEqual([])
      // in the folders of their owner, as unsaved work
      expect(readFileSync(over.typed, 'utf8')).toBe('typed just before the switch')
      expect(readFileSync(over.waiting, 'utf8')).toBe('cells not sent yet')
      for (const id of [DOC, OTHER]) {
        await vi.waitFor(() =>
          expect(readFileSync(join(docDir(id), BINDING_FILE), 'utf8')).toContain('dirty'),
        )
      }
      expect(existsSync(over.clean)).toBe(false)
      expect(over.noticeSwitchLoss).not.toHaveBeenCalled()
      // acc_2 cannot open them, and acc_1 can, back again
      expect(over.ctx.service.refuseLockedPath(over.typed)).toBe(true)
      over.ctx.setAccount('acc_1')
      void over.ctx.service.restoreParked(ownerA)
      expect(over.ctx.service.refuseLockedPath(over.typed)).toBe(false)
    })

    it('an upload that takes longer than the limit keeps nothing from being parked', async () => {
      const path = seedWorkingCopy({ bytes: 'not sent yet', baseBytes: 's1' })
      const ctx = setup({
        openPaths: [path],
        closeNow: true,
        switchWaitMs: LIMIT,
        sleep: () => new Promise(() => {}),
      })
      const service = ctx.service as unknown as { queuePass: Promise<void> | null }
      service.queuePass = new Promise(() => {})
      await ctx.service.lockSession(ownerA, undefined, { switch: true })
      expect(ctx.openSet.has(path)).toBe(false)
      expect(existsSync(docDir())).toBe(false)
      const reopen = await ctx.layer.open(ownerA)
      if (reopen.kind !== 'ok') throw new Error(reopen.kind)
      const parked = createParkedStore(reopen.store.records(PARKED_STORE_REGISTRATION.name))
      expect(await parked.list()).toEqual([DOC])
    })

    it('a document that was parked before the disk hung leaves no folder', async () => {
      let writes = 0
      const over = await switchOver(
        (file) => file.includes(PARKED_STORE_REGISTRATION.name) && ++writes > 1,
      )
      expect(over.ended).toBe('switched')
      expect([...over.ctx.openSet]).toEqual([])
      expect([over.typed, over.waiting].filter((path) => existsSync(path))).toHaveLength(1)
      expect(over.noticeSwitchLoss).not.toHaveBeenCalled()
    })
  })

  describe('a switch has one deadline, whatever hangs', () => {
    const never = () => new Promise<never>(() => {})
    const settled = (work: Promise<unknown>, ms: number) =>
      Promise.race([
        work.then(() => 'switched'),
        new Promise((resolve) => setTimeout(() => resolve('still waiting'), ms)),
      ])

    it('the waits for the store and for an upload do not add up', async () => {
      const ctx = setup({ closeNow: true, switchWaitMs: 1_000, sleep: never })
      const service = ctx.service as unknown as Record<string, unknown>
      service.queuePass = never()
      service.openStoreOf = never
      const since = performance.now()
      await ctx.service.lockSession(ownerA, undefined, { switch: true })
      expect(performance.now() - since).toBeLessThan(1_500)
    })

    it('marking the folder as unsaved holds up nothing, and a late mark leaves a newer binding', async () => {
      const path = seedWorkingCopy({ bytes: 'not sent yet', baseBytes: 's1', state: 'saved' })
      const ctx = setup({ openPaths: [path], closeNow: true, switchWaitMs: 200 })
      ;(ctx.service as unknown as Record<string, unknown>).openStoreOf = never
      const file = join(docDir(), BINDING_FILE)
      let answer!: () => void
      disk.held = new Promise((resolve) => (answer = resolve))
      disk.holds = (file) => file.startsWith('write') && file.includes(BINDING_FILE)
      try {
        const over = ctx.service.lockSession(ownerA, undefined, { switch: true })
        expect(await settled(over, 2_000)).toBe('switched')
        expect(ctx.openSet.has(path)).toBe(false)
        expect(readFileSync(path, 'utf8')).toBe('not sent yet')
        // its owner is back and has saved
        const newer = readFileSync(file, 'utf8').replace('"saved"', '"conflict"')
        writeFileSync(file, newer)
        answer()
        await new Promise((resolve) => setTimeout(resolve, 200))
        expect(readFileSync(file, 'utf8')).toBe(newer)
        expect(readdirSync(docDir()).sort()).toEqual(['Plan.docx', BINDING_FILE])
      } finally {
        answer()
      }
    })

    const recoveryOf = (path: string) =>
      join(
        dir,
        'docs-autosave',
        `${createHash('sha1').update(path).digest('hex').slice(0, 16)}.docx`,
      )
    const parkedBytes = async (ctx: ReturnType<typeof setup>, key = DOC) => {
      const reopen = await ctx.layer.open(ownerA)
      if (reopen.kind !== 'ok') throw new Error(reopen.kind)
      const parked = createParkedStore(reopen.store.records(PARKED_STORE_REGISTRATION.name))
      const copy = await parked.take(key)
      return copy ? new TextDecoder().decode(copy.bytes) : null
    }

    it.each([
      ['the file', false],
      ['a recovery copy', true],
    ])(
      'what the editor saves while the parking waits outlives %s taken before',
      async (_, lost) => {
        const path = seedWorkingCopy({ state: 'saved' })
        if (lost) {
          mkdirSync(dirname(recoveryOf(path)), { recursive: true })
          await new Promise((resolve) => setTimeout(resolve, 15))
          writeFileSync(recoveryOf(path), 'version A')
        }
        let parking = false
        const ctx = setup({
          openPaths: [path],
          closeNow: true,
          // enough for a slow disk to come to the parking, which then takes all that is left
          switchWaitMs: 2_000,
          // parking hangs, and meanwhile the page writes what was typed last
          storeWriting: (file) => {
            if (!file.includes(PARKED_STORE_REGISTRATION.name)) return Promise.resolve()
            parking = true
            writeFileSync(path, 'version B')
            return never()
          },
          requestModuleSave: () => {
            if (!lost) savePage(ctx, path, 'version A')
            return true
          },
        })
        ctx.service.noteEditorDirty(path, true)
        const over = ctx.service.lockSession(ownerA, undefined, { switch: true })
        expect(await settled(over, 4_000)).toBe('switched')
        expect(parking).toBe(true)
        await vi.waitFor(() =>
          expect(readFileSync(join(docDir(), BINDING_FILE), 'utf8')).toContain('"dirty"'),
        )
        expect(readFileSync(path, 'utf8')).toBe('version B')
      },
    )

    it('a folder that does not answer holds up neither the switch nor the other documents', async () => {
      const DEAD = '01J8X4DOCADEAD0000000000'
      const dead = seedWorkingCopy({ docId: DEAD, state: 'saved' })
      const alive = seedWorkingCopy({ state: 'saved' })
      const ctx = setup({
        openPaths: [dead, alive],
        closeNow: true,
        switchWaitMs: 2_000,
        requestModuleSave: (path) => {
          savePage(ctx, path, 'typed last')
          return true
        },
      })
      ctx.service.noteEditorDirty(alive, true)
      ctx.service.noteEditorDirty(dead, true)
      let answer!: () => void
      disk.held = new Promise((resolve) => (answer = resolve))
      disk.holds = (file) => file.startsWith('read') && file.includes(DEAD)
      const over = ctx.service.lockSession(ownerA, undefined, { switch: true })
      expect(await settled(over, 4_000)).toBe('switched')
      expect([...ctx.openSet]).toEqual([])
      expect(await parkedBytes(ctx)).toBe('typed last')
      expect(existsSync(docDir())).toBe(false)
      // the answer comes after the switch: nothing of that folder is deleted any more
      answer()
      await ctx.foldersWritten()
      expect(readFileSync(dead, 'utf8')).toBe('typed last')
      expect(readFileSync(join(docDir(DEAD), BINDING_FILE), 'utf8')).toContain('"dirty"')
    })

    it.each([
      ['says too late that it has edits', 1_800, true, true, 'the recovery copy'],
      ['cannot say whether it has edits', 0, null, true, 'the recovery copy'],
      ['says nothing in time about a copy kept here', 1_800, false, false, 'v3 base'],
    ])('a page that %s loses nothing', async (_, after, dirty, recovered, newest) => {
      const path = seedWorkingCopy({ state: recovered ? 'saved' : 'conflict' })
      const recovery = recoveryOf(path)
      if (recovered) {
        mkdirSync(dirname(recovery), { recursive: true })
        await new Promise((resolve) => setTimeout(resolve, 15))
        writeFileSync(recovery, newest)
      }
      const ctx = setup({
        openPaths: [path],
        closeNow: true,
        switchWaitMs: 2_000,
        editorStateOf: async () => {
          await new Promise((resolve) => setTimeout(resolve, after))
          return { dirty, aiRunning: false, aiEpoch: 0 }
        },
        requestModuleSave: () => true,
        onClosed: () => rmSync(recovery, { force: true }),
      })
      await ctx.service.lockSession(ownerA, undefined, { switch: true })
      expect(ctx.openSet.has(path)).toBe(false)
      expect(await parkedBytes(ctx)).toBe(newest)
    })

    describe('the newest text there is of a document survives', () => {
      type Page = 'clean' | 'dirty' | 'silent' | 'cannot say'
      type File = 'unchanged' | 'changed while asked' | 'changed while parked'
      type Copy = 'none' | 'older' | 'newer'
      const pages: Page[] = ['clean', 'dirty', 'silent', 'cannot say']
      const files: File[] = ['unchanged', 'changed while asked', 'changed while parked']
      const copies: Copy[] = ['none', 'older', 'newer']
      const all = pages.flatMap((page) =>
        files.flatMap((file) => copies.map((copy) => ({ page, file, copy }))),
      )
      type Stop = 'none' | 'parked' | 'copies cleared' | 'file removed' | 'binding removed'
      const stops: Stop[] = ['none', 'parked', 'copies cleared', 'file removed', 'binding removed']
      const rows = stops.flatMap((stop) => all.map((row) => ({ ...row, hangs: false, stop })))
      const late = copies.map((copy) => ({
        page: 'dirty' as Page,
        file: 'changed while parked' as File,
        copy,
        hangs: true,
        stop: 'none' as Stop,
      }))

      it.each([...rows, ...late])(
        'page $page, file $file, recovery copy $copy, second parking hangs: $hangs, stops: $stop',
        async ({ page, file, copy, hangs, stop }) => {
          const parks = file === 'changed while parked'
          const path = seedWorkingCopy(
            parks ? { bytes: 'version A', baseBytes: 'v3 base' } : { state: 'saved' },
          )
          const recovery = recoveryOf(path)
          mkdirSync(dirname(recovery), { recursive: true })
          const at = Date.now() / 1000
          utimesSync(path, at - 60, at - 60)
          let newest = parks ? 'version A' : 'v3 base'
          const write = (target: string, text: string, time: number) => {
            writeFileSync(target, text)
            utimesSync(target, time, time)
          }
          if (copy === 'older') write(recovery, 'an old copy', at - 120)
          const addCopy = (time: number) => {
            if (copy === 'newer') write(recovery, (newest = 'version C'), time)
          }
          if (file === 'unchanged') addCopy(at - 30)
          let changed = false
          const change = () => {
            if (changed) return
            changed = true
            write(path, (newest = 'version B'), at - 20)
            addCopy(at - 10)
          }
          let parkings = 0
          let answer!: () => void
          const held = new Promise<void>((resolve) => (answer = resolve))
          const ctx = setup({
            openPaths: [path],
            closeNow: true,
            switchWaitMs: page === 'silent' || hangs ? 1_500 : 10_000,
            editorStateOf: async () => {
              if (file === 'changed while asked') change()
              if (page === 'silent') return never()
              const dirty = page === 'cannot say' ? null : page === 'dirty'
              return { dirty, aiRunning: false, aiEpoch: 0 }
            },
            requestModuleSave: () => true,
            storeWriting: async (temp) => {
              if (!temp.includes(PARKED_STORE_REGISTRATION.name)) return
              parkings += 1
              if (parks) change()
              if (hangs && parkings > 1) await held
            },
            onClosed: () => rmSync(recovery, { force: true }),
          })
          const halt = () => {
            throw new Error('stopped')
          }
          if (stop === 'parked') {
            vi.spyOn(ctx.service, 'closeConflictPrompt').mockImplementation(halt)
          }
          disk.removing = (target) => {
            if (stop === 'none' || target !== docDir()) return
            if (stop === 'file removed') unlinkSync(path)
            if (stop === 'binding removed') unlinkSync(join(docDir(), BINDING_FILE))
            halt()
          }
          const over = ctx.service.lockSession(ownerA, undefined, { switch: true })
          const stopped = await over.then(
            () => false,
            () => true,
          )
          disk.removing = () => undefined
          vi.restoreAllMocks()
          ctx.openSet.clear()
          answer()
          await ctx.foldersWritten()
          expect(changed).toBe(file !== 'unchanged')
          expect(stopped).toBe(stop !== 'none')
          const inPlace = () => (existsSync(path) ? readFileSync(path, 'utf8') : null)
          if (!stopped) {
            if (hangs) expect(existsSync(path)).toBe(true)
            if (newest === 'v3 base') {
              // nothing unsaved: the folder goes, and the server has the text
              expect([await parkedBytes(ctx), inPlace()]).toEqual([null, null])
            } else if (!existsSync(path)) expect(await parkedBytes(ctx)).toBe(newest)
          }
          // its owner gets the newest text back, or is offered it at the next opening
          const offered = () =>
            existsSync(recovery) && statSync(recovery).mtimeMs > statSync(path).mtimeMs
              ? readFileSync(recovery, 'utf8')
              : null
          await ctx.service.restoreParked(ownerA)
          // the older copy that was parked first waits for an answer beside the newer file
          expect(await parkedBytes(ctx)).toBe(hangs ? 'version A' : null)
          if (newest === 'v3 base') {
            expect([null, 'v3 base']).toContain(inPlace())
            return
          }
          expect([inPlace(), existsSync(path) ? offered() : null]).toContain(newest)
          if (!stopped) expect(inPlace()).toBe(newest)
          expect(readFileSync(join(docDir(), BINDING_FILE), 'utf8')).toMatch(/"(dirty|saved)"/)
        },
      )
    })

    it('a document that changes while the next one hangs keeps its folder', async () => {
      const NEXT = '01J8X4DOCZLAST0000000000'
      const first = seedWorkingCopy({ bytes: 'version A', baseBytes: 'v3 base' })
      const next = seedWorkingCopy({ docId: NEXT, bytes: 'next', baseBytes: 'v3 base' })
      let parkings = 0
      const ctx = setup({
        openPaths: [first, next],
        closeNow: true,
        switchWaitMs: 1_500,
        storeWriting: async (file) => {
          if (!file.includes(PARKED_STORE_REGISTRATION.name) || ++parkings < 2) return
          // both, because a disk lists its folders in any order: one is parked, one hangs
          for (const path of [first, next]) writeFileSync(path, 'version B')
          await never()
        },
      })
      await ctx.service.lockSession(ownerA, undefined, { switch: true })
      expect(parkings).toBe(2)
      expect(readFileSync(first, 'utf8')).toBe('version B')
      expect(readFileSync(next, 'utf8')).toBe('version B')
    })

    it('a document that goes on changing is parked twice and then keeps its folder', async () => {
      const path = seedWorkingCopy({ bytes: 'version 0', baseBytes: 'v3 base' })
      let parkings = 0
      const ctx = setup({
        openPaths: [path],
        closeNow: true,
        storeWriting: async (file) => {
          if (!file.includes(PARKED_STORE_REGISTRATION.name)) return
          writeFileSync(path, `version ${++parkings}`)
          if (parkings > 5) await never()
        },
      })
      // the tab goes in the middle of it, as when its person closes it
      const service = ctx.service as unknown as { sweepRecoveryPaths: () => Promise<string[]> }
      service.sweepRecoveryPaths = async () => {
        ctx.openSet.clear()
        return []
      }
      expect(await settled(ctx.service.lockSession(ownerA), 5_000)).toBe('switched')
      expect(parkings).toBe(2)
      expect(readFileSync(path, 'utf8')).toBe('version 2')
    })

    it.each([
      ['waits until a recovery copy is in the kept folder', false],
      ['is called off when that copy cannot be written', true],
    ])('a sign-out %s', async (_, fails) => {
      const path = seedWorkingCopy({ bytes: 'version A', baseBytes: 'v3 base' })
      const recovery = recoveryOf(path)
      mkdirSync(dirname(recovery), { recursive: true })
      let parkings = 0
      const ctx = setup({
        openPaths: [path],
        closeNow: true,
        // the page writes its copy each time the document is being parked
        storeWriting: async (file) => {
          if (!file.includes(PARKED_STORE_REGISTRATION.name)) return
          writeFileSync(recovery, `version B${++parkings}`)
          const later = Date.now() / 1000 + parkings * 10
          utimesSync(recovery, later, later)
        },
        onClosed: () => {
          expect(readFileSync(path, 'utf8')).toBe('version B2')
          rmSync(recovery, { force: true })
        },
      })
      let answer!: (error?: Error) => void
      disk.held = new Promise<void>((resolve, reject) => {
        answer = (error) => (error ? reject(error) : resolve())
      })
      disk.holds = (file) => file.startsWith('write') && file.includes('.Plan.docx.')
      const out = ctx.service.lockSession(ownerA)
      expect(await settled(out, 600)).toBe('still waiting')
      answer(fails ? new Error('disk full') : undefined)
      expect((await out).ok).toBe(!fails)
      expect(ctx.openSet.has(path)).toBe(fails)
      expect(readFileSync(path, 'utf8')).toBe(fails ? 'version A' : 'version B2')
      expect(existsSync(recovery)).toBe(fails)
    })

    it('a sign-out is called off when a page writes its copy while another folder is written', async () => {
      const NEXT = '01J8X4DOCZLAST0000000000'
      const paths = [
        seedWorkingCopy({ bytes: 'version 0', baseBytes: 'v3 base' }),
        seedWorkingCopy({ docId: NEXT, name: 'Next.docx', bytes: 'next 0', baseBytes: 'v3 base' }),
      ]
      let clock = Date.now() / 1000
      let parkings = 0
      const autosave = (path: string, text: string) => {
        mkdirSync(dirname(recoveryOf(path)), { recursive: true })
        writeFileSync(recoveryOf(path), text)
        clock += 10
        utimesSync(recoveryOf(path), clock, clock)
      }
      const ctx = setup({
        openPaths: paths,
        closeNow: true,
        // both pages write a copy at each parking, so both folders have to stay
        storeWriting: async (file) => {
          if (!file.includes(PARKED_STORE_REGISTRATION.name)) return
          parkings += 1
          for (const path of paths) autosave(path, `version ${parkings}`)
        },
        onClosed: () => {
          for (const path of paths) {
            if (!ctx.openSet.has(path)) rmSync(recoveryOf(path), { force: true })
          }
        },
      })
      let answer!: () => void
      let nextIsWritten = false
      disk.held = new Promise((resolve) => (answer = resolve))
      disk.holds = (file) => {
        const next = file.startsWith('write') && file.includes('.Next.docx.')
        nextIsWritten ||= next
        return next
      }
      const out = ctx.service.lockSession(ownerA)
      await vi.waitFor(() => expect(nextIsWritten).toBe(true), 5_000)
      expect(readFileSync(paths[0], 'utf8')).toBe(`version ${parkings}`)
      autosave(paths[0], 'typed last')
      answer()
      expect((await out).ok).toBe(false)
      expect([...ctx.openSet]).toEqual(paths)
      expect(readFileSync(recoveryOf(paths[0]), 'utf8')).toBe('typed last')
    })

    it('a file that cannot be read keeps its folder and holds up no other', async () => {
      const NEXT = '01J8X4DOCZLAST0000000000'
      const bad = seedWorkingCopy({ bytes: 'version A', baseBytes: 'v3 base' })
      seedWorkingCopy({ docId: NEXT, bytes: 'next', baseBytes: 'v3 base' })
      const ctx = setup({ closeNow: true })
      disk.unreadable = bad
      expect((await ctx.service.lockSession(ownerA)).ok).toBe(true)
      disk.unreadable = ''
      expect(readFileSync(bad, 'utf8')).toBe('version A')
      expect(existsSync(docDir(NEXT))).toBe(false)
      expect(await parkedBytes(ctx, NEXT)).toBe('next')
    })

    describe('a parked copy beside a file', () => {
      async function beside(
        file: string,
        fileHash?: string,
        opts: Parameters<typeof setup>[0] = {},
      ) {
        const path = seedWorkingCopy({ bytes: file, baseBytes: 'v3 base' })
        const ctx = setup({ closeNow: true, ...opts })
        const open = await ctx.service.openSyncStore()
        if (open.kind !== 'ok') throw new Error(open.kind)
        const parked = createParkedStore(open.records(PARKED_STORE_REGISTRATION.name))
        const binding = (await ctx.service.store.readDir(docDir()))!
        const at = '2026-01-01T00:00:00.000Z'
        const bytes = enc('version B')
        await parked.park({ documentKey: DOC, binding, bytes, parkedAt: at, fileHash })
        return { ctx, path, recovery: recoveryOf(path) }
      }

      it('goes back over the file it was parked from, though that one is unsaved too', async () => {
        const { ctx, path } = await beside('version A', hex(enc('version A')))
        await ctx.service.restoreParked(ownerA)
        expect(readFileSync(path, 'utf8')).toBe('version B')
        expect(await parkedBytes(ctx)).toBeNull()
      })

      it('is offered as the recovery copy of a file that was written since', async () => {
        const { ctx, path, recovery } = await beside('version X', hex(enc('version A')))
        await ctx.service.restoreParked(ownerA)
        expect(readFileSync(path, 'utf8')).toBe('version X')
        expect(readFileSync(recovery, 'utf8')).toBe('version B')
        expect(statSync(recovery).mtimeMs).toBeGreaterThan(statSync(path).mtimeMs)
        // not opened, so not answered: the next restore asks still
        await ctx.service.restoreParked(ownerA)
        expect(await parkedBytes(ctx)).toBe('version B')
      })

      it.each([
        ['has not answered', 'version C', 'version B'],
        ['took it', 'version B, edited', null],
        ['discarded it', 'version C', null],
      ])('outlives a second switch when its person %s', async (answer, file, waits) => {
        const open = { dirty: null as boolean | null }
        const { ctx, path, recovery } = await beside('version C', hex(enc('version A')), {
          switchWaitMs: 5_000,
          editorStateOf: async () => ({ ...open, aiRunning: false, aiEpoch: 0 }),
          requestModuleSave: (target) => {
            savePage(ctx, target, 'version B, edited')
            rmSync(recoveryOf(target), { force: true })
            return true
          },
          // as the modules do when a tab closes
          onClosed: () => rmSync(recovery, { force: true }),
        })
        await ctx.service.restoreParked(ownerA)
        ctx.openSet.add(path)
        if (answer === 'took it') open.dirty = true
        if (answer === 'discarded it') {
          open.dirty = false
          rmSync(recovery)
        }
        await ctx.service.lockSession(ownerA, undefined, { switch: true })
        expect(ctx.openSet.has(path)).toBe(false)
        await ctx.foldersWritten()
        await ctx.service.restoreParked(ownerA)
        expect(readFileSync(path, 'utf8')).toBe(file)
        expect(await parkedBytes(ctx)).toBe(waits)
        expect(existsSync(recovery) ? readFileSync(recovery, 'utf8') : null).toBe(waits)
      })

      it('goes when its person discarded it, without a lock', async () => {
        const { ctx, path, recovery } = await beside('version C', hex(enc('version A')))
        await ctx.service.restoreParked(ownerA)
        rmSync(recovery)
        await ctx.service.restoreParked(ownerA)
        expect(await parkedBytes(ctx)).toBeNull()
        expect(existsSync(recovery)).toBe(false)
        expect(readFileSync(path, 'utf8')).toBe('version C')
      })

      it('waits in the store while there is a recovery copy, and the next lock leaves both', async () => {
        const { ctx, path, recovery } = await beside('version X', hex(enc('version A')))
        mkdirSync(dirname(recovery), { recursive: true })
        writeFileSync(recovery, 'version C')
        await ctx.service.restoreParked(ownerA)
        expect(await parkedBytes(ctx)).toBe('version B')
        await ctx.service.lockSession(ownerA)
        expect(readFileSync(path, 'utf8')).toBe('version X')
        expect(readFileSync(recovery, 'utf8')).toBe('version C')
        expect(await parkedBytes(ctx)).toBe('version B')
      })

      it('of an older build is restored as it was then', async () => {
        const { ctx, path } = await beside('version X')
        await ctx.service.restoreParked(ownerA)
        expect(readFileSync(path, 'utf8')).toBe('version B')
        expect(await parkedBytes(ctx)).toBeNull()
      })
    })

    it('a sign-out right after waits for a recovery copy that is still being put away', async () => {
      const path = seedWorkingCopy({ state: 'saved' })
      const recovery = recoveryOf(path)
      mkdirSync(dirname(recovery), { recursive: true })
      await new Promise((resolve) => setTimeout(resolve, 15))
      writeFileSync(recovery, 'typed, only in the recovery copy')
      let storeAnswers!: () => void
      const store = new Promise<void>((resolve) => (storeAnswers = resolve))
      const ctx = setup({
        openPaths: [path],
        closeNow: true,
        switchWaitMs: 300,
        storeWriting: () => store,
        requestModuleSave: () => true,
        onClosed: () => rmSync(recovery, { force: true }),
      })
      ctx.service.noteEditorDirty(path, true)
      let answer!: () => void
      disk.held = new Promise((resolve) => (answer = resolve))
      disk.holds = (file) => file.startsWith('write') && file.includes('.Plan.docx.')
      await ctx.service.lockSession(ownerA, undefined, { switch: true })
      // its owner is back and leaves at once, while the disk still holds the write
      storeAnswers()
      await ctx.service.restoreParked(ownerA)
      const out = ctx.service.lockSession(ownerA)
      await settled(out, 100)
      answer()
      expect((await out).ok).toBe(true)
      expect(await parkedBytes(ctx)).toBe('typed, only in the recovery copy')
    })

    it('counts from the plan on: what the lock gets is what is left', async () => {
      const lockSession = vi.fn(async (_owner, _onWaiting, options?: LockOptions) => {
        await options?.limit?.within(never())
        return { ok: true, lost: 0 }
      })
      const boundary = new AccountBoundary({
        root: join(dir, 'uniwork-documents'),
        openPaths: () => [],
        closeDocument: async () => true,
        confirmClose: async () => true,
        closeNow: () => undefined,
        aiHistoryPaths: () => [],
        forgetAiHistory: () => undefined,
        forgetLocks: () => undefined,
        closeConflictPrompt: () => undefined,
        planSignOut: never,
        lockSession,
        switchWaitMs: 400,
      })
      await boundary.enforce(ownerA)
      const over = boundary.enforce({ deploymentId: 'default', accountId: 'acc_2' })
      expect(await settled(over, 700)).toBe('switched')
      expect(lockSession).toHaveBeenCalledOnce()
    })

    it('a page that does not answer leaves the others their time', async () => {
      const dead = seedWorkingCopy({ docId: '01J8X4DOCADEAD0000000000', state: 'saved' })
      const alive = seedWorkingCopy({ state: 'saved' })
      const ctx = setup({
        openPaths: [dead, alive],
        closeNow: true,
        switchWaitMs: 1_000,
        sleep: never,
        requestModuleSave: (path) => {
          if (path === alive) setTimeout(() => savePage(ctx, path, 'typed last'), 50)
          return true
        },
      })
      ctx.service.noteEditorDirty(dead, true)
      ctx.service.noteEditorDirty(alive, true)
      await ctx.service.lockSession(ownerA, undefined, { switch: true })
      const reopen = await ctx.layer.open(ownerA)
      if (reopen.kind !== 'ok') throw new Error(reopen.kind)
      const parked = createParkedStore(reopen.store.records(PARKED_STORE_REGISTRATION.name))
      expect(new TextDecoder().decode((await parked.take(DOC))?.bytes)).toBe('typed last')
    })

    describe('a page that saves only what is not read-only, as the real ones do', () => {
      type Page = {
        /** the module writes: the request it was asked with is the one it answers */
        write: (text: string) => void
        /** it says that the save is there */
        confirm: (behind?: boolean) => void
      }
      /** acc_2 is live; `save` is what the module of the page does with a save it may do */
      function switched(save: (page: Page) => void, more: Parameters<typeof setup>[0] = {}) {
        const path = seedWorkingCopy({ state: 'saved' })
        const asked: string[] = []
        const ctx: ReturnType<typeof setup> = setup({
          openPaths: [path],
          closeNow: true,
          switchWaitMs: 1_500,
          sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          requestModuleSave: (target) => {
            asked.push(target)
            setTimeout(() => {
              if (!ctx.service.consumeCapture(target)) return
              setTimeout(() => {
                if (ctx.service.captureReadOnly(target)) return
                save({
                  write: (text) => writeFileSync(target, text),
                  confirm: (behind = false) => ctx.service.captureSaved(target, behind),
                })
              }, 60)
            }, 5)
            return true
          },
          ...more,
        })
        ctx.service.noteSessionIdentity()
        ctx.service.noteEditorDirty(path, true)
        ctx.setAccount('acc_2')
        const over = () => ctx.service.lockSession(ownerA, undefined, { switch: true })
        return { ctx, path, asked, over }
      }
      const saves =
        (text: string) =>
        ({ write, confirm }: Page) => {
          write(text)
          confirm()
        }
      /** version B, a recovery copy from before the last edits */
      const keepCopy = async (path: string) => {
        mkdirSync(dirname(recoveryOf(path)), { recursive: true })
        await new Promise((resolve) => setTimeout(resolve, 15))
        writeFileSync(recoveryOf(path), 'version B')
      }

      it('gives its text, which is there when its owner is back', async () => {
        const { ctx, path, over } = switched(saves('typed last'))
        expect(ctx.service.isReadOnly(path)).toBe(true)
        expect(await over()).toEqual({ ok: true, captureFailed: [] })
        expect(existsSync(docDir())).toBe(false)
        expect(await parkedBytes(ctx)).toBe('typed last')
        ctx.setAccount('acc_1')
        await ctx.service.restoreParked(ownerA)
        expect(readFileSync(path, 'utf8')).toBe('typed last')
      })

      it('is asked again when it knew only that it is read-only', async () => {
        let knows = false
        const { ctx, asked, over } = switched(() => undefined, {
          requestModuleSave: (target, refused) => {
            asked.push(target)
            if (!knows || !savePage(ctx, target, 'typed last')) refused?.()
            knows = true
            return true
          },
        })
        expect((await over()).lost).toBeUndefined()
        expect(asked).toHaveLength(2)
        expect(await parkedBytes(ctx)).toBe('typed last')
      })

      it('is not asked again once the time is over', async () => {
        const { asked, over } = switched(() => undefined, {
          requestModuleSave: (target) => asked.push(target) > 0,
          switchWaitMs: 600,
        })
        expect(await over()).toMatchObject({ lost: [DOC] })
        const before = asked.length
        await new Promise((resolve) => setTimeout(resolve, 1_100))
        expect(asked).toHaveLength(before)
      })

      it('the end of an older request leaves a newer one of the same document alone', async () => {
        const ends: Array<() => void> = []
        let answers = false
        const { ctx, path, over } = switched(() => undefined, {
          switchWaitMs: 800,
          sleep: (ms) =>
            new Promise((resolve) => {
              if (ms === 5_000) ends.push(resolve)
            }),
          requestModuleSave: (target) => {
            if (answers) {
              ends[0]!()
              setTimeout(() => savePage(ctx, target, 'typed later'), 60)
            }
            return true
          },
        })
        expect(await over()).toMatchObject({ lost: [DOC] })
        await ctx.foldersWritten()
        ctx.setAccount('acc_1')
        await ctx.service.restoreParked(ownerA)
        seedWorkingCopy({ state: 'saved' })
        ctx.openSet.add(path)
        ctx.service.noteEditorDirty(path, true)
        ctx.setAccount('acc_2')
        answers = true
        expect((await over()).lost).toBeUndefined()
        ctx.setAccount('acc_1')
        await ctx.foldersWritten()
        await ctx.service.restoreParked(ownerA)
        expect(readFileSync(path, 'utf8')).toBe('typed later')
      })

      it('wrote the same bytes and said so: nothing is lost', async () => {
        const { ctx, path, over } = switched(saves('v3 base'))
        expect(await over()).toEqual({ ok: true, captureFailed: [] })
        ctx.setAccount('acc_1')
        await ctx.service.restoreParked(ownerA)
        expect(ctx.openSet.has(path)).toBe(false)
        expect(await parkedBytes(ctx)).toBeNull()
      })

      it.each<[string, (page: Page) => void, object]>([
        ['took the request and wrote nothing', () => undefined, {}],
        ['never answers', () => undefined, { requestModuleSave: () => true }],
        ['wrote only a part of it', ({ write, confirm }) => (write('a part'), confirm(true)), {}],
        ['wrote and did not say that it is there', ({ write }) => write('which one?'), {}],
      ])('%s: its document counts as lost', async (_, save, more) => {
        const { ctx, over } = switched(save, more)
        expect(await over()).toMatchObject({ ok: true, lost: [DOC] })
        expect(ctx.openSet.size).toBe(0)
      })

      it('an earlier save that ends meanwhile is not the last one', async () => {
        let ends = false
        const { ctx, path, over } = switched(({ write }) => {
          write('an earlier text')
          ctx.service.onUserSave(path)
          ends = true
        })
        expect(await over()).toMatchObject({ lost: [DOC] })
        expect(ends).toBe(true)
        // what it wrote is kept
        ctx.setAccount('acc_1')
        await ctx.foldersWritten()
        await ctx.service.restoreParked(ownerA)
        expect(readFileSync(path, 'utf8')).toBe('an earlier text')
      })

      it('an earlier save that ends before the page has taken the request is none at all', async () => {
        const { ctx, over } = switched(() => undefined, {
          requestModuleSave: (target) => {
            writeFileSync(target, 'an earlier text')
            ctx.service.captureSaved(target, false)
            return true
          },
        })
        expect(await over()).toMatchObject({ lost: [DOC] })
      })

      it('counts as lost beside an older recovery copy, which its owner gets back', async () => {
        const { ctx, path, over } = switched(() => undefined)
        await keepCopy(path)
        // version C is only in the page, and its last save fails
        expect(await over()).toMatchObject({ ok: true, lost: [DOC] })
        ctx.setAccount('acc_1')
        await ctx.foldersWritten()
        await ctx.service.restoreParked(ownerA)
        const there = [path, recoveryOf(path)].filter((file) => existsSync(file))
        expect(there.map((file) => readFileSync(file, 'utf8'))).toContain('version B')
      })

      describe('opens nothing to the next account', () => {
        /** what every module asks before it writes; `own` is the page's own save */
        const modules = {
          docs: {
            policy: docsPolicy,
            own: (path: string) => docsPolicy.uniworkSaveDecision('user', path),
            others: (path: string) =>
              (['auto', 'mcp', 'save-as'] as const).map((origin) =>
                docsPolicy.uniworkSaveDecision(origin, path),
              ),
          },
          sheets: {
            policy: sheetsPolicy,
            own: (path: string) =>
              sheetsPolicy.uniworkSaveDecision({
                mode: 'save',
                origin: 'user',
                documentPath: path,
                targetPath: path,
                mcp: false,
              }),
            others: (path: string) =>
              (
                [
                  ['save', 'auto', false],
                  ['save-as', 'user', true],
                  ['save-as', undefined, false],
                ] as const
              ).map(([mode, origin, mcp]) =>
                sheetsPolicy.uniworkSaveDecision({
                  mode,
                  origin,
                  documentPath: path,
                  targetPath: path,
                  mcp,
                }),
              ),
          },
          slides: {
            policy: slidesPolicy,
            own: (path: string) =>
              slidesPolicy.uniworkSaveDecision({
                kind: 'save',
                origin: 'user',
                currentPath: path,
                targetPath: path,
              }),
            others: (path: string) =>
              (
                [
                  ['save', 'auto'],
                  ['mcp', 'user'],
                ] as const
              ).map(([kind, origin]) =>
                slidesPolicy.uniworkSaveDecision({
                  kind,
                  origin,
                  currentPath: path,
                  targetPath: path,
                }),
              ),
          },
          pdf: {
            policy: pdfPolicy,
            own: (path: string) =>
              pdfPolicy.uniworkSaveDecision({
                origin: 'internal',
                currentPath: path,
                targetPath: path,
                saveAs: false,
              }),
            others: (path: string) =>
              (['auto', undefined] as const).map((origin) =>
                pdfPolicy.uniworkSaveDecision({
                  origin,
                  currentPath: path,
                  targetPath: path,
                  saveAs: false,
                }),
              ),
          },
          ...Object.fromEntries(
            Object.entries({ markdown: markdownPolicy, html: htmlPolicy }).map(([name, policy]) => [
              name,
              {
                policy,
                own: (path: string) =>
                  policy.uniworkSaveDecision({
                    mode: 'save',
                    origin: 'user',
                    currentPath: path,
                    targetPath: path,
                  }),
                others: (path: string) => [
                  policy.uniworkSaveDecision({
                    mode: 'save',
                    origin: 'auto',
                    currentPath: path,
                    targetPath: path,
                  }),
                  policy.uniworkSaveDecision({
                    mode: 'save',
                    currentPath: path,
                    targetPath: path,
                    mcp: true,
                  }),
                ],
              },
            ]),
          ),
        }
        const all = Object.entries(modules)
        afterEach(() => all.forEach(([, { policy }]) => policy.setUniworkDocumentPolicy(null)))

        const nothing = (ctx: ReturnType<typeof setup>, path: string) => {
          const { service } = ctx
          expect(service.isReadOnly(path)).toBe(true)
          expect(service.ofAnotherAccount(path)).toBe(true)
          expect(service.owns(service.store.lookup(path)!)).toBe(false)
          // a tool call, the command line, AutoSave and a save under this name
          for (const [name, { others }] of all) {
            const verdicts = others(path)
            expect(verdicts.length, name).toBeGreaterThan(1)
            for (const verdict of verdicts) {
              expect(verdict, name).toMatchObject({ write: false, fireHook: false })
            }
          }
          // a save by hand that ends now is nobody's
          service.onUserSave(path)
          expect(service.docOrg(path)).toBeNull()
        }
        const sent = (ctx: ReturnType<typeof setup>) =>
          vi
            .mocked(ctx.fetch)
            .mock.calls.map(([url]) => new URL(url).pathname)
            .filter((route) => !route.endsWith('/config'))

        it.each(
          all.flatMap(([module, { own }]) =>
            (module === 'docs'
              ? (['saved it', 'refused', 'was too late', 'hangs', 'was closed'] as const)
              : (['saved it'] as const)
            ).map((end) => ({ module, own, end })),
          ),
        )('while the page of $module is asked, and after it $end', async ({ own, end }) => {
          const other = seedWorkingCopy({ docId: '01J8X4DOCCLEAN0000000000', state: 'saved' })
          let opened = 0
          const { ctx, path, over } = switched(() => undefined, {
            switchWaitMs: 800,
            requestModuleSave: (target, refused) => {
              opened += 1
              // the others ask first, and do not use the request up
              nothing(ctx, target)
              nothing(ctx, other)
              if (end === 'was closed') return false
              if (end === 'refused') refused?.()
              if (end === 'saved it' || end === 'was too late') {
                expect(own(target)).toMatchObject({ write: true, fireHook: false, captured: true })
                // it is one save
                expect(own(target).write).toBe(false)
                expect(ctx.service.consumeCapture(target)).toBe(false)
                nothing(ctx, target)
              }
              if (end === 'saved it') {
                writeFileSync(target, 'typed last')
                ctx.service.captureSaved(target, false)
              }
              return true
            },
          })
          for (const [, { policy }] of all) {
            policy.setUniworkDocumentPolicy({
              isBound: (target) => ctx.service.isBound(target),
              isReadOnly: (target) => ctx.service.isReadOnly(target),
              consumeCapture: (target) => ctx.service.consumeCapture(target),
              captureReadOnly: (target) => ctx.service.captureReadOnly(target),
              captureSaved: (target, behind) => ctx.service.captureSaved(target, behind),
            })
          }
          const res = await over()
          expect(opened).toBeGreaterThan(0)
          expect(res.lost).toEqual(end === 'saved it' ? undefined : [DOC])
          // what is there of the document now is neither written nor opened
          await ctx.foldersWritten()
          seedWorkingCopy({ state: 'saved' })
          nothing(ctx, path)
          expect(own(path).write).toBe(false)
          expect(ctx.service.captureReadOnly(path)).toBe(true)
          expect(ctx.service.refuseLockedPath(path)).toBe(true)
          // its own save, if it comes after all, is no answer any more
          ctx.service.captureSaved(path, false)
          expect(ctx.service.consumeCapture(path)).toBe(false)
          expect(sent(ctx)).toEqual([])
        })
      })
    })

    it('a recovery copy newer than the file outlives the closed tab and the next sign-out', async () => {
      const path = seedWorkingCopy({ bytes: 'v3 base', baseBytes: 'v3 base', state: 'saved' })
      const recovery = join(
        dir,
        'docs-autosave',
        `${createHash('sha1').update(path).digest('hex').slice(0, 16)}.docx`,
      )
      mkdirSync(dirname(recovery), { recursive: true })
      await new Promise((resolve) => setTimeout(resolve, 15))
      writeFileSync(recovery, 'typed, only in the recovery copy')
      let answer!: () => void
      let hangs: Promise<void> | null = new Promise((resolve) => (answer = resolve))
      const ctx = setup({
        openPaths: [path],
        closeNow: true,
        switchWaitMs: 300,
        storeWriting: () => hangs ?? Promise.resolve(),
        requestModuleSave: () => true,
        // as the Word module does when its tab closes
        onClosed: () => rmSync(recovery, { force: true }),
      })
      ctx.service.noteEditorDirty(path, true)
      await ctx.service.lockSession(ownerA, undefined, { switch: true })
      hangs = null
      answer()
      await vi.waitFor(() =>
        expect(readFileSync(path, 'utf8')).toBe('typed, only in the recovery copy'),
      )
      // back again, and out without opening it
      await ctx.service.restoreParked(ownerA)
      await ctx.service.lockSession(ownerA)
      const reopen = await ctx.layer.open(ownerA)
      if (reopen.kind !== 'ok') throw new Error(reopen.kind)
      const parked = createParkedStore(reopen.store.records(PARKED_STORE_REGISTRATION.name))
      expect(new TextDecoder().decode((await parked.take(DOC))?.bytes)).toBe(
        'typed, only in the recovery copy',
      )
    })
  })

  it('5b. in-flight commit that answers within the 30s bound settles committed before lock', async () => {
    const path = seedWorkingCopy({ bytes: 'v4 restored', baseBytes: 'v3 base', state: 'dirty' })
    let resolveCommit: (() => void) | null = null
    const ctx = setup({
      openPaths: [path],
      sleep: vi.fn((ms: number) => {
        // When lockSession starts the 30s receipt timer, the in-flight commit answers before the timer expires
        if (ms === SIGN_OUT_RECEIPT_WAIT_MS) {
          resolveCommit?.()
          return new Promise<void>(() => undefined)
        }
        return Promise.resolve()
      }),
      fetch: vi.fn(async (url: string) => {
        const pathname = new URL(url).pathname
        if (pathname.endsWith('/uploads')) {
          return new Response(
            JSON.stringify({
              upload_id: 'up_tok_fast',
              checksum_sha256: hex(enc('v4 restored')),
              size_bytes: 11,
              claim_expires_at: '2026-04-17T01:00:00.000Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (pathname.endsWith('/versions/commit')) {
          await new Promise<void>((r) => {
            resolveCommit = r
          })
          return new Response(
            JSON.stringify({
              document: { id: DOC, revision: '42', current_version: 4 },
              version: { id: 'ver_4', version: 4, checksum_sha256: hex(enc('v4 restored')) },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        throw new Error(`unexpected ${url}`)
      }),
    })

    const opened = await ctx.layer.open(ownerA)
    if (opened.kind !== 'ok') throw new Error(opened.kind)
    const intents = createIntentStore(opened.store.records(INTENT_STORE_REGISTRATION.name))
    const payload = enc('v4 restored')
    await intents.put(
      DOC,
      {
        v: 2,
        intentId: 'int_fast_1',
        idempotencyKey: 'idem_fast_1',
        documentId: DOC,
        orgId: 'org_a',
        workspaceId: 'ws_1',
        baseRevision: '41',
        baseVersion: 3,
        checksum: hex(payload),
        length: payload.byteLength,
        generation: 1,
        state: 'queued',
        attempt: 0,
        createdAt: '2026-04-17T00:00:00.000Z',
        updatedAt: '2026-04-17T00:00:00.000Z',
      },
      payload,
    )

    // Start the save dispatch so commit is in-flight when lockSession runs
    const pollPromise = ctx.service.pollSaveQueue()
    await vi.waitFor(() => {
      expect(resolveCommit).not.toBeNull()
    })

    const res = await ctx.service.lockSession(ownerA)
    await pollPromise
    expect(res).toEqual({ ok: true, captureFailed: [] })

    // Because commit settled within the 30s bound, finishCleanup deleted the committed intent, status settled to 'saved', and nothing needed to be parked
    expect(ctx.statuses.some((s) => s.state === 'saved')).toBe(true)
    const reopen = await ctx.layer.open(ownerA)
    if (reopen.kind !== 'ok') throw new Error(reopen.kind)
    const intentsAfter = createIntentStore(reopen.store.records(INTENT_STORE_REGISTRATION.name))
    expect(await intentsAfter.get(DOC)).toBeNull()
    const parkedAfter = createParkedStore(reopen.store.records(PARKED_STORE_REGISTRATION.name))
    expect(await parkedAfter.list()).toEqual([])
  })

  it('6. keystore-locked sign-out: plan reports keystoreLocked=true and ramOnly=1, skips capture, deletes working copies, writes no parked record and keeps the ciphertext byte-identical', async () => {
    const path = seedWorkingCopy({ bytes: 'v3 base', baseBytes: 'v3 base', state: 'saved' })
    const ctx = setup({ openPaths: [path], keystoreLocked: false })
    // a stored intent whose ciphertext must survive the locked sign-out untouched
    const opened = await ctx.layer.open(ownerA)
    if (opened.kind !== 'ok') throw new Error(opened.kind)
    const payload = enc('v4 queued')
    await createIntentStore(opened.store.records(INTENT_STORE_REGISTRATION.name)).put(
      DOC,
      {
        v: 2,
        intentId: 'int_locked',
        idempotencyKey: 'idem_locked',
        documentId: DOC,
        orgId: 'org_a',
        workspaceId: 'ws_1',
        baseRevision: '41',
        baseVersion: 3,
        checksum: hex(payload),
        length: payload.byteLength,
        generation: 1,
        state: 'queued',
        attempt: 0,
        createdAt: '2026-04-17T00:00:00.000Z',
        updatedAt: '2026-04-17T00:00:00.000Z',
      },
      payload,
    )
    const intentDir = join(dir, 'uniwork-sync', 'store', 'default', 'acc_1', 'intents')
    const recFile = readdirSync(intentDir).find((f) => f.endsWith('.rec'))!
    const ciphertextBefore = readFileSync(join(intentDir, recFile))

    ctx.service.noteEditorDirty(path, true)
    ctx.safeStorage.lock()
    ctx.setKeystoreLocked(true)

    const plan = await ctx.service.signOutPlan()
    expect(plan).toEqual({
      count: 1,
      waiting: 0,
      keystoreLocked: true,
      ramOnly: 1,
    })

    const res = await ctx.service.lockSession(ownerA)
    expect(res).toEqual({ ok: true, captureFailed: [] })
    expect(ctx.requestModuleSave).not.toHaveBeenCalled()
    expect(existsSync(docDir())).toBe(false)
    // no record was written while the keychain was locked: the stored ciphertext
    // of the account is unchanged byte-for-byte
    expect(readFileSync(join(intentDir, recFile)).equals(ciphertextBefore)).toBe(true)

    // the keychain comes back and the scope reopens: no parked record was left
    ctx.safeStorage.unlock()
    ctx.setKeystoreLocked(false)
    const reopen = await ctx.layer.open(ownerA)
    if (reopen.kind !== 'ok') throw new Error(reopen.kind)
    const parked = createParkedStore(reopen.store.records(PARKED_STORE_REGISTRATION.name))
    expect(await parked.list()).toEqual([])
  })

  it('7. cancel on sign-out prompt (or unconfirmed logout when count > 0): closes no tab, locks no store, deletes no working copy', async () => {
    const path = seedWorkingCopy({ bytes: 'v4 dirty', baseBytes: 'v3 base', state: 'dirty' })
    const ctx = setup({ openPaths: [path] })
    const plan = await ctx.service.signOutPlan()
    expect(plan.count).toBe(1)

    const closed: string[] = []
    let lockedCount = 0
    const boundary = new AccountBoundary({
      root: join(dir, 'uniwork-documents'),
      openPaths: () => [...ctx.openSet],
      closeDocument: async () => true,
      confirmClose: async () => true,
      closeNow: (p) => closed.push(p),
      aiHistoryPaths: () => [path],
      forgetAiHistory: () => undefined,
      forgetLocks: () => undefined,
      closeConflictPrompt: () => undefined,
      sessionOwner: () => ownerA,
      confirmSignOut: async (_owner, options) => options?.confirmed === true,
      lockStore: async () => {
        lockedCount += 1
        return true
      },
    })

    // Unconfirmed sign-out when count > 0 is refused
    expect(await boundary.beforeSignOut()).toBe(false)
    expect(closed).toEqual([])
    expect(lockedCount).toBe(0)
    expect(existsSync(path)).toBe(true)
  })

  it('8. same-account sign-in (restoreParked): B restores nothing of A; A restores working copy + binding, verifies sha256, deletes parked record, and next pollSaveQueue dispatches', async () => {
    const path = seedWorkingCopy({
      bytes: 'v4 restored',
      baseBytes: 'v3 base',
      state: 'dirty',
    })
    const ctx = setup({ openPaths: [path] })
    const opened = await ctx.layer.open(ownerA)
    if (opened.kind !== 'ok') throw new Error(opened.kind)
    const intents = createIntentStore(opened.store.records(INTENT_STORE_REGISTRATION.name))
    const payload = enc('v4 restored')
    await intents.put(
      DOC,
      {
        v: 2,
        intentId: 'int_restore_1',
        idempotencyKey: 'idem_restore_1',
        documentId: DOC,
        orgId: 'org_a',
        workspaceId: 'ws_1',
        baseRevision: '41',
        baseVersion: 3,
        checksum: hex(payload),
        length: payload.byteLength,
        generation: 1,
        state: 'queued',
        attempt: 0,
        createdAt: '2026-04-17T00:00:00.000Z',
        updatedAt: '2026-04-17T00:00:00.000Z',
      },
      payload,
    )

    // Sign out A: parks working copy and deletes plaintext folder
    expect(await ctx.service.lockSession(ownerA)).toEqual({ ok: true, captureFailed: [] })
    expect(existsSync(path)).toBe(false)

    // Sign in as B: restores nothing of A and A's folder stays absent
    ctx.setAccount('acc_2')
    ctx.service.noteSessionIdentity()
    await ctx.service.restoreParked({ deploymentId: 'default', accountId: 'acc_2' })
    expect(existsSync(docDir())).toBe(false)

    // Sign back in as A and restoreParked
    ctx.setAccount('acc_1')
    ctx.service.noteSessionIdentity()
    await ctx.service.restoreParked(ownerA)

    // Working copy and binding.json restored on disk with matching sha256
    expect(existsSync(path)).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('v4 restored')
    const restoredBinding = JSON.parse(
      readFileSync(join(docDir(), BINDING_FILE), 'utf8'),
    ) as Record<string, unknown>
    expect(restoredBinding.state).toBe('dirty')

    // Parked record removed after verification
    const reopened = await ctx.syncStore.open()
    if (reopened.kind !== 'ok') throw new Error(reopened.kind)
    const parked = createParkedStore(reopened.records(PARKED_STORE_REGISTRATION.name))
    expect(await parked.list()).toEqual([])

    // Next pollSaveQueue dispatches the queued intent and settles the binding to saved
    await ctx.service.pollSaveQueue()
    await vi.waitFor(() => {
      const settledBinding = JSON.parse(
        readFileSync(join(docDir(), BINDING_FILE), 'utf8'),
      ) as Record<string, unknown>
      expect(settledBinding.state).toBe('saved')
      expect(settledBinding.baseVersion).toBe(4)
    })
  })

  it('9. RAM cache audit + signed_out lock reason: lockSession clears all 16 caches and refuses residual working copy while signed out', async () => {
    const path = seedWorkingCopy({ bytes: 'v3 base', baseBytes: 'v3 base', state: 'saved' })
    const ctx = setup({ openPaths: [path] })
    await ctx.service.openSyncStore()

    // Populate all 16 in-memory caches on service
    const svc = ctx.service as unknown as Record<string, unknown>
    ;(svc.locks as Map<string, UniworkDocLock>).set(pathKey(path), {
      path,
      reason: 'store_newer',
      name: 'Plan.docx',
    })
    ;(svc.hashMemo as Map<string, unknown>).set(path, { mtimeMs: 1, size: 1, checksum: 'abc' })
    ;(svc.editorDirty as Set<string>).add(path)
    ;(svc.lastUserSave as Map<string, number>).set(path, 1)
    ;(svc.otherWindowStatus as Map<string, unknown>).set(path, { state: 'blocked' })
    ;(svc.selfRenamed as Map<string, string>).set(DOC, '41')
    ;(svc.remoteBars as Map<string, unknown>).set(pathKey(path), { kind: 'updated', version: 4 })
    ;(svc.remoteNotices as Map<string, unknown>).set(pathKey(path), { documentId: DOC })
    ;(svc.remoteHeld as Map<string, unknown>).set(DOC, { documentId: DOC })
    ;(svc.ownEcho as Map<string, Set<string>>).set(DOC, new Set(['41']))
    ;(svc.remoteLocked as Map<string, string>).set(DOC, 'revoked')
    ;(svc.editorAi as Map<string, unknown>).set(path, { aiRunning: true, aiEpoch: 1 })
    ;(svc.remoteDecisions as Map<string, { n: number }>).set(path, { n: 1 })
    ;(svc.remoteReloads as Map<string, Promise<void>>).set(path, Promise.resolve())
    ;(svc.orgMemberNames as Map<string, string>).set('usr_1', 'Alice')
    svc.orgMemberNamesOrg = 'org_a'
    ;(svc.migratedScopes as Set<string>).add('default/acc_1')

    // the editor is marked dirty (one of the 16 caches) and the harness module
    // never writes a capture: be-1 keeps the folder and lists the doc
    expect(await ctx.service.lockSession(ownerA)).toEqual({ ok: true, captureFailed: [DOC] })

    expect((svc.locks as Map<string, unknown>).size).toBe(0)
    expect((svc.hashMemo as Map<string, unknown>).size).toBe(0)
    expect((svc.editorDirty as Set<string>).size).toBe(0)
    expect((svc.lastUserSave as Map<string, unknown>).size).toBe(0)
    expect((svc.otherWindowStatus as Map<string, unknown>).size).toBe(0)
    expect((svc.selfRenamed as Map<string, unknown>).size).toBe(0)
    expect((svc.remoteBars as Map<string, unknown>).size).toBe(0)
    expect((svc.remoteNotices as Map<string, unknown>).size).toBe(0)
    expect((svc.remoteHeld as Map<string, unknown>).size).toBe(0)
    expect((svc.ownEcho as Map<string, unknown>).size).toBe(0)
    expect((svc.remoteLocked as Map<string, unknown>).size).toBe(0)
    expect((svc.editorAi as Map<string, unknown>).size).toBe(0)
    expect((svc.remoteDecisions as Map<string, unknown>).size).toBe(0)
    expect((svc.remoteReloads as Map<string, unknown>).size).toBe(0)
    expect((svc.orgMemberNames as Map<string, unknown>).size).toBe(0)
    expect(svc.orgMemberNamesOrg).toBeNull()
    expect((svc.migratedScopes as Set<string>).has('default/acc_1')).toBe(false)

    // Simulate a residual working copy that survived a crash before Step 4 while signed out
    ctx.setAccount(null)
    const residual = seedWorkingCopy({ bytes: 'v3 base', baseBytes: 'v3 base', state: 'saved' })
    expect(ctx.service.refuseLockedPath(residual)).toBe(true)
    expect(ctx.locks.at(-1)).toEqual({
      path: residual,
      reason: 'signed_out',
      name: 'Plan.docx',
    })
    expect(ctx.service.isReadOnly(residual)).toBe(true)
    expect(ctx.service.isLocked(residual)).toBe(true)
  })

  it('10. d1-1: a capture that never writes parks a newer recovery copy (or deletes base-only), leaves no plaintext under userData, and account B cannot open it', async () => {
    const marker = 'MARKER-REC-9a2b'
    const path = seedWorkingCopy({ bytes: 'v3 base', baseBytes: 'v3 base', state: 'saved' })
    const docsRecoveryDir = join(dir, 'docs-autosave')
    mkdirSync(docsRecoveryDir, { recursive: true })
    const recovery = join(
      docsRecoveryDir,
      `${createHash('sha1').update(path).digest('hex').slice(0, 16)}.docx`,
    )
    // recovery copy is written after the base file so its mtime is newer
    await new Promise((r) => setTimeout(r, 15))
    writeFileSync(recovery, `v4 recovery ${marker}`)

    // Second doc: capture never writes and there is no recovery copy (base only)
    const DOC_BASE = '01J8X4DOCBASEONLY0000001'
    const pathBase = seedWorkingCopy({
      docId: DOC_BASE,
      name: 'Base.docx',
      bytes: 'v3 base only',
      baseBytes: 'v3 base only',
      state: 'saved',
    })

    const ctx = setup({
      openPaths: [path, pathBase],
      // a busy / hung renderer: the capture is accepted and never writes a byte
      requestModuleSave: vi.fn(() => true),
    })
    ctx.service.noteEditorDirty(path, true)
    ctx.service.noteEditorDirty(pathBase, true)

    const plan = await ctx.service.signOutPlan()
    expect(plan.count).toBe(2)

    const res = await ctx.service.lockSession(ownerA)
    expect(res.ok).toBe(true)
    expect(res.captureFailed.sort()).toEqual([DOC, DOC_BASE].sort())

    // Both folders and recovery copy are gone
    expect(existsSync(docDir(DOC))).toBe(false)
    expect(existsSync(docDir(DOC_BASE))).toBe(false)
    expect(existsSync(recovery)).toBe(false)
    // Marker from recovery bytes is in no plaintext file under temp userData
    expect(filesContaining(dir, marker)).toEqual([])
    expect(filesContaining(dir, 'v3 base only')).toEqual([])

    // Parked record for DOC holds the recovery bytes; DOC_BASE (base-only) was not parked
    const reopen = await ctx.layer.open(ownerA)
    if (reopen.kind !== 'ok') throw new Error(reopen.kind)
    const parked = createParkedStore(reopen.store.records(PARKED_STORE_REGISTRATION.name))
    expect(await parked.list()).toEqual([DOC])
    const taken = await parked.take(DOC)
    expect(new TextDecoder().decode(taken?.bytes)).toBe(`v4 recovery ${marker}`)

    // Account B signs in: opening A's former path is not found / refused (no plaintext rendered)
    ctx.setAccount('acc_2')
    expect(existsSync(path)).toBe(false)
    expect(ctx.service.store.lookup(path)).toBeNull()
  })

  it('11. be-6/be-8: recovery copies go under the module naming, including a path whose folder is already gone', async () => {
    const path = seedWorkingCopy({ bytes: 'v3 base', baseBytes: 'v3 base', state: 'saved' })
    const docsRecoveryDir = join(dir, 'docs-autosave')
    const sheetsRecoveryDir = join(dir, 'sheets-autosave')
    mkdirSync(docsRecoveryDir, { recursive: true })
    mkdirSync(sheetsRecoveryDir, { recursive: true })
    const recoveryFor = (p: string) =>
      join(docsRecoveryDir, `${createHash('sha1').update(p).digest('hex').slice(0, 16)}.docx`)
    const sheetRecoveryFor = (p: string) =>
      join(sheetsRecoveryDir, `${createHash('sha1').update(p).digest('hex').slice(0, 16)}.xlsx`)
    writeFileSync(recoveryFor(path), 'recovery docx')
    writeFileSync(sheetRecoveryFor(path), 'recovery xlsx')
    // a path whose folder was removed while a view still had it open
    const gonePath = join(dir, 'uniwork-documents', 'default', 'acc_1', 'doc_gone', 'Gone.docx')
    writeFileSync(recoveryFor(gonePath), 'recovery docx gone')
    // naming no writer ever produced: it must not be swept (dead candidates)
    const fullHash = createHash('sha1').update(path).digest('hex')
    const deadDocs = join(docsRecoveryDir, `${fullHash}.docx`)
    const deadMeta = join(docsRecoveryDir, `${fullHash}.json`)
    const deadSheet = join(sheetsRecoveryDir, `${fullHash}.recovery.json`)
    writeFileSync(deadDocs, 'not a module file')
    writeFileSync(deadMeta, '{}')
    writeFileSync(deadSheet, '{}')

    const ctx = setup({ openPaths: [path, gonePath] })
    expect(await ctx.service.lockSession(ownerA)).toEqual({ ok: true, captureFailed: [] })

    expect(existsSync(recoveryFor(path))).toBe(false)
    expect(existsSync(sheetRecoveryFor(path))).toBe(false)
    expect(existsSync(recoveryFor(gonePath))).toBe(false)
    expect(existsSync(deadDocs)).toBe(true)
    expect(existsSync(deadMeta)).toBe(true)
    expect(existsSync(deadSheet)).toBe(true)
  })

  it('12. be-7: a refused binding write leaves no orphan plaintext; the next poll restores', async () => {
    const path = seedWorkingCopy({ bytes: 'v5 n+1', baseBytes: 'v3 base', state: 'dirty' })
    const ctx = setup({ openPaths: [path] })
    expect(await ctx.service.lockSession(ownerA)).toEqual({ ok: true, captureFailed: [] })
    expect(existsSync(path)).toBe(false)
    const parkedNow = async () => {
      const opened = await ctx.syncStore.open()
      if (opened.kind !== 'ok') throw new Error(opened.kind)
      return createParkedStore(opened.records(PARKED_STORE_REGISTRATION.name))
    }
    expect(await (await parkedNow()).list()).toEqual([DOC])

    // the restore's binding write is refused once
    const write = vi.spyOn(ctx.service.store, 'write').mockResolvedValueOnce(false)
    await ctx.service.restoreParked(ownerA)
    expect(write).toHaveBeenCalledTimes(1)
    // binding first: a refused binding write leaves no plaintext behind it
    expect(existsSync(path)).toBe(false)
    expect(existsSync(docDir())).toBe(false)
    expect(await (await parkedNow()).list()).toEqual([DOC])
    write.mockRestore()

    // the next poll restores it for good
    await ctx.service.restoreParked(ownerA)
    expect(readFileSync(path, 'utf8')).toBe('v5 n+1')
    expect(await (await parkedNow()).list()).toEqual([])
  })

  it("13. be-10: another account's S11 lock survives the sign-out", async () => {
    const path = seedWorkingCopy({ bytes: 'v3 base', baseBytes: 'v3 base', state: 'saved' })
    const ctx = setup({ openPaths: [path] })
    const otherDir = join(dir, 'uniwork-documents', 'default', 'acc_9', 'doc_9')
    const otherPath = join(otherDir, 'Other.docx')
    mkdirSync(otherDir, { recursive: true })
    writeFileSync(otherPath, 'other bytes')
    writeFileSync(join(otherDir, BINDING_FILE), JSON.stringify({ schema: 2 }))
    expect(ctx.service.refuseLockedPath(otherPath)).toBe(true)
    expect(ctx.service.currentLocks()).toHaveLength(1)

    expect(await ctx.service.lockSession(ownerA)).toEqual({ ok: true, captureFailed: [] })
    expect(ctx.service.currentLocks()).toEqual([
      { path: otherPath, reason: 'store_newer', name: 'Other.docx' },
    ])
  })

  it('14. rows 7/9/10: the sign-out shows no prompt, sends no request and mints no intent', async () => {
    const path = seedWorkingCopy({ bytes: 'v4 dirty', baseBytes: 'v3 base', state: 'dirty' })
    const ctx = setup({ openPaths: [path] })
    const opened = await ctx.layer.open(ownerA)
    if (opened.kind !== 'ok') throw new Error(opened.kind)
    const payload = enc('v4 dirty')
    await createIntentStore(opened.store.records(INTENT_STORE_REGISTRATION.name)).put(
      DOC,
      {
        v: 2,
        intentId: 'int_prompt',
        idempotencyKey: 'idem_prompt',
        documentId: DOC,
        orgId: 'org_a',
        workspaceId: 'ws_1',
        baseRevision: '41',
        baseVersion: 3,
        checksum: hex(payload),
        length: payload.byteLength,
        generation: 1,
        state: 'queued',
        attempt: 0,
        createdAt: '2026-04-17T00:00:00.000Z',
        updatedAt: '2026-04-17T00:00:00.000Z',
      },
      payload,
    )
    const intentDir = join(dir, 'uniwork-sync', 'store', 'default', 'acc_1', 'intents')
    const recFiles = readdirSync(intentDir)
      .filter((f) => f.endsWith('.rec'))
      .sort()
    expect(recFiles).toHaveLength(1)
    const ciphertextBefore = readFileSync(join(intentDir, recFiles[0]!))

    expect(await ctx.service.lockSession(ownerA)).toEqual({ ok: true, captureFailed: [] })

    // row 7: neither the module's unsaved-close prompt nor the UniWork discard
    // prompt ran for the dirty doc that had a queued intent
    expect(ctx.ui.chooseUnsavedClose).not.toHaveBeenCalled()
    expect(ctx.ui.confirmDiscard).not.toHaveBeenCalled()

    // row 9: the dispatcher sends nothing after the boundary, even on a poll
    const fetchMock = ctx.fetch as unknown as ReturnType<typeof vi.fn>
    const callsAtSignOut = fetchMock.mock.calls.length
    await ctx.service.pollSaveQueue()
    await ctx.service.setQueueOnline(true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fetchMock.mock.calls.length).toBe(callsAtSignOut)

    // row 10: no intent minted during or after the sign-out
    expect(
      readdirSync(intentDir)
        .filter((f) => f.endsWith('.rec'))
        .sort(),
    ).toEqual(recFiles)
    expect(readFileSync(join(intentDir, recFiles[0]!)).equals(ciphertextBefore)).toBe(true)
  })

  it('15. row 8: a marker from the N+1 bytes is found in no file under userData after sign-out', async () => {
    const marker = 'MARKER-N1-7f31'
    const path = seedWorkingCopy({ bytes: `v5 ${marker}`, baseBytes: 'v3 base', state: 'dirty' })
    // the crash-recovery copy of that path holds the same bytes
    const docsRecoveryDir = join(dir, 'docs-autosave')
    mkdirSync(docsRecoveryDir, { recursive: true })
    const recovery = join(
      docsRecoveryDir,
      `${createHash('sha1').update(path).digest('hex').slice(0, 16)}.docx`,
    )
    writeFileSync(recovery, `v5 ${marker}`)

    const ctx = setup({ openPaths: [path] })
    expect(await ctx.service.lockSession(ownerA)).toEqual({ ok: true, captureFailed: [] })

    // the N+1 bytes live only inside the encrypted parked record now
    expect(existsSync(path)).toBe(false)
    expect(existsSync(recovery)).toBe(false)
    expect(filesContaining(dir, marker)).toEqual([])
  })

  it('16. be-2 / d1-3: sign-out hands the deleted working copies and their baseChecksum to the module originals clearer', async () => {
    const path = seedWorkingCopy({ bytes: 'v4 edited', baseBytes: 'v3 base', state: 'dirty' })
    const ctx = setup({ openPaths: [path] })
    const clearOriginals = vi.fn()
    ctx.service.setClearOriginals(clearOriginals)

    expect(await ctx.service.lockSession(ownerA)).toEqual({ ok: true, captureFailed: [] })
    expect(clearOriginals).toHaveBeenCalledWith([{ path, baseChecksum: hex(enc('v3 base')) }])
    expect(existsSync(path)).toBe(false)
  })

  it('17. d1-6: a dirty binding whose working copy is missing (crash between binding and file write) is not counted as unsaved by planSignOut', async () => {
    const path = seedWorkingCopy({ bytes: 'v5 n+1', baseBytes: 'v3 base', state: 'dirty' })
    rmSync(path, { force: true })
    const ctx = setup({ openPaths: [] })

    const plan = await ctx.service.planSignOut(ownerA)
    expect(plan.count).toBe(0)
  })

  // A62 (UNI-1362): the plan enumerates `owner`'s folders, so its intents must
  // come from `owner`'s own store. After a switch the next account is already
  // live, and reading through the live scope planned the leaving account's
  // copies against the wrong account's intents.
  it('17b. planSignOut reads the intents of the OWNER after a switch, not the live account’s', async () => {
    const path = seedWorkingCopy({ bytes: 'v3 base', baseBytes: 'v3 base', state: 'saved' })
    const ctx = setup({ openPaths: [path] })
    // acc_1 holds a pending intent for its clean-looking copy: the only local work
    const opened = await ctx.layer.open(ownerA)
    if (opened.kind !== 'ok') throw new Error(opened.kind)
    const payload = enc('v4 queued')
    await createIntentStore(opened.store.records(INTENT_STORE_REGISTRATION.name)).put(
      DOC,
      {
        v: 2,
        intentId: 'int_1',
        idempotencyKey: 'idem_1',
        documentId: DOC,
        orgId: 'org_a',
        workspaceId: 'ws_1',
        baseRevision: '41',
        baseVersion: 3,
        checksum: hex(payload),
        length: payload.byteLength,
        generation: 1,
        state: 'queued',
        attempt: 0,
        createdAt: '2026-04-17T00:00:00.000Z',
        updatedAt: '2026-04-17T00:00:00.000Z',
      },
      payload,
    )
    // acc_2 signs in: its own store is live and holds nothing for this document
    ctx.setAccount('acc_2')

    // the leaving account's copy is still counted, from ITS store
    expect((await ctx.service.planSignOut(ownerA)).count).toBe(1)
    // and the live account's own plan sees no such copy (it owns none of these folders)
    expect(
      (await ctx.service.planSignOut({ deploymentId: 'default', accountId: 'acc_2' })).count,
    ).toBe(0)
  })

  it('18. d1-5: refusedParkedKeys drops the refusal when newerStoreIn(dir) turns false', async () => {
    const path = seedWorkingCopy({ bytes: 'v5 n+1', baseBytes: 'v3 base', state: 'dirty' })
    const ctx = setup({ openPaths: [path] })
    expect(await ctx.service.lockSession(ownerA)).toEqual({ ok: true, captureFailed: [] })
    expect(existsSync(path)).toBe(false)

    // Seed a newer-store binding in the target folder so restoreParked refuses it
    mkdirSync(docDir(), { recursive: true })
    writeFileSync(join(docDir(), BINDING_FILE), JSON.stringify({ schema: 3 }))
    await ctx.service.restoreParked(ownerA)
    expect(existsSync(path)).toBe(false)

    // Replace the newer-store folder with an empty/readable state within the same process
    rmSync(docDir(), { recursive: true, force: true })
    await ctx.service.restoreParked(ownerA)
    expect(existsSync(path)).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('v5 n+1')
  })

  it("19. d2-1: a pre-existing slides autosave copy of the owner's deck is gone after sign-out", async () => {
    const marker = 'MARKER-SLIDES-d2-1-8c4e'
    const path = seedWorkingCopy({
      name: 'Deck.pptx',
      format: 'pptx',
      bytes: 'v3 base deck',
      baseBytes: 'v3 base deck',
      state: 'saved',
    })
    const slidesRecoveryDir = join(dir, 'slides-autosave')
    mkdirSync(slidesRecoveryDir, { recursive: true })
    const slidesRecovery = join(
      slidesRecoveryDir,
      `${createHash('sha1').update(path).digest('hex').slice(0, 16)}.pptx`,
    )
    await new Promise((r) => setTimeout(r, 15))
    writeFileSync(slidesRecovery, `v4 slides recovery ${marker}`)

    const ctx = setup({
      openPaths: [path],
      requestModuleSave: vi.fn(() => true),
    })
    ctx.service.noteEditorDirty(path, true)

    const res = await ctx.service.lockSession(ownerA)
    expect(res).toEqual({ ok: true, captureFailed: [DOC] })

    // Neither the working-copy folder nor the slides-autosave recovery copy survives
    expect(existsSync(docDir(DOC))).toBe(false)
    expect(existsSync(slidesRecovery)).toBe(false)
    expect(filesContaining(dir, marker)).toEqual([])

    // The newer slides recovery copy was parked encrypted before deletion
    const reopen = await ctx.layer.open(ownerA)
    if (reopen.kind !== 'ok') throw new Error(reopen.kind)
    const parked = createParkedStore(reopen.store.records(PARKED_STORE_REGISTRATION.name))
    const taken = await parked.take(DOC)
    expect(new TextDecoder().decode(taken?.bytes)).toBe(`v4 slides recovery ${marker}`)
  })

  it('20. d2-2: park refused (store_full) for A keeps the folder locked so signed-in B cannot open it; A signing back in reopens', async () => {
    const path = seedWorkingCopy({ bytes: 'v5 secret A', baseBytes: 'v3 base', state: 'dirty' })
    const ctx = setup({ openPaths: [path], budgetBytes: 16 })

    const res = await ctx.service.lockSession(ownerA)
    expect(res.ok).toBe(false)
    // Folder stays on disk because park was refused with store_full
    expect(existsSync(path)).toBe(true)

    // Account B signs in: opening A's kept path is refused and treated as locked/read-only
    ctx.setAccount('acc_2')
    expect(ctx.service.refuseLockedPath(path)).toBe(true)
    expect(ctx.locks.at(-1)).toEqual({
      path,
      reason: 'signed_out',
      name: 'Plan.docx',
    })
    expect(ctx.service.isReadOnly(path)).toBe(true)
    expect(ctx.service.isLocked(path)).toBe(true)

    // Account A signs back in (the wiring runs restoreParked on sign-in): the
    // kept path is no longer refused or locked
    ctx.setAccount('acc_1')
    await ctx.service.restoreParked()
    expect(ctx.service.refuseLockedPath(path)).toBe(false)
    expect(ctx.service.isReadOnly(path)).toBe(false)
    expect(ctx.service.isLocked(path)).toBe(false)
  })

  it('22. Q2 = a: B is already live, a cancelled switch prompt cannot keep A open: A is locked, parked and closed, with no new intent', async () => {
    const path = seedWorkingCopy({ bytes: 'v5 n+1 of A', baseBytes: 'v3 base', state: 'dirty' })
    const ctx = setup({ openPaths: [path] })
    // a queued intent of A whose ciphertext must not change and must not multiply
    const opened = await ctx.layer.open(ownerA)
    if (opened.kind !== 'ok') throw new Error(opened.kind)
    const payload = enc('v4 queued')
    await createIntentStore(opened.store.records(INTENT_STORE_REGISTRATION.name)).put(
      DOC,
      {
        v: 2,
        intentId: 'int_switch',
        idempotencyKey: 'idem_switch',
        documentId: DOC,
        orgId: 'org_a',
        workspaceId: 'ws_1',
        baseRevision: '41',
        baseVersion: 3,
        checksum: hex(payload),
        length: payload.byteLength,
        generation: 1,
        state: 'queued',
        attempt: 0,
        createdAt: '2026-04-17T00:00:00.000Z',
        updatedAt: '2026-04-17T00:00:00.000Z',
      },
      payload,
    )
    const intentDir = join(dir, 'uniwork-sync', 'store', 'default', 'acc_1', 'intents')
    const recFiles = readdirSync(intentDir)
      .filter((f) => f.endsWith('.rec'))
      .sort()
    // A's live handle, opened before the switch
    const handle = await ctx.service.openSyncStore()
    if (handle.kind !== 'ok') throw new Error(handle.kind)
    const records = handle.records(INTENT_STORE_REGISTRATION.name)

    const confirmSignOut = vi.fn(async () => false)
    const noticeSwitchLoss = vi.fn()
    const boundary = new AccountBoundary({
      root: join(dir, 'uniwork-documents'),
      openPaths: () => [...ctx.openSet],
      closeDocument: async (p) => {
        ctx.openSet.delete(p)
        return true
      },
      confirmClose: async () => true,
      closeNow: (p) => ctx.openSet.delete(p),
      aiHistoryPaths: () => [],
      forgetAiHistory: () => undefined,
      forgetLocks: () => undefined,
      closeConflictPrompt: () => undefined,
      planSignOut: (owner) => ctx.service.signOutPlan(owner),
      confirmSignOut,
      noticeSwitchLoss,
      lockSession: async (owner) => (await ctx.service.lockSession(owner)).ok,
    })
    await boundary.enforce(ownerA)

    // B signs in: the wiring notes the identity before the boundary runs
    ctx.setAccount('acc_2')
    ctx.service.noteSessionIdentity()
    await boundary.enforce({ deploymentId: 'default', accountId: 'acc_2' })

    expect(confirmSignOut).not.toHaveBeenCalled()
    // nothing was RAM-only (the keychain is open): no notice either
    expect(noticeSwitchLoss).not.toHaveBeenCalled()
    // A's scope is locked: the handle from before the switch reads interrupted
    expect(await records.read(DOC)).toEqual({ kind: 'interrupted' })
    // A's plaintext folder is gone and its tab closed
    expect(existsSync(docDir())).toBe(false)
    expect(ctx.openSet.has(path)).toBe(false)
    // the N+1 bytes are in A's parked store
    const reopen = await ctx.layer.open(ownerA)
    if (reopen.kind !== 'ok') throw new Error(reopen.kind)
    const parked = createParkedStore(reopen.store.records(PARKED_STORE_REGISTRATION.name))
    expect(await parked.list()).toEqual([DOC])
    // and never in the store of B, the account that is live now
    const live = await ctx.syncStore.open()
    if (live.kind !== 'ok') throw new Error(live.kind)
    expect(await createParkedStore(live.records(PARKED_STORE_REGISTRATION.name)).list()).toEqual([])
    // no new intent was minted
    expect(
      readdirSync(intentDir)
        .filter((f) => f.endsWith('.rec'))
        .sort(),
    ).toEqual(recFiles)
  })

  it('23. d5-1: a switch whose park is refused (store full) still closes A, keeps no plaintext of A and counts the loss in one notice', async () => {
    const marker = 'MARKER-SWITCH-d5-1-71b3'
    const path = seedWorkingCopy({
      name: 'Deck.pptx',
      format: 'pptx',
      bytes: `${'x'.repeat(2048)} ${marker}`,
      baseBytes: 'v3 base deck',
      state: 'dirty',
    })
    // a newer slides autosave copy of the same deck, too big for the store as well
    const slidesRecoveryDir = join(dir, 'slides-autosave')
    mkdirSync(slidesRecoveryDir, { recursive: true })
    const slidesRecovery = join(
      slidesRecoveryDir,
      `${createHash('sha1').update(path).digest('hex').slice(0, 16)}.pptx`,
    )
    await new Promise((r) => setTimeout(r, 15))
    writeFileSync(slidesRecovery, `${'y'.repeat(2048)} autosave ${marker}`)
    // tiny budget: every park of A's N+1 is refused with store_full
    const ctx = setup({ openPaths: [path], budgetBytes: 256, closeNow: true })

    const noticeSwitchLoss = vi.fn()
    const boundary = new AccountBoundary({
      root: join(dir, 'uniwork-documents'),
      openPaths: () => [...ctx.openSet],
      // a close prompt the user cancels: only the lock's own close may remove the tab
      closeDocument: async () => false,
      confirmClose: async () => true,
      closeNow: (p) => ctx.openSet.delete(p),
      aiHistoryPaths: () => [],
      forgetAiHistory: () => undefined,
      forgetLocks: () => undefined,
      closeConflictPrompt: () => undefined,
      planSignOut: (owner) => ctx.service.signOutPlan(owner),
      noticeSwitchLoss,
      lockSession: async (owner, onWaiting, options) => {
        const res = await ctx.service.lockSession(owner, onWaiting, options)
        return { ok: res.ok, lost: res.lost?.length ?? 0 }
      },
    })
    await boundary.enforce(ownerA)
    ctx.setAccount('acc_2')
    ctx.service.noteSessionIdentity()
    await boundary.enforce({ deploymentId: 'default', accountId: 'acc_2' })

    // A's tab is closed and no plaintext of A is left: no folder, no autosave copy
    expect(ctx.openSet.has(path)).toBe(false)
    expect(existsSync(docDir())).toBe(false)
    expect(existsSync(slidesRecovery)).toBe(false)
    expect(filesContaining(dir, marker)).toEqual([])
    // the loss is told once, counting the deck whose N+1 could not be kept
    expect(noticeSwitchLoss).toHaveBeenCalledTimes(1)
    expect(noticeSwitchLoss).toHaveBeenCalledWith(ownerA, expect.objectContaining({ ramOnly: 1 }))
    // and nothing of A went into the store of B
    const live = await ctx.syncStore.open()
    if (live.kind !== 'ok') throw new Error(live.kind)
    expect(await createParkedStore(live.records(PARKED_STORE_REGISTRATION.name)).list()).toEqual([])
  })

  it('24. d5-1: an explicit sign-out with the same refused park still aborts: the tab stays, nothing is deleted', async () => {
    const path = seedWorkingCopy({ bytes: 'x'.repeat(2048), baseBytes: 'v3 base', state: 'dirty' })
    const ctx = setup({ openPaths: [path], budgetBytes: 256, closeNow: true })
    const boundary = new AccountBoundary({
      root: join(dir, 'uniwork-documents'),
      openPaths: () => [...ctx.openSet],
      closeDocument: async (p) => ctx.openSet.delete(p),
      confirmClose: async () => true,
      closeNow: (p) => ctx.openSet.delete(p),
      aiHistoryPaths: () => [],
      forgetAiHistory: () => undefined,
      forgetLocks: () => undefined,
      closeConflictPrompt: () => undefined,
      sessionOwner: () => ownerA,
      planSignOut: (owner) => ctx.service.signOutPlan(owner),
      lockSession: async (owner, onWaiting, options) => {
        const res = await ctx.service.lockSession(owner, onWaiting, options)
        return { ok: res.ok, lost: res.lost?.length ?? 0 }
      },
    })
    expect(await boundary.beforeSignOut({ confirmed: true })).toBe(false)
    expect(ctx.openSet.has(path)).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('x'.repeat(2048))
  })

  it('25. d6-1: B signs in and C signs in while an earlier lock runs: B, live in between with a dirty copy, is parked into its own store, its folder goes and its copies stay locked under C', async () => {
    const markerA = 'MARKER-A-d6-1-5c2e'
    const markerB = 'MARKER-B-d6-1-9f41'
    const DOC_B = '01J8X4DOCBBBBBBBBBBBBBBBBB'
    seedWorkingCopy({ bytes: `A unsaved ${markerA}`, baseBytes: 'v3 base', state: 'dirty' })
    const pathB = seedWorkingCopy({
      docId: DOC_B,
      accountId: 'acc_2',
      bytes: `B unsaved ${markerB}`,
      baseBytes: 'v3 base',
      state: 'dirty',
    })
    const ctx = setup({ account: 'acc_0', closeNow: true })
    const owner = (accountId: string) => ({ deploymentId: 'default', accountId })
    const lockedFor: string[] = []
    let releaseX: () => void = () => undefined
    const boundary = new AccountBoundary({
      root: join(dir, 'uniwork-documents'),
      openPaths: () => [...ctx.openSet],
      closeDocument: async (p) => ctx.openSet.delete(p),
      confirmClose: async () => true,
      closeNow: (p) => ctx.openSet.delete(p),
      aiHistoryPaths: () => [],
      forgetAiHistory: () => undefined,
      forgetLocks: () => undefined,
      closeConflictPrompt: () => undefined,
      planSignOut: (o) => ctx.service.signOutPlan(o),
      lockSession: async (o, onWaiting, options) => {
        lockedFor.push(o?.accountId ?? 'none')
        // the lock of the account before A is held while B and C sign in
        if (o?.accountId === 'acc_0') await new Promise<void>((r) => (releaseX = r))
        const res = await ctx.service.lockSession(o, onWaiting, options)
        return { ok: res.ok, lost: res.lost?.length ?? 0 }
      },
    })
    const signIn = (accountId: string): Promise<void> => {
      ctx.setAccount(accountId)
      ctx.service.noteSessionIdentity()
      return boundary.enforce(owner(accountId))
    }
    await signIn('acc_0')
    const toA = signIn('acc_1')
    await vi.waitFor(() => expect(lockedFor).toEqual(['acc_0']))
    const toB = signIn('acc_2')
    const toC = signIn('acc_3')
    releaseX()
    await Promise.all([toA, toB, toC])

    // every account that was live is locked, in order
    expect(lockedFor).toEqual(['acc_0', 'acc_1', 'acc_2'])
    // no plaintext of A or B is left
    expect(existsSync(docDir())).toBe(false)
    expect(existsSync(docDir(DOC_B, 'acc_2'))).toBe(false)
    expect(filesContaining(join(dir, 'uniwork-documents'), markerA)).toEqual([])
    expect(filesContaining(join(dir, 'uniwork-documents'), markerB)).toEqual([])
    // B's N+1 is parked into B's own store, A's into A's, nothing into C's
    const parkedOf = async (accountId: string) => {
      const opened = await ctx.layer.open(owner(accountId))
      if (opened.kind !== 'ok') throw new Error(opened.kind)
      return createParkedStore(opened.store.records(PARKED_STORE_REGISTRATION.name)).list()
    }
    expect(await parkedOf('acc_1')).toEqual([DOC])
    expect(await parkedOf('acc_2')).toEqual([DOC_B])
    expect(await parkedOf('acc_3')).toEqual([])
    // a copy of B that reappears is locked for C (B's scope is in the locked set)
    seedWorkingCopy({ docId: DOC_B, accountId: 'acc_2', bytes: 'stale', baseBytes: 'v3 base' })
    expect(ctx.service.isLocked(pathB)).toBe(true)
  })

  it("26. d6-2: a switch where A's own store cannot open still removes A's dirty copy and counts it in the one notice", async () => {
    const marker = 'MARKER-SWITCH-d6-2-0d7a'
    const path = seedWorkingCopy({ bytes: `A unsaved ${marker}`, baseBytes: 'v3 base' })
    const clean = seedWorkingCopy({ docId: '01J8X4DOCCLEANCLEANCLEANCL' })
    const ctx = setup({ closeNow: true })
    const noticeSwitchLoss = vi.fn()
    const boundary = new AccountBoundary({
      root: join(dir, 'uniwork-documents'),
      openPaths: () => [...ctx.openSet],
      closeDocument: async (p) => ctx.openSet.delete(p),
      confirmClose: async () => true,
      closeNow: (p) => ctx.openSet.delete(p),
      aiHistoryPaths: () => [],
      forgetAiHistory: () => undefined,
      forgetLocks: () => undefined,
      closeConflictPrompt: () => undefined,
      planSignOut: (owner) => ctx.service.signOutPlan(owner),
      noticeSwitchLoss,
      lockSession: async (owner, onWaiting, options) => {
        const res = await ctx.service.lockSession(owner, onWaiting, options)
        return { ok: res.ok, lost: res.lost?.length ?? 0 }
      },
    })
    await boundary.enforce(ownerA)
    ctx.setAccount('acc_2')
    ctx.service.noteSessionIdentity()
    // A's epoch moved meanwhile: its own store answers no_session
    vi.spyOn(ctx.syncStore as Required<typeof ctx.syncStore>, 'openScope').mockResolvedValue({
      kind: 'no_session',
    })
    await boundary.enforce({ deploymentId: 'default', accountId: 'acc_2' })

    // the folders still go (no plaintext of A is left) ...
    expect(existsSync(docDir())).toBe(false)
    expect(existsSync(clean)).toBe(false)
    expect(filesContaining(dir, marker)).toEqual([])
    expect(existsSync(path)).toBe(false)
    // ... and the dirty one is told as lost, the clean one is not counted
    expect(noticeSwitchLoss).toHaveBeenCalledTimes(1)
    expect(noticeSwitchLoss).toHaveBeenCalledWith(ownerA, expect.objectContaining({ ramOnly: 1 }))
  })

  it('27. d7-2: a document the plan counted as RAM-only is not counted again as lost in the one notice', async () => {
    const path = seedWorkingCopy({ bytes: 'A unsaved d7-2', baseBytes: 'v3 base' })
    const ctx = setup({ closeNow: true })
    const noticeSwitchLoss = vi.fn()
    const boundary = new AccountBoundary({
      root: join(dir, 'uniwork-documents'),
      openPaths: () => [...ctx.openSet],
      closeDocument: async (p) => ctx.openSet.delete(p),
      confirmClose: async () => true,
      closeNow: (p) => ctx.openSet.delete(p),
      aiHistoryPaths: () => [],
      forgetAiHistory: () => undefined,
      forgetLocks: () => undefined,
      closeConflictPrompt: () => undefined,
      planSignOut: (owner) => ctx.service.signOutPlan(owner),
      noticeSwitchLoss,
      lockSession: async (owner, onWaiting, options) => {
        const res = await ctx.service.lockSession(owner, onWaiting, options)
        return { ok: res.ok, lost: res.lost?.length ?? 0 }
      },
    })
    await boundary.enforce(ownerA)
    ctx.setAccount('acc_2')
    ctx.service.noteSessionIdentity()
    // the plan sees a locked keychain (RAM-only) while the lock's own check does not,
    // and A's own store cannot open: the same document is in both counts
    vi.spyOn(
      ctx.service as unknown as { intentAccess: () => Promise<unknown> },
      'intentAccess',
    ).mockResolvedValue({ kind: 'keystore_locked' })
    vi.spyOn(ctx.syncStore as Required<typeof ctx.syncStore>, 'openScope').mockResolvedValue({
      kind: 'no_session',
    })
    await boundary.enforce({ deploymentId: 'default', accountId: 'acc_2' })

    expect(existsSync(path)).toBe(false)
    expect(noticeSwitchLoss).toHaveBeenCalledTimes(1)
    expect(noticeSwitchLoss).toHaveBeenCalledWith(ownerA, expect.objectContaining({ ramOnly: 1 }))
  })

  it('28. d1-3: a plan of another scope does not clobber the RAM-only keys of the scope that locks next', async () => {
    const path = seedWorkingCopy({ bytes: 'A unsaved d1-3', baseBytes: 'v3 base' })
    const pathB = seedWorkingCopy({
      docId: '01J8X4DOCBBBBBBBBBBBBBBBBB',
      accountId: 'acc_2',
      bytes: 'B unsaved d1-3',
      baseBytes: 'v3 base',
    })
    const ctx = setup({ closeNow: true })
    const noticeSwitchLoss = vi.fn()
    const boundary = new AccountBoundary({
      root: join(dir, 'uniwork-documents'),
      openPaths: () => [...ctx.openSet],
      closeDocument: async (p) => ctx.openSet.delete(p),
      confirmClose: async () => true,
      closeNow: (p) => ctx.openSet.delete(p),
      aiHistoryPaths: () => [],
      forgetAiHistory: () => undefined,
      forgetLocks: () => undefined,
      closeConflictPrompt: () => undefined,
      planSignOut: async (target) => {
        const plan = await ctx.service.signOutPlan(target)
        // another account's plan lands after A's and before A locks
        if (target?.accountId === 'acc_1') {
          await ctx.service.signOutPlan({ deploymentId: 'default', accountId: 'acc_2' })
        }
        return plan
      },
      noticeSwitchLoss,
      lockSession: async (target, onWaiting, options) => {
        const res = await ctx.service.lockSession(target, onWaiting, options)
        return { ok: res.ok, lost: res.lost?.length ?? 0 }
      },
    })
    await boundary.enforce(ownerA)
    ctx.setAccount('acc_2')
    ctx.service.noteSessionIdentity()
    // the plan of each scope sees a locked keychain (RAM-only) while the lock's
    // own check does not, and A's own store cannot open: A's document is in both
    // counts unless the lock consumes the plan of its own scope
    vi.spyOn(
      ctx.service as unknown as { intentAccess: () => Promise<unknown> },
      'intentAccess',
    ).mockResolvedValue({ kind: 'keystore_locked' })
    vi.spyOn(ctx.syncStore as Required<typeof ctx.syncStore>, 'openScope').mockResolvedValue({
      kind: 'no_session',
    })
    await boundary.enforce({ deploymentId: 'default', accountId: 'acc_2' })

    // A's own copy goes and B's stays; each account's document is counted once
    expect(existsSync(path)).toBe(false)
    expect(existsSync(pathB)).toBe(true)
    expect(noticeSwitchLoss).toHaveBeenCalledTimes(1)
    expect(noticeSwitchLoss).toHaveBeenCalledWith(ownerA, expect.objectContaining({ ramOnly: 1 }))
  })

  it('21. d2-3: findNewestRecoveryBytes picks the newest candidate by mtime when the disk file is missing', async () => {
    const path = seedWorkingCopy({ bytes: 'v3 base', baseBytes: 'v3 base', state: 'saved' })
    // Working copy file is missing on disk while binding and recovery candidates exist
    rmSync(path, { force: true })

    const shortHash = createHash('sha1').update(path).digest('hex').slice(0, 16)
    const docsDir = join(dir, 'docs-autosave')
    const sheetsDir = join(dir, 'sheets-autosave')
    mkdirSync(docsDir, { recursive: true })
    mkdirSync(sheetsDir, { recursive: true })
    const docsCandidate = join(docsDir, `${shortHash}.docx`)
    const sheetsCandidate = join(sheetsDir, `${shortHash}.xlsx`)
    writeFileSync(docsCandidate, 'newest docx candidate')
    writeFileSync(sheetsCandidate, 'older sheets candidate')
    // Make the first iterated candidate (docs) newer than the second (sheets)
    utimesSync(docsCandidate, new Date(2_000_000_000_000), new Date(2_000_000_000_000))
    utimesSync(sheetsCandidate, new Date(1_500_000_000_000), new Date(1_500_000_000_000))

    const ctx = setup({
      openPaths: [path],
      requestModuleSave: vi.fn(() => true),
    })
    ctx.service.noteEditorDirty(path, true)

    const res = await ctx.service.lockSession(ownerA)
    expect(res).toEqual({ ok: true, captureFailed: [DOC] })

    const reopen = await ctx.layer.open(ownerA)
    if (reopen.kind !== 'ok') throw new Error(reopen.kind)
    const parked = createParkedStore(reopen.store.records(PARKED_STORE_REGISTRATION.name))
    const taken = await parked.take(DOC)
    expect(new TextDecoder().decode(taken?.bytes)).toBe('newest docx candidate')
  })

  it('29. A87 (UNI-1362): an interactive signOutPlan prunes cancelled plans of non-live scopes while preserving interleaved boundary plans', async () => {
    const pathA = seedWorkingCopy({ bytes: 'A unsaved a87', baseBytes: 'v3 base' })
    const pathB = seedWorkingCopy({
      docId: '01J8X4DOCBBBBBBBBBBBBBBBBB',
      accountId: 'acc_2',
      bytes: 'B unsaved a87',
      baseBytes: 'v3 base',
    })
    const ctx = setup({
      keystoreLocked: true,
      openPaths: [pathA, pathB],
    })
    // white-box read of private plannedRamOnly map to verify lifetime bound
    const internals: { plannedRamOnly: Map<string, Set<string>> } = ctx.service as never
    const planned = internals.plannedRamOnly

    // Account A runs an interactive signOutPlan() and cancels (never locks or restores)
    await ctx.service.signOutPlan()
    expect(planned.has('default/acc_1')).toBe(true)

    // Session moves to acc_2 and runs an interactive signOutPlan(): acc_1's stale
    // cancelled plan is pruned so never-locked scopes cannot accumulate
    ctx.setAccount('acc_2')
    ctx.service.noteSessionIdentity()
    await ctx.service.signOutPlan()
    expect(planned.has('default/acc_1')).toBe(false)
    expect(planned.has('default/acc_2')).toBe(true)
  })
})
