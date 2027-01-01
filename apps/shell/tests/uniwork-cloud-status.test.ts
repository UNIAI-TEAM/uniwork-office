// Main-side UniWork cloud status IPC + shell wiring tests (G6-05u S7/S8, RB1-1/4/7/8/9):
// verifies registerUniworkCloudStatusIpc, broadcastUniworkCloudStatus, senderFrame validation,
// null-before-first-read, switch-to-Home hook order on "Chi tiết" / unconfigured sign-in,
// email/planName omission on the broadcast snapshot, and console.warn on broadcast failure.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  UNIWORK_CLOUD_STATUS_CHANGED,
  UNIWORK_CLOUD_STATUS_GET,
  UNIWORK_CLOUD_STATUS_OPEN_ACCOUNT,
  UNIWORK_CLOUD_STATUS_SIGN_IN,
  type UniworkCloudStatusSnapshot,
} from '@genoffice/electron-utils/uniwork-cloud-status'
import { HOME_CHANNELS } from '../src/shared/home-api'

const electron = vi.hoisted(() => ({
  app: {
    isPackaged: false,
    getVersion: () => '0.0.0',
    getAppPath: () => '/app',
    getPath: () => '/tmp/uniwork-cloud-status-test',
    setAsDefaultProtocolClient: vi.fn(),
  },
  BrowserWindow: {
    fromWebContents: vi.fn(() => null),
  },
  net: {
    isOnline: () => true,
  },
  shell: {
    openExternal: vi.fn(async () => undefined),
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text),
    decryptString: (buf: Buffer) => buf.toString(),
  },
  webContents: {
    getAllWebContents: vi.fn((): unknown[] => []),
  },
}))
vi.mock('electron', () => electron)

import {
  broadcastUniworkCloudStatus,
  registerUniworkCloudStatusIpc,
} from '../src/main/uniwork-cloud-status'
import {
  configureUniworkAccount,
  currentUniworkCloudStatusSnapshot,
  registerAccountIpc,
  stopUniworkAccount,
  uniworkAccount,
  uniworkCloud,
} from '../src/main/uniwork-auth'
import { UNIWORK_CLOUD_SIGNED_OUT } from '@genoffice/ai-provider'
import { resolveUniworkAiScope } from '../src/main/uniwork-auth/ai-chat'
import { serializeUniworkAckKey } from '../../../packages/ui/src/ai-uniwork-composer/ack-store'
import { uniworkNotice } from '../../../packages/ui/src/ai-uniwork-composer/notice'

function mainFrameEvent(frame: object = {}) {
  return {
    sender: {
      isDestroyed: () => false,
      mainFrame: frame,
      once: vi.fn(),
    },
    senderFrame: frame,
  }
}

function forgedSubframeEvent() {
  return {
    sender: {
      isDestroyed: () => false,
      mainFrame: { id: 'main' },
      once: vi.fn(),
    },
    senderFrame: { id: 'subframe' },
  }
}

describe('uniwork-cloud-status main IPC (RB1-7, RB1-8)', () => {
  it('answers get, openAccountSettings, and signIn for main-frame callers and rejects forged subframes (RB1-7)', async () => {
    const handlers = new Map<string, (event: unknown) => unknown>()
    let snapshot: UniworkCloudStatusSnapshot | null = null
    const openAccountSettings = vi.fn()
    const signIn = vi.fn()

    registerUniworkCloudStatusIpc(
      {
        handle: (channel, listener) => {
          handlers.set(channel, listener as (event: unknown) => unknown)
        },
      },
      {
        get: () => snapshot,
        openAccountSettings,
        signIn,
      },
    )

    // Null before first read
    expect(await handlers.get(UNIWORK_CLOUD_STATUS_GET)!(mainFrameEvent())).toBeNull()

    snapshot = {
      state: 'not-entitled',
      signedIn: true,
      enabled: false,
      credits: null,
      reason: null,
      cloudUnavailable: false,
      accountId: 'acc_1',
      orgId: 'org_1',
      orgName: 'Org One',
    }
    expect(await handlers.get(UNIWORK_CLOUD_STATUS_GET)!(mainFrameEvent())).toEqual(snapshot)

    // Forged senderFrame is rejected across all three channels (RB1-7)
    expect(await handlers.get(UNIWORK_CLOUD_STATUS_GET)!(forgedSubframeEvent())).toBeNull()
    await handlers.get(UNIWORK_CLOUD_STATUS_OPEN_ACCOUNT)!(forgedSubframeEvent())
    await handlers.get(UNIWORK_CLOUD_STATUS_SIGN_IN)!(forgedSubframeEvent())
    expect(openAccountSettings).not.toHaveBeenCalled()
    expect(signIn).not.toHaveBeenCalled()

    // Main-frame caller succeeds
    await handlers.get(UNIWORK_CLOUD_STATUS_OPEN_ACCOUNT)!(mainFrameEvent())
    await handlers.get(UNIWORK_CLOUD_STATUS_SIGN_IN)!(mainFrameEvent())
    expect(openAccountSettings).toHaveBeenCalledTimes(1)
    expect(signIn).toHaveBeenCalledTimes(1)
  })

  it('broadcast skips destroyed webContents and sends to live ones (RB1-8)', () => {
    const sent: unknown[] = []
    const snap: UniworkCloudStatusSnapshot = {
      state: 'ready',
      signedIn: true,
      enabled: true,
      credits: { unit: 'ai.tokens', used: 10, limit: 100, remaining: 90, periodEnd: null },
    }
    broadcastUniworkCloudStatus(snap, [
      { isDestroyed: () => true, send: () => sent.push('destroyed') },
      { isDestroyed: () => false, send: (c: string, p: unknown) => sent.push([c, p]) },
    ] as never)
    expect(sent).toEqual([[UNIWORK_CLOUD_STATUS_CHANGED, snap]])
  })
})

describe('shell account + cloud status integration (RB1-1, RB1-4, RB1-8, RB1-9)', () => {
  let dir: string
  let settingsFile: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'uw-cloud-ipc-'))
    settingsFile = join(dir, 'app-settings.json')
    writeFileSync(settingsFile, JSON.stringify({}))
    electron.app.getPath = () => dir
    electron.webContents.getAllWebContents.mockReset()
    electron.webContents.getAllWebContents.mockReturnValue([])
    configureUniworkAccount({ settingsPath: () => settingsFile })
  })

  afterEach(() => {
    stopUniworkAccount()
    rmSync(dir, { recursive: true, force: true })
  })

  it('returns null before the first cloud read and a PII-free snapshot after refresh (RB1-4, RB1-8)', async () => {
    const cloud = uniworkCloud()
    expect(cloud.hasCompletedRead()).toBe(false)
    expect(currentUniworkCloudStatusSnapshot()).toBeNull()

    await cloud.refresh()
    expect(cloud.hasCompletedRead()).toBe(true)
    const snap = currentUniworkCloudStatusSnapshot()
    expect(snap).not.toBeNull()
    expect(snap?.state).toBe('signed-out')
    expect(snap?.signedIn).toBe(false)
    expect(snap).not.toHaveProperty('email')
    expect(snap).not.toHaveProperty('planName')
  })

  // every change of the account is pushed to the editors, before the cloud has been read again
  it('an organization lost while a document is open: signed out at once', () => {
    const cloud = uniworkCloud()
    vi.spyOn(cloud, 'hasCompletedRead').mockReturnValue(true)
    vi.spyOn(cloud, 'status').mockReturnValue({
      ...UNIWORK_CLOUD_SIGNED_OUT,
      state: 'ready',
      enabled: true,
    })
    const refresh = vi.spyOn(cloud, 'refresh')
    const within = {
      loggedIn: true,
      state: 'signed-in',
      needsOrgChoice: false,
      profile: { accountId: 'acct-1', email: 'a@example.com', displayName: 'A' },
      org: { id: 'org-1', name: 'Org One' },
    }
    const status = vi.spyOn(uniworkAccount(), 'status').mockReturnValue(within as never)
    expect(currentUniworkCloudStatusSnapshot()).toMatchObject({
      state: 'ready',
      accountId: 'acct-1',
      orgId: 'org-1',
    })

    status.mockReturnValue({ ...within, org: undefined, needsOrgChoice: true } as never)
    const snapshot = currentUniworkCloudStatusSnapshot()!
    expect(snapshot).toMatchObject({
      state: 'signed-out',
      signedIn: false,
      enabled: false,
      accountId: null,
      orgId: null,
    })
    const { ackKey } = uniworkNotice({
      status: snapshot,
      bound: true,
      documentOrg: { id: 'org-1', name: 'Org One' },
      waitedTooLong: false,
    })
    expect(serializeUniworkAckKey(ackKey)).toBeNull()
    expect(refresh).not.toHaveBeenCalled()
  })

  // nothing can be asked without an organization, and the notice treats it as signed out
  it.each([
    ['belongs to no organization', {}, undefined],
    ['could not read the list', { needsOrgChoice: true, orgsError: 'offline' }, true],
    ['has yet to choose', { needsOrgChoice: true }, true],
  ])('an account that %s: nothing is sent and nothing stored', async (_case, over, unsettled) => {
    vi.spyOn(uniworkAccount(), 'status').mockReturnValue({
      loggedIn: true,
      state: 'signed-in',
      needsOrgChoice: false,
      profile: { accountId: 'acct-1', email: 'a@example.com', displayName: 'A' },
      ...over,
    } as never)
    await uniworkCloud().refresh()
    const snapshot = currentUniworkCloudStatusSnapshot()!
    expect(snapshot).toMatchObject({ signedIn: false, accountId: null, orgId: null })
    // the editors keep what waits for the organization, unless there is none to come
    expect(snapshot.unsettled).toBe(unsettled)
    const asked = resolveUniworkAiScope(1, {
      describe: () => ({ kind: 'docs' }),
      binding: () => null,
      orgId: () => uniworkAccount().status().org?.id ?? null,
    })
    expect(asked).toEqual({ ok: false, code: 'session_expired' })
    const { ackKey } = uniworkNotice({ status: snapshot, bound: false, waitedTooLong: false })
    expect(serializeUniworkAckKey(ackKey)).toBeNull()
  })

  it('calls the injected openHomeTab hook BEFORE sending openSettings on "Chi tiết" and unconfigured "Đăng nhập" (RB1-1)', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const callOrder: string[] = []
    const shellWc = {
      isDestroyed: () => false,
      send: (channel: string, payload: unknown) => {
        callOrder.push(`${channel}:${JSON.stringify(payload)}`)
      },
    }

    registerAccountIpc(
      {
        handle: (channel, listener) => {
          handlers.set(channel, listener as (event: unknown, ...args: unknown[]) => unknown)
        },
      } as never,
      () => shellWc as never,
      () => {
        callOrder.push('openHomeTab')
      },
    )

    // 1. "Chi tiết" (UNIWORK_CLOUD_STATUS_OPEN_ACCOUNT) switches to Home before sending settings events
    await handlers.get(UNIWORK_CLOUD_STATUS_OPEN_ACCOUNT)!(mainFrameEvent())
    expect(callOrder).toEqual([
      'openHomeTab',
      `${HOME_CHANNELS.openSettings}:${JSON.stringify({ section: 'account' })}`,
      `${HOME_CHANNELS.openSettingsEvent}:${JSON.stringify('account')}`,
    ])

    // 2. "Đăng nhập" (UNIWORK_CLOUD_STATUS_SIGN_IN) when account state is not-configured also switches to Home first
    await uniworkAccount().restore()
    callOrder.length = 0
    expect(uniworkAccount().status().state).toBe('not-configured')
    await handlers.get(UNIWORK_CLOUD_STATUS_SIGN_IN)!(mainFrameEvent())
    expect(callOrder).toEqual([
      'openHomeTab',
      `${HOME_CHANNELS.openSettings}:${JSON.stringify({ section: 'account' })}`,
      `${HOME_CHANNELS.openSettingsEvent}:${JSON.stringify('account')}`,
    ])
  })

  it('"Đăng nhập" of an account without an organization opens the account settings', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const sent: unknown[] = []
    registerAccountIpc(
      {
        handle: (channel, listener) => {
          handlers.set(channel, listener as (event: unknown, ...args: unknown[]) => unknown)
        },
      } as never,
      () =>
        ({
          isDestroyed: () => false,
          send: (channel: string, payload: unknown) => sent.push([channel, payload]),
        }) as never,
    )
    const account = uniworkAccount()
    vi.spyOn(account, 'deploymentProfile').mockReturnValue({} as never)
    const login = vi.spyOn(account, 'login').mockResolvedValue(true)
    const status = vi
      .spyOn(account, 'status')
      .mockReturnValue({ loggedIn: true, state: 'signed-in', needsOrgChoice: true } as never)
    await handlers.get(UNIWORK_CLOUD_STATUS_SIGN_IN)!(mainFrameEvent())
    expect(sent).toContainEqual([HOME_CHANNELS.openSettings, { section: 'account' }])
    expect(login).not.toHaveBeenCalled()

    sent.length = 0
    status.mockReturnValue({ loggedIn: false, state: 'signed-out' } as never)
    await handlers.get(UNIWORK_CLOUD_STATUS_SIGN_IN)!(mainFrameEvent())
    expect(sent).toEqual([])
    expect(login).toHaveBeenCalledTimes(1)
  })

  it('the replace-locked-sign-in channel answers only the shell page and the manager refuses outside keystore-locked', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const frame = {}
    const shellEvent = mainFrameEvent(frame)
    const shellWc = { ...shellEvent.sender, send: vi.fn() }
    shellEvent.sender = shellWc
    registerAccountIpc(
      {
        handle: (channel, listener) => {
          handlers.set(channel, listener as (event: unknown, ...args: unknown[]) => unknown)
        },
      } as never,
      () => shellWc as never,
    )
    const replace = handlers.get(HOME_CHANNELS.accountReplaceLockedSignIn)!
    const spy = vi.spyOn(uniworkAccount(), 'replaceLockedSignIn')
    // senders that call an account channel get status pushes, so they can receive
    const withSend = <T extends { sender: object }>(event: T) => {
      const send = vi.fn()
      return { event: { ...event, sender: { ...event.sender, send } }, send }
    }
    // another page or a frame inside the shell never reaches the manager
    const foreign = withSend(mainFrameEvent())
    expect(await replace(foreign.event)).toBe(false)
    const forged = withSend(forgedSubframeEvent())
    expect(await replace(forged.event)).toBe(false)
    expect(spy).not.toHaveBeenCalled()
    // the shell page does, and main refuses: not keystore-locked after a failed Retry
    await uniworkAccount().restore()
    expect(await replace(shellEvent)).toBe(false)
    expect(spy).toHaveBeenCalledTimes(1)
    // A84: a refused sender was never registered, so an account-status push
    // reaches the shell page but neither refused sender
    await uniworkAccount().retry()
    expect(shellWc.send).toHaveBeenCalled()
    expect(foreign.send).not.toHaveBeenCalled()
    expect(forged.send).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('logs console.warn when webContents broadcast throws during status notification (RB1-9)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    electron.webContents.getAllWebContents.mockReturnValue([
      {
        isDestroyed: () => false,
        send: () => {
          throw new Error('webContents send failed')
        },
      },
    ])

    const account = uniworkAccount()
    await account.logout()
    expect(warnSpy).toHaveBeenCalled()
    warnSpy.mockRestore()
  })
})
