import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UNIWORK_DOC_CHANNELS } from '../src/shared/home-api'

/**
 * UNI-3045: a new search of "Từ workspace khác" ends the one still in flight; the home strip and
 * the pages of the list without words are never cut short.
 */

let dir: string

vi.mock('electron', () => ({
  app: { getPath: () => dir, configureHostResolver: () => undefined },
  BrowserWindow: { getFocusedWindow: () => null },
  dialog: {
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    showMessageBox: vi.fn(async () => ({ response: 1 })),
    showSaveDialog: vi.fn(async () => ({ canceled: true })),
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(`ENC1${text}`),
    decryptString: (buf: Buffer) => buf.toString().slice(4),
  },
  session: {
    defaultSession: {
      setSpellCheckerDictionaryDownloadURL: () => undefined,
      getSpellCheckerLanguages: () => ['en-US'],
      setSpellCheckerLanguages: () => undefined,
      isSpellCheckerEnabled: () => true,
      setSpellCheckerEnabled: () => undefined,
    },
  },
}))

vi.mock('../src/main/uniwork-auth', () => ({
  authorizedRequest: <T>(call: (token: string) => Promise<T>) => call('tok'),
  setUniworkSignOutHooks: vi.fn(),
  onUniworkAccountStatus: () => () => undefined,
  uniworkAccount: () => ({
    status: () => ({ state: 'signed-in', org: { id: 'org_a', slug: 'acme' } }),
  }),
  uniworkAppChannel: () => 'stable',
  uniworkDeploymentProfile: () => ({
    deploymentId: 'default',
    apiOrigin: 'https://uniwork.example',
    clientId: 'uniwork-office',
    channel: 'stable',
  }),
  uniworkSessionIdentity: () => identity,
}))

/** who is signed in when main looks */
let identity: { accountId: string; deviceSessionId: string; deploymentId: string } | null

beforeEach(() => {
  identity = { accountId: 'acc_1', deviceSessionId: 'dev_1', deploymentId: 'default' }
  dir = mkdtempSync(join(tmpdir(), 'uw-docs-doclist-ipc-'))
})
afterEach(() => {
  vi.unstubAllGlobals()
  rmSync(dir, { recursive: true, force: true })
})

async function setup() {
  // dynamic import after vi.mock('../src/main/uniwork-auth') so wiring binds the mocked auth module
  const { createUniworkDocs } = await import('../src/main/uniwork-docs/wiring')
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  createUniworkDocs(
    {
      handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) =>
        handlers.set(channel, fn),
    } as never,
    {
      shellWindow: () => null,
      shellContents: () =>
        ({
          isDestroyed: () => false,
          isLoadingMainFrame: () => false,
          send: () => undefined,
        }) as never,
      openPath: () => true,
      refuseLockedPath: () => false,
      isPathOpen: () => false,
      requestModuleSave: () => false,
      reloadPath: () => undefined,
      activePath: () => undefined,
      reveal: () => undefined,
      lang: () => 'en',
      defaultSaveDir: () => dir,
      openPaths: () => [],
      closePath: async () => true,
      confirmClosePath: async () => true,
      closePathNow: () => undefined,
      aiHistoryPaths: () => [],
      forgetAiHistory: () => undefined,
      notifyPathRenamed: vi.fn(),
    },
  )
  return async (channel: string | undefined, ...args: unknown[]): Promise<unknown> => {
    expect(channel, 'channel name').toBeTypeOf('string')
    const handler = handlers.get(channel!)
    expect(handler, `handler for ${channel}`).toBeTypeOf('function')
    return handler!(null, ...args)
  }
}

describe('the search of Từ workspace khác', () => {
  /** a server whose answers wait until the test lets them go; an aborted request fails */
  function slowServer() {
    const calls: { url: URL; signal: AbortSignal; answer: () => void }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (input: string, init: RequestInit) =>
          new Promise<Response>((resolve, reject) => {
            const url = new URL(String(input))
            const signal = init.signal!
            signal.addEventListener('abort', () => reject(new Error('aborted')))
            const answer = () =>
              resolve(
                new Response(JSON.stringify({ items: [], searchable: true }), {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                }),
              )
            if (url.pathname.endsWith('/from-other-workspaces')) {
              calls.push({ url, signal, answer })
            } else answer()
          }),
      ),
    )
    return calls
  }

  it('a new word ends the request of the old one, and nothing else', async () => {
    const calls = slowServer()
    const invoke = await setup()
    const ask = (query: Record<string, unknown>) =>
      invoke(UNIWORK_DOC_CHANNELS.listOtherWorkspaces, { workspaceId: 'ws_1', ...query })

    const strip = ask({ limit: 4 })
    const first = ask({ q: 'một' })
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    const second = ask({ q: 'hai' })
    await vi.waitFor(() => expect(calls).toHaveLength(3))

    expect(calls.map((call) => call.signal.aborted)).toEqual([false, true, false])
    expect(await first).toMatchObject({ ok: false })
    calls[0]!.answer()
    calls[2]!.answer()
    expect(await strip).toMatchObject({ ok: true })
    expect(await second).toMatchObject({ ok: true })
  })

  it('emptied words end the search in flight; a read of the strip does not', async () => {
    const calls = slowServer()
    const invoke = await setup()
    const ask = (query: Record<string, unknown>) =>
      invoke(UNIWORK_DOC_CHANNELS.listOtherWorkspaces, { workspaceId: 'ws_1', ...query })

    const searched = ask({ q: 'một' })
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    const strip = ask({ limit: 4 })
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[0]!.signal.aborted).toBe(false)
    const emptied = ask({})
    await vi.waitFor(() => expect(calls).toHaveLength(3))

    expect(calls.map((call) => call.signal.aborted)).toEqual([true, false, false])
    expect(await searched).toMatchObject({ ok: false })
    calls[1]!.answer()
    calls[2]!.answer()
    expect(await strip).toMatchObject({ ok: true })
    expect(await emptied).toMatchObject({ ok: true })
  })

  it.each([
    ['signed out', null],
    ['another account', { accountId: 'acc_2', deviceSessionId: 'dev_2', deploymentId: 'default' }],
  ])('an answer that arrives after %s is not handed on', async (_name, next) => {
    const calls = slowServer()
    const invoke = await setup()
    const asked = invoke(UNIWORK_DOC_CHANNELS.listOtherWorkspaces, { workspaceId: 'ws_1' })
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    identity = next
    calls[0]!.answer()
    expect(await asked).toEqual({ ok: false, error: 'not_signed_in' })
  })
})
