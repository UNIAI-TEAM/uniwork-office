import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateUiState } from '../src/shared/update-api'

/**
 * Main-process auto-updater flow (src/main/updater.ts): manual-download policy
 * driven by the strong-guidance update window — the renderer's Download /
 * Install / Later actions come back through update-window.ts callbacks.
 */

const appState = { isPackaged: true, version: '0.1.0' }

const openExternal = vi.hoisted(() => vi.fn())
const showMessageBox = vi.hoisted(() =>
  vi.fn<(opts: unknown) => Promise<{ response: number }>>(() => Promise.resolve({ response: 0 })),
)
const readFileSyncMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => string>())
const existsSyncMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => boolean>())
const netFetch = vi.hoisted(() => vi.fn<(url: string, init?: unknown) => Promise<unknown>>())

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return appState.isPackaged
    },
    getVersion: () => appState.version,
    getAppPath: () => '/app',
  },
  net: {
    fetch: (url: string, init?: unknown) => netFetch(url, init),
  },
  shell: {
    openExternal: (url: string) => openExternal(url),
  },
  dialog: {
    showMessageBox: (opts: unknown) => showMessageBox(opts),
  },
}))

vi.mock('node:fs', () => ({
  readFileSync: (...args: unknown[]) => readFileSyncMock(...args),
  existsSync: (...args: unknown[]) => existsSyncMock(...args),
}))

type Listener = (...args: unknown[]) => unknown

const updaterState = {
  listeners: new Map<string, Listener>(),
  autoDownload: true,
  autoInstallOnAppQuit: false,
  disableDifferentialDownload: false,
  channel: null as string | null,
  allowDowngrade: false,
  allowPrerelease: false,
}
const checkForUpdates = vi.fn(() => Promise.resolve(null))
const downloadUpdate = vi.fn<(token?: FakeCancellationToken) => Promise<unknown>>(() =>
  Promise.resolve([]),
)
class FakeCancellationToken {
  cancelled = false
  cancel(): void {
    this.cancelled = true
  }
}
const quitAndInstall = vi.fn()

vi.mock('electron-updater', () => ({
  CancellationToken: FakeCancellationToken,
  autoUpdater: {
    on: (event: string, listener: Listener) => {
      updaterState.listeners.set(event, listener)
    },
    checkForUpdates: () => checkForUpdates(),
    downloadUpdate: (token?: FakeCancellationToken) => downloadUpdate(token),
    quitAndInstall: (...args: unknown[]) => quitAndInstall(...(args as [boolean, boolean])),
    set autoDownload(v: boolean) {
      updaterState.autoDownload = v
    },
    set autoInstallOnAppQuit(v: boolean) {
      updaterState.autoInstallOnAppQuit = v
    },
    set disableDifferentialDownload(v: boolean) {
      updaterState.disableDifferentialDownload = v
    },
    set channel(v: string | null) {
      updaterState.channel = v
      // mirrors electron-updater's real setter side effect: assigning
      // `channel` unconditionally flips allowDowngrade to true
      updaterState.allowDowngrade = true
    },
    get channel() {
      return updaterState.channel
    },
    set allowDowngrade(v: boolean) {
      updaterState.allowDowngrade = v
    },
    get allowDowngrade() {
      return updaterState.allowDowngrade
    },
    set allowPrerelease(v: boolean) {
      updaterState.allowPrerelease = v
    },
  },
}))

interface UpdateActions {
  onDownload: () => void
  onInstall: () => void
  onLater: () => void
  onOpenDownload: () => void
}

const showUpdateWindow =
  vi.fn<(parent: unknown, state: UpdateUiState, actions: UpdateActions) => void>()
const pushUpdateState = vi.fn<(patch: Partial<UpdateUiState>) => void>()
const closeUpdateWindow = vi.fn()

vi.mock('../src/main/update-window', () => ({
  showUpdateWindow: (...args: [unknown, UpdateUiState, UpdateActions]) => showUpdateWindow(...args),
  pushUpdateState: (patch: Partial<UpdateUiState>) => pushUpdateState(patch),
  closeUpdateWindow: () => closeUpdateWindow(),
  isUpdateWindowOpen: () => false,
  setUpdateParentWindow: () => {},
  clearUpdateState: () => closeUpdateWindow(),
}))

const FIRST_CHECK_DELAY_MS = 15_000
const RECHECK_INTERVAL_MS = 4 * 60 * 60 * 1000

let platformSpy: { restore: () => void } | null = null

function setPlatform(platform: string): void {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!
  Object.defineProperty(process, 'platform', { value: platform })
  platformSpy = {
    restore: () => Object.defineProperty(process, 'platform', original),
  }
}

async function loadUpdater() {
  return import('../src/main/updater')
}

async function flushAsync(): Promise<void> {
  // drain promise chains queued by download callbacks
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

function lastShownState(): UpdateUiState {
  return showUpdateWindow.mock.calls.at(-1)![1]
}

function lastShownActions(): UpdateActions {
  return showUpdateWindow.mock.calls.at(-1)![2]
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  appState.isPackaged = true
  appState.version = '0.1.0'
  delete process.env.GENOFFICE_FAKE_UPDATE
  updaterState.listeners.clear()
  updaterState.autoDownload = true
  updaterState.autoInstallOnAppQuit = false
  updaterState.disableDifferentialDownload = false
  updaterState.channel = null
  updaterState.allowDowngrade = false
  updaterState.allowPrerelease = false
  checkForUpdates.mockClear()
  downloadUpdate.mockReset()
  downloadUpdate.mockImplementation(() => Promise.resolve([]))
  quitAndInstall.mockClear()
  showUpdateWindow.mockClear()
  pushUpdateState.mockClear()
  closeUpdateWindow.mockClear()
  openExternal.mockClear()
  showMessageBox.mockReset()
  showMessageBox.mockImplementation(() => Promise.resolve({ response: 0 }))
  Object.defineProperty(process, 'resourcesPath', { value: '/res', configurable: true })
  existsSyncMock.mockReset()
  existsSyncMock.mockReturnValue(true)
  readFileSyncMock.mockReset()
  readFileSyncMock.mockImplementation(() => {
    throw new Error('no app-update.yml')
  })
  setPlatform('darwin')
})

afterEach(() => {
  vi.useRealTimers()
  platformSpy?.restore()
  platformSpy = null
  delete process.env.GENOFFICE_FAKE_UPDATE
})

describe('initAutoUpdater', () => {
  it('does nothing in unpacked (dev) runs without the fake-update env', async () => {
    appState.isPackaged = false
    const { initAutoUpdater, backgroundCheckSupported } = await loadUpdater()
    initAutoUpdater(() => null)
    expect(backgroundCheckSupported()).toBe(false)
    vi.advanceTimersByTime(FIRST_CHECK_DELAY_MS)
    expect(updaterState.listeners.size).toBe(0)
    expect(checkForUpdates).not.toHaveBeenCalled()
    expect(showUpdateWindow).not.toHaveBeenCalled()
  })

  it('does nothing on unsupported platforms', async () => {
    platformSpy?.restore()
    setPlatform('linux')
    const { initAutoUpdater, backgroundCheckSupported } = await loadUpdater()
    initAutoUpdater(() => null)
    expect(backgroundCheckSupported()).toBe(false)
    vi.advanceTimersByTime(FIRST_CHECK_DELAY_MS)
    expect(updaterState.listeners.size).toBe(0)
    expect(checkForUpdates).not.toHaveBeenCalled()
  })

  it('stays inactive in a packaged build without app-update.yml', async () => {
    existsSyncMock.mockReturnValue(false)
    const { initAutoUpdater, applyUpdateChannel, backgroundCheckSupported } = await loadUpdater()
    initAutoUpdater(() => null, 'beta')
    expect(backgroundCheckSupported()).toBe(false)
    vi.advanceTimersByTime(FIRST_CHECK_DELAY_MS)
    expect(existsSyncMock).toHaveBeenCalledWith(path.join('/res', 'app-update.yml'))
    expect(updaterState.listeners.size).toBe(0)
    expect(updaterState.channel).toBeNull()
    expect(updaterState.autoDownload).toBe(true)
    expect(checkForUpdates).not.toHaveBeenCalled()
    // the About channel switch stays inert (it only persists the choice)
    applyUpdateChannel('stable')
    expect(updaterState.channel).toBeNull()
    expect(checkForUpdates).not.toHaveBeenCalled()
  })

  it('pins a dev build with a GitHub feed to its own channel and accepts pre-releases', async () => {
    platformSpy?.restore()
    setPlatform('win32')
    appState.version = '0.11.0-dev.12'
    readFileSyncMock.mockReturnValue(
      'owner: UNIAI-TEAM\nrepo: uniwork-office\nprovider: github\nchannel: dev\n',
    )
    const { initAutoUpdater, applyUpdateChannel, getPinnedUpdateChannel } = await loadUpdater()
    expect(getPinnedUpdateChannel()).toBeNull()
    initAutoUpdater(() => null, 'beta')
    expect(getPinnedUpdateChannel()).toBe('dev')
    expect(updaterState.channel).toBe('dev')
    expect(updaterState.allowPrerelease).toBe(true)
    expect(updaterState.allowDowngrade).toBe(false)
    vi.advanceTimersByTime(FIRST_CHECK_DELAY_MS)
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
    // the Settings stable / beta switch does not move a pinned build
    applyUpdateChannel('stable')
    expect(updaterState.channel).toBe('dev')
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('pins a beta build with a GitHub feed to beta', async () => {
    appState.version = '0.11.0-beta.3'
    readFileSyncMock.mockReturnValue('provider: github\nowner: UNIAI-TEAM\nrepo: uniwork-office\n')
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    expect(updaterState.channel).toBe('beta')
    expect(updaterState.allowPrerelease).toBe(true)
  })

  it.each([
    ['1.0.0-beta.15', 'beta', 'beta'],
    ['1.0.0-dev.2', 'dev', 'dev'],
    // a build never follows the directory of another channel
    ['1.0.0-beta.15', 'dev', null],
    ['1.0.0', 'stable', null],
  ])('on the download server, %s in update/%s is pinned to %s', async (version, dir, pinned) => {
    appState.version = version
    readFileSyncMock.mockReturnValue(
      `provider: generic\nurl: https://uniworkos.com/downloads/office/update/${dir}\nchannel: ${dir}\n`,
    )
    const { initAutoUpdater, getPinnedUpdateChannel, applyUpdateChannel } = await loadUpdater()
    initAutoUpdater(() => null, 'stable')
    expect(getPinnedUpdateChannel()).toBe(pinned)
    expect(updaterState.channel).toBe(pinned ?? 'latest')
    applyUpdateChannel('beta')
    expect(updaterState.channel).toBe(pinned ?? 'beta')
    expect(updaterState.allowDowngrade).toBe(false)
  })

  it('keeps the Settings channel for a generic feed even on a pre-release version', async () => {
    appState.version = '0.11.0-dev.12'
    readFileSyncMock.mockReturnValue('provider: generic\nurl: https://cdn.example.com/office\n')
    const { initAutoUpdater, getPinnedUpdateChannel } = await loadUpdater()
    initAutoUpdater(() => null, 'beta')
    expect(updaterState.channel).toBe('beta')
    expect(updaterState.allowPrerelease).toBe(false)
    expect(getPinnedUpdateChannel()).toBeNull()
  })

  it('configures manual full-package download and checks after the initial delay', async () => {
    const { initAutoUpdater, backgroundCheckSupported } = await loadUpdater()
    initAutoUpdater(() => null)
    expect(backgroundCheckSupported()).toBe(true)
    expect(updaterState.autoDownload).toBe(false)
    expect(updaterState.autoInstallOnAppQuit).toBe(true)
    expect(updaterState.disableDifferentialDownload).toBe(true)
    expect(checkForUpdates).not.toHaveBeenCalled()
    vi.advanceTimersByTime(FIRST_CHECK_DELAY_MS)
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('re-checks on the periodic interval', async () => {
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    vi.advanceTimersByTime(FIRST_CHECK_DELAY_MS)
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(RECHECK_INTERVAL_MS)
    expect(checkForUpdates).toHaveBeenCalledTimes(2)
  })

  it('skips background checks while automatic checking is off, and resumes when it is back on', async () => {
    let auto = false
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(
      () => null,
      'stable',
      () => auto,
    )
    vi.advanceTimersByTime(FIRST_CHECK_DELAY_MS + RECHECK_INTERVAL_MS)
    expect(checkForUpdates).not.toHaveBeenCalled()
    // an explicit Help › Check for Updates… still asks the feed
    void checkForUpdatesNow()
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
    auto = true
    vi.advanceTimersByTime(RECHECK_INTERVAL_MS)
    expect(checkForUpdates).toHaveBeenCalledTimes(2)
  })

  it('is idempotent across repeated init calls', async () => {
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    initAutoUpdater(() => null)
    vi.advanceTimersByTime(FIRST_CHECK_DELAY_MS)
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('opens the update window with the available state when an update is found', async () => {
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    updaterState.listeners.get('update-available')!({ version: '0.2.0' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
    const state = lastShownState()
    expect(state.phase).toBe('available')
    expect(state.version).toBe('0.2.0')
    expect(state.currentVersion).toBe('0.1.0')
    expect(state.percent).toBe(0)
    // strings are localized main-side and pushed into the window state
    expect(state.strings.title.length).toBeGreaterThan(0)
    expect(state.strings.install.length).toBeGreaterThan(0)
  })

  it('starts the download and pushes progress when the user clicks download', async () => {
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    updaterState.listeners.get('update-available')!({ version: '0.2.0' })
    lastShownActions().onDownload()
    expect(pushUpdateState).toHaveBeenCalledWith({ phase: 'downloading', percent: 0 })
    expect(downloadUpdate).toHaveBeenCalledTimes(1)

    updaterState.listeners.get('download-progress')!({ percent: 42 })
    expect(pushUpdateState).toHaveBeenCalledWith({ phase: 'downloading', percent: 42 })

    updaterState.listeners.get('update-downloaded')!({ version: '0.2.0' })
    expect(pushUpdateState).toHaveBeenCalledWith({ phase: 'downloaded', percent: 100 })
  })

  it('surfaces a failed download as the error phase', async () => {
    downloadUpdate.mockImplementation(() => Promise.reject(new Error('offline')))
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    updaterState.listeners.get('update-available')!({ version: '0.2.0' })
    lastShownActions().onDownload()
    await flushAsync()
    expect(pushUpdateState).toHaveBeenCalledWith({ phase: 'error' })
  })

  it('closes the window and installs on restart when the user confirms', async () => {
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    updaterState.listeners.get('update-available')!({ version: '0.2.0' })
    lastShownActions().onInstall()
    expect(closeUpdateWindow).toHaveBeenCalledTimes(1)
    // quitAndInstall is deferred so the window can finish closing first
    expect(quitAndInstall).not.toHaveBeenCalled()
    vi.advanceTimersByTime(0)
    expect(quitAndInstall).toHaveBeenCalledWith(true, true)
  })

  it('leaves the installer to whoever asks about unsaved work first', async () => {
    const { initAutoUpdater } = await loadUpdater()
    let install: (() => void) | undefined
    initAutoUpdater(
      () => null,
      'stable',
      () => true,
      (next) => (install = next),
    )
    updaterState.listeners.get('update-available')!({ version: '0.2.0' })
    lastShownActions().onInstall()
    vi.advanceTimersByTime(0)
    expect(install).toBeDefined()
    expect(quitAndInstall).not.toHaveBeenCalled()
    install!()
    expect(quitAndInstall).toHaveBeenCalledWith(true, true)
  })

  it('does not re-prompt for a version the user dismissed this session', async () => {
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    const available = updaterState.listeners.get('update-available')!
    available({ version: '0.2.0' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
    lastShownActions().onLater()
    expect(closeUpdateWindow).toHaveBeenCalledTimes(1)

    available({ version: '0.2.0' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)

    // a newer version prompts again
    available({ version: '0.3.0' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(2)
  })

  it('swallows background check failures', async () => {
    checkForUpdates.mockImplementation(() => Promise.reject(new Error('offline')))
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    vi.advanceTimersByTime(FIRST_CHECK_DELAY_MS)
    await flushAsync()
    expect(showUpdateWindow).not.toHaveBeenCalled()
  })

  it('defaults to the stable (latest) feed channel', async () => {
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    expect(updaterState.channel).toBe('latest')
    // must never allow a downgrade, despite electron-updater's channel setter
    // side effect
    expect(updaterState.allowDowngrade).toBe(false)
  })

  it('starts on the beta feed when the beta channel is passed in', async () => {
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null, 'beta')
    expect(updaterState.channel).toBe('beta')
    // must never allow a downgrade, despite electron-updater's channel setter
    // side effect
    expect(updaterState.allowDowngrade).toBe(false)
  })

  it('applyUpdateChannel switches the feed and re-checks immediately', async () => {
    const { initAutoUpdater, applyUpdateChannel } = await loadUpdater()
    initAutoUpdater(() => null)
    expect(checkForUpdates).not.toHaveBeenCalled()
    applyUpdateChannel('beta')
    expect(updaterState.channel).toBe('beta')
    expect(updaterState.allowDowngrade).toBe(false)
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
    applyUpdateChannel('stable')
    expect(updaterState.channel).toBe('latest')
    expect(updaterState.allowDowngrade).toBe(false)
    expect(checkForUpdates).toHaveBeenCalledTimes(2)
  })

  it('applyUpdateChannel drops a downloaded package of the previous channel', async () => {
    const { initAutoUpdater, applyUpdateChannel } = await loadUpdater()
    initAutoUpdater(() => null)
    const available = updaterState.listeners.get('update-available')!
    available({ version: '0.2.0' })
    lastShownActions().onDownload()
    updaterState.listeners.get('update-downloaded')!({ version: '0.2.0' })
    expect(updaterState.autoInstallOnAppQuit).toBe(true)
    lastShownActions().onLater()

    applyUpdateChannel('beta')
    // the stale package must not install on quit or via a stale window action
    expect(updaterState.autoInstallOnAppQuit).toBe(false)
    lastShownActions().onInstall()
    vi.advanceTimersByTime(0)
    expect(quitAndInstall).not.toHaveBeenCalled()

    // the new channel's version is offered from scratch, not swallowed
    available({ version: '0.3.0-beta.1' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(2)
    expect(lastShownState().phase).toBe('available')
    expect(lastShownState().version).toBe('0.3.0-beta.1')
    lastShownActions().onDownload()
    expect(downloadUpdate).toHaveBeenCalledTimes(2)
    // a late completion of the old channel's download is ignored
    updaterState.listeners.get('update-downloaded')!({ version: '0.2.0' })
    expect(pushUpdateState).not.toHaveBeenLastCalledWith({ phase: 'downloaded', percent: 100 })
    updaterState.listeners.get('update-downloaded')!({ version: '0.3.0-beta.1' })
    expect(pushUpdateState).toHaveBeenLastCalledWith({ phase: 'downloaded', percent: 100 })
    expect(updaterState.autoInstallOnAppQuit).toBe(true)
    lastShownActions().onInstall()
    vi.advanceTimersByTime(0)
    expect(quitAndInstall).toHaveBeenCalledWith(true, true)
  })

  it('applyUpdateChannel cancels an in-flight download and shields the new one from its leftovers', async () => {
    let rejectOld: (err: Error) => void = () => {}
    downloadUpdate.mockImplementationOnce(() => new Promise((_, reject) => (rejectOld = reject)))
    downloadUpdate.mockImplementation(() => new Promise(() => {}))
    const { initAutoUpdater, applyUpdateChannel } = await loadUpdater()
    initAutoUpdater(() => null)
    const available = updaterState.listeners.get('update-available')!
    available({ version: '0.2.0' })
    lastShownActions().onDownload()
    updaterState.listeners.get('download-progress')!({ percent: 37 })
    const oldToken = downloadUpdate.mock.calls[0][0]!

    applyUpdateChannel('beta')
    expect(closeUpdateWindow).toHaveBeenCalledTimes(1)
    expect(oldToken.cancelled).toBe(true)
    // progress still trickling out of the dropped request is ignored
    updaterState.listeners.get('download-progress')!({ percent: 40 })
    expect(pushUpdateState).not.toHaveBeenCalledWith({ phase: 'downloading', percent: 40 })

    available({ version: '0.3.0-beta.1' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(2)
    expect(lastShownState().phase).toBe('available')
    expect(lastShownState().percent).toBe(0)
    lastShownActions().onDownload()
    expect(downloadUpdate).toHaveBeenCalledTimes(2)
    expect(downloadUpdate.mock.calls[1][0]).not.toBe(oldToken)

    // the dropped request's late rejection must not fail the new download
    rejectOld(new Error('cancelled'))
    await flushAsync()
    expect(pushUpdateState).not.toHaveBeenCalledWith({ phase: 'error' })
    updaterState.listeners.get('download-progress')!({ percent: 5 })
    expect(pushUpdateState).toHaveBeenLastCalledWith({ phase: 'downloading', percent: 5 })
  })

  it('applyUpdateChannel is a no-op before the real updater is active', async () => {
    appState.isPackaged = false
    const { initAutoUpdater, applyUpdateChannel } = await loadUpdater()
    initAutoUpdater(() => null)
    applyUpdateChannel('beta')
    expect(updaterState.channel).toBeNull()
    expect(checkForUpdates).not.toHaveBeenCalled()
  })
})

describe('manual download fallback', () => {
  const macFiles = [
    { url: 'UniWork-Office-0.2.0-arm64.zip' },
    { url: 'UniWork-Office-0.2.0.zip' },
    { url: 'UniWork-Office-0.2.0-arm64.dmg' },
    { url: 'UniWork-Office-0.2.0.dmg' },
  ]

  function setArch(arch: string): () => void {
    const original = Object.getOwnPropertyDescriptor(process, 'arch')!
    Object.defineProperty(process, 'arch', { value: arch })
    return () => Object.defineProperty(process, 'arch', original)
  }

  async function failTwiceIntoManual(files: { url: string }[]): Promise<UpdateActions> {
    downloadUpdate.mockImplementation(() => Promise.reject(new Error('team id changed')))
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    updaterState.listeners.get('update-available')!({ version: '0.2.0', files })
    const actions = lastShownActions()
    actions.onDownload()
    await flushAsync()
    expect(pushUpdateState).toHaveBeenCalledWith({ phase: 'error' })
    actions.onDownload()
    await flushAsync()
    expect(pushUpdateState).toHaveBeenCalledWith({ phase: 'manual' })
    return actions
  }

  it('opens the feed-derived installer matching channel base URL and arm64 arch', async () => {
    Object.defineProperty(process, 'resourcesPath', { value: '/res', configurable: true })
    readFileSyncMock.mockReturnValue('provider: generic\nurl: https://cdn.example.com/mac/\n')
    const restoreArch = setArch('arm64')
    try {
      const actions = await failTwiceIntoManual(macFiles)
      actions.onOpenDownload()
      expect(openExternal).toHaveBeenCalledWith(
        'https://cdn.example.com/mac/UniWork-Office-0.2.0-arm64.dmg',
      )
    } finally {
      restoreArch()
    }
  })

  it('picks the arch-less dmg for x64 installs', async () => {
    Object.defineProperty(process, 'resourcesPath', { value: '/res', configurable: true })
    readFileSyncMock.mockReturnValue('url: https://cdn.example.com/mac\n')
    const restoreArch = setArch('x64')
    try {
      const actions = await failTwiceIntoManual(macFiles)
      actions.onOpenDownload()
      expect(openExternal).toHaveBeenCalledWith(
        'https://cdn.example.com/mac/UniWork-Office-0.2.0.dmg',
      )
    } finally {
      restoreArch()
    }
  })

  const winFiles = [
    { url: 'UniWork-Office-Setup-v0.2.0.exe' },
    { url: 'UniWork-Office-Setup-v0.2.0-arm64.exe' },
  ]

  it('picks the arm64 installer on Windows arm64', async () => {
    Object.defineProperty(process, 'resourcesPath', { value: '/res', configurable: true })
    readFileSyncMock.mockReturnValue('url: https://cdn.example.com/win\n')
    platformSpy?.restore()
    setPlatform('win32')
    const restoreArch = setArch('arm64')
    try {
      const actions = await failTwiceIntoManual(winFiles)
      actions.onOpenDownload()
      expect(openExternal).toHaveBeenCalledWith(
        'https://cdn.example.com/win/UniWork-Office-Setup-v0.2.0-arm64.exe',
      )
    } finally {
      restoreArch()
    }
  })

  it('picks the arch-less installer on Windows x64 even when arm64 is listed', async () => {
    Object.defineProperty(process, 'resourcesPath', { value: '/res', configurable: true })
    readFileSyncMock.mockReturnValue('url: https://cdn.example.com/win\n')
    platformSpy?.restore()
    setPlatform('win32')
    const restoreArch = setArch('x64')
    try {
      const actions = await failTwiceIntoManual([...winFiles].reverse())
      actions.onOpenDownload()
      expect(openExternal).toHaveBeenCalledWith(
        'https://cdn.example.com/win/UniWork-Office-Setup-v0.2.0.exe',
      )
    } finally {
      restoreArch()
    }
  })

  it('falls back to the x64 installer on Windows arm64 when the feed predates arm64', async () => {
    Object.defineProperty(process, 'resourcesPath', { value: '/res', configurable: true })
    readFileSyncMock.mockReturnValue('url: https://cdn.example.com/win\n')
    platformSpy?.restore()
    setPlatform('win32')
    const restoreArch = setArch('arm64')
    try {
      const actions = await failTwiceIntoManual([{ url: 'UniWork-Office-Setup-v0.2.0.exe' }])
      actions.onOpenDownload()
      expect(openExternal).toHaveBeenCalledWith(
        'https://cdn.example.com/win/UniWork-Office-Setup-v0.2.0.exe',
      )
    } finally {
      restoreArch()
    }
  })

  it('rebuilds absolute metadata URLs against the trusted feed base', async () => {
    Object.defineProperty(process, 'resourcesPath', { value: '/res', configurable: true })
    readFileSyncMock.mockReturnValue('url: https://cdn.example.com/mac\n')
    const restoreArch = setArch('arm64')
    try {
      const actions = await failTwiceIntoManual([
        { url: 'https://attacker.example/UniWork-Office-0.2.0-arm64.zip' },
        { url: 'https://attacker.example/UniWork-Office-0.2.0-arm64.dmg' },
        { url: 'https://attacker.example/UniWork-Office-0.2.0.dmg' },
      ])
      actions.onOpenDownload()
      expect(openExternal).toHaveBeenCalledWith(
        'https://cdn.example.com/mac/UniWork-Office-0.2.0-arm64.dmg',
      )
    } finally {
      restoreArch()
    }
  })

  it('rejects a non-HTTPS baked feed URL', async () => {
    Object.defineProperty(process, 'resourcesPath', { value: '/res', configurable: true })
    readFileSyncMock.mockReturnValue('url: http://cdn.example.com/mac\n')
    const actions = await failTwiceIntoManual(macFiles)
    actions.onOpenDownload()
    expect(openExternal).toHaveBeenCalledWith((await loadUpdater()).DOWNLOAD_PAGE_URL)
  })

  it('uses the UniWork Office download page as the generic download page', async () => {
    expect((await loadUpdater()).DOWNLOAD_PAGE_URL).toBe('https://uniworkos.com/office')
  })

  it('falls back to the generic download page when the feed base cannot be read', async () => {
    // readFileSyncMock throws by default (no app-update.yml)
    const actions = await failTwiceIntoManual([
      { url: 'https://attacker.example/UniWork-Office-0.2.0-arm64.dmg' },
    ])
    actions.onOpenDownload()
    expect(openExternal).toHaveBeenCalledWith((await loadUpdater()).DOWNLOAD_PAGE_URL)
  })
})

describe('initAutoUpdater (fake update preview)', () => {
  it('runs a simulated download to completion in unpacked runs', async () => {
    appState.isPackaged = false
    process.env.GENOFFICE_FAKE_UPDATE = '9.9.9'
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)

    // the fake flow never touches the real updater
    expect(updaterState.listeners.size).toBe(0)

    vi.advanceTimersByTime(1500)
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
    expect(lastShownState().version).toBe('9.9.9')

    lastShownActions().onDownload()
    expect(pushUpdateState).toHaveBeenCalledWith({ phase: 'downloading', percent: 0 })
    vi.advanceTimersByTime(3000)
    expect(pushUpdateState).toHaveBeenCalledWith({ phase: 'downloaded', percent: 100 })
    expect(checkForUpdates).not.toHaveBeenCalled()
    expect(downloadUpdate).not.toHaveBeenCalled()
  })

  it('closes the window on later and install without touching electron-updater', async () => {
    appState.isPackaged = false
    process.env.GENOFFICE_FAKE_UPDATE = '9.9.9'
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    vi.advanceTimersByTime(1500)

    lastShownActions().onLater()
    expect(closeUpdateWindow).toHaveBeenCalledTimes(1)
    lastShownActions().onInstall()
    expect(closeUpdateWindow).toHaveBeenCalledTimes(2)
    expect(quitAndInstall).not.toHaveBeenCalled()
  })
})

describe('checkForUpdatesNow (r148 manual check)', () => {
  function lastDialogOpts(): { type: string; message: string; buttons: string[] } {
    return showMessageBox.mock.calls.at(-1)![0] as never
  }

  it('points installs without a self-update mechanism at the download page', async () => {
    appState.isPackaged = false
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)
    showMessageBox.mockImplementation(() => Promise.resolve({ response: 1 }))

    await checkForUpdatesNow()

    expect(showMessageBox).toHaveBeenCalledTimes(1)
    expect(lastDialogOpts().buttons.length).toBe(2)
    // dev runs / deb keep the established manual-update wording
    expect(lastDialogOpts().message).toBe('自动更新失败，请从下载页面获取最新版本并手动安装。')
    expect(openExternal).toHaveBeenCalledWith((await loadUpdater()).DOWNLOAD_PAGE_URL)
    expect(checkForUpdates).not.toHaveBeenCalled()
  })

  it('answers a manual check with the download page when the build has no update feed', async () => {
    existsSyncMock.mockReturnValue(false)
    const { initAutoUpdater, checkForUpdatesNow, DOWNLOAD_PAGE_URL } = await loadUpdater()
    initAutoUpdater(() => null)
    showMessageBox.mockImplementation(() => Promise.resolve({ response: 1 }))

    await checkForUpdatesNow()

    expect(showMessageBox).toHaveBeenCalledTimes(1)
    expect(lastDialogOpts().type).toBe('info')
    expect(lastDialogOpts().buttons.length).toBe(2)
    // nothing failed: a neutral sentence instead of "Automatic update failed"
    expect(lastDialogOpts().message).toBe('此版本的更新需从下载页面获取并安装。')
    expect(openExternal).toHaveBeenCalledWith(DOWNLOAD_PAGE_URL)
    expect(checkForUpdates).not.toHaveBeenCalled()

    const { setUiLang } = await import('@genoffice/i18n')
    setUiLang('en')
    await checkForUpdatesNow()
    expect(lastDialogOpts().message).toBe(
      'Updates for this version are installed from the download page.',
    )
    expect(lastDialogOpts().buttons).toEqual(['OK', 'Open Download Page'])
    setUiLang('zh')
  })

  describe('on a Linux deb install', () => {
    const APT_SOURCE = '/etc/apt/sources.list.d/uniwork-office.sources'
    const manualCheckMessage = async (lang: 'en' | 'vi' | 'zh'): Promise<string> => {
      const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
      const { setUiLang } = await import('@genoffice/i18n')
      initAutoUpdater(() => null)
      setUiLang(lang)
      try {
        await checkForUpdatesNow()
      } finally {
        setUiLang('zh')
      }
      expect(showMessageBox).toHaveBeenCalledTimes(1)
      expect(checkForUpdates).not.toHaveBeenCalled()
      return lastDialogOpts().message
    }

    beforeEach(() => {
      platformSpy?.restore()
      setPlatform('linux')
      delete process.env.APPIMAGE
      existsSyncMock.mockImplementation((file) => file === APT_SOURCE)
    })

    afterEach(() => {
      delete process.env.APPIMAGE
    })

    it('says updates arrive through apt once the apt source exists', async () => {
      expect(await manualCheckMessage('en')).toBe(
        'Updates for this version arrive through apt. Run: sudo apt update && sudo apt upgrade',
      )
      expect(existsSyncMock).toHaveBeenCalledWith(APT_SOURCE)
    })

    it('says it in Vietnamese too, with the command untranslated', async () => {
      const message = await manualCheckMessage('vi')
      expect(message).toContain('apt')
      expect(message).toContain('sudo apt update && sudo apt upgrade')
      expect(message).not.toContain('Updates for this version')
    })

    it('keeps the established text without the apt source (a deb from a local build)', async () => {
      existsSyncMock.mockReturnValue(false)
      expect(await manualCheckMessage('zh')).toBe(
        '自动更新失败，请从下载页面获取最新版本并手动安装。',
      )
    })

    it('does not mention apt in an unpacked run', async () => {
      appState.isPackaged = false
      expect(await manualCheckMessage('zh')).toBe(
        '自动更新失败，请从下载页面获取最新版本并手动安装。',
      )
    })

    it('does not mention apt for an AppImage run (it self-updates from its own feed)', async () => {
      process.env.APPIMAGE = '/home/me/UniWork-Office.AppImage'
      // no app-update.yml next to the AppImage build: the no-feed answer, not the apt one
      expect(await manualCheckMessage('zh')).toBe('此版本的更新需从下载页面获取并安装。')
    })
  })

  it("shows you're-up-to-date (with the current version) when nothing newer exists", async () => {
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)
    checkForUpdates.mockImplementation(() => Promise.resolve({ isUpdateAvailable: false } as never))

    await checkForUpdatesNow()

    expect(showMessageBox).toHaveBeenCalledTimes(1)
    expect(lastDialogOpts().type).toBe('info')
    expect(lastDialogOpts().message).toContain('0.1.0')
    expect(showUpdateWindow).not.toHaveBeenCalled()
  })

  it('does not report up-to-date when the updater skips the check', async () => {
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)
    checkForUpdates.mockImplementation(() => Promise.resolve(null))
    await checkForUpdatesNow()
    expect(lastDialogOpts().type).toBe('warning')
    expect(showUpdateWindow).not.toHaveBeenCalled()
    expect(downloadUpdate).not.toHaveBeenCalled()
  })

  it('ignores duplicate clicks while checking and allows a retry afterwards', async () => {
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)
    let resolveCheck!: (value: null) => void
    checkForUpdates.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCheck = resolve
        }),
    )
    const pending = checkForUpdatesNow()
    await checkForUpdatesNow()
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
    expect(showMessageBox).not.toHaveBeenCalled()
    resolveCheck(null)
    await pending
    await checkForUpdatesNow()
    expect(checkForUpdates).toHaveBeenCalledTimes(2)
    expect(downloadUpdate).not.toHaveBeenCalled()
  })

  it('re-offers a version the user dismissed with "later" this session', async () => {
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)
    updaterState.listeners.get('update-available')!({ version: '0.2.0' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
    lastShownActions().onLater()
    // background recheck stays quiet for the dismissed version…
    updaterState.listeners.get('update-available')!({ version: '0.2.0' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
    // …but an explicit user check offers it again, with no extra dialog
    checkForUpdates.mockImplementation(() => {
      updaterState.listeners.get('update-available')!({ version: '0.2.0' })
      return Promise.resolve({ isUpdateAvailable: true } as never)
    })

    await checkForUpdatesNow()

    expect(showUpdateWindow).toHaveBeenCalledTimes(2)
    expect(showMessageBox).not.toHaveBeenCalled()
  })

  it('resumes a downloaded update at Restart & Install instead of re-offering the download', async () => {
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)
    const available = updaterState.listeners.get('update-available')!
    available({ version: '0.2.0' })
    lastShownActions().onDownload()
    updaterState.listeners.get('update-downloaded')!({ version: '0.2.0' })
    lastShownActions().onLater()
    checkForUpdates.mockImplementation(() => {
      available({ version: '0.2.0' })
      return Promise.resolve({ isUpdateAvailable: true } as never)
    })

    await checkForUpdatesNow()

    expect(showUpdateWindow).toHaveBeenCalledTimes(2)
    expect(lastShownState().phase).toBe('downloaded')
    expect(lastShownState().percent).toBe(100)
    lastShownActions().onDownload()
    expect(downloadUpdate).toHaveBeenCalledTimes(1)
  })

  it('resumes an in-flight download with its progress and does not start a second one', async () => {
    downloadUpdate.mockImplementation(() => new Promise(() => {}))
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)
    const available = updaterState.listeners.get('update-available')!
    available({ version: '0.2.0' })
    lastShownActions().onDownload()
    updaterState.listeners.get('download-progress')!({ percent: 37 })
    lastShownActions().onLater()
    checkForUpdates.mockImplementation(() => {
      available({ version: '0.2.0' })
      return Promise.resolve({ isUpdateAvailable: true } as never)
    })

    await checkForUpdatesNow()

    expect(lastShownState().phase).toBe('downloading')
    expect(lastShownState().percent).toBe(37)
    lastShownActions().onDownload()
    expect(downloadUpdate).toHaveBeenCalledTimes(1)
  })

  it('leaves a newer version alone while the previous one is downloading or downloaded', async () => {
    downloadUpdate.mockImplementation(() => new Promise(() => {}))
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    const available = updaterState.listeners.get('update-available')!
    available({ version: '0.2.0' })
    lastShownActions().onDownload()
    available({ version: '0.3.0' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
    updaterState.listeners.get('update-downloaded')!({ version: '0.2.0' })
    available({ version: '0.3.0' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
    lastShownActions().onDownload()
    expect(downloadUpdate).toHaveBeenCalledTimes(1)
  })

  it('brings back the in-progress flow when a manual check finds a newer version mid-download', async () => {
    downloadUpdate.mockImplementation(() => new Promise(() => {}))
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)
    const available = updaterState.listeners.get('update-available')!
    available({ version: '0.2.0' })
    lastShownActions().onDownload()
    updaterState.listeners.get('download-progress')!({ percent: 58 })
    lastShownActions().onLater()
    // background recheck with a newer version stays quiet…
    available({ version: '0.3.0' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
    // …an explicit check re-opens the download that is already running
    checkForUpdates.mockImplementation(() => {
      available({ version: '0.3.0' })
      return Promise.resolve({ isUpdateAvailable: true } as never)
    })

    await checkForUpdatesNow()

    expect(showUpdateWindow).toHaveBeenCalledTimes(2)
    expect(lastShownState().version).toBe('0.2.0')
    expect(lastShownState().phase).toBe('downloading')
    expect(lastShownState().percent).toBe(58)
    expect(showMessageBox).not.toHaveBeenCalled()
  })

  it('offers a newer version from scratch after the previous download failed', async () => {
    downloadUpdate.mockImplementation(() => Promise.reject(new Error('offline')))
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    const available = updaterState.listeners.get('update-available')!
    available({ version: '0.2.0' })
    lastShownActions().onDownload()
    await flushAsync()
    expect(pushUpdateState).toHaveBeenCalledWith({ phase: 'error' })
    available({ version: '0.3.0' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(2)
    expect(lastShownState().version).toBe('0.3.0')
    expect(lastShownState().phase).toBe('available')
    expect(lastShownState().percent).toBe(0)
  })

  it('shows the failure dialog when the check itself fails', async () => {
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)
    checkForUpdates.mockImplementation(() => Promise.reject(new Error('offline')))

    await checkForUpdatesNow()

    expect(showMessageBox).toHaveBeenCalledTimes(1)
    expect(lastDialogOpts().type).toBe('warning')
    expect(showUpdateWindow).not.toHaveBeenCalled()
  })

  it('re-shows the simulated update window in GENOFFICE_FAKE_UPDATE runs', async () => {
    appState.isPackaged = false
    process.env.GENOFFICE_FAKE_UPDATE = '9.9.9'
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)

    await checkForUpdatesNow()

    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
    expect(lastShownState().version).toBe('9.9.9')
    expect(showMessageBox).not.toHaveBeenCalled()
  })
})

describe('unsigned mac release app (release notice)', () => {
  const feed = { owner: 'UNIAI-TEAM', repo: 'uniwork-office', channel: 'dev' }
  const dmg = (version: string, arch: string) =>
    `UniWork-Office_${version}_unsigned_darwin_${arch}.dmg`
  const release = (version: string) => ({
    tag_name: `v${version}`,
    draft: false,
    assets: [{ name: dmg(version, 'arm64') }, { name: dmg(version, 'x64') }],
  })

  function bake(pkg: Record<string, unknown>): void {
    existsSyncMock.mockReturnValue(false)
    readFileSyncMock.mockImplementation((file) => {
      if (file === path.join('/app', 'package.json')) return JSON.stringify(pkg)
      throw new Error(`unexpected read ${String(file)}`)
    })
  }

  function answer(releases: unknown[]): void {
    netFetch.mockImplementation(() =>
      Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(releases) }),
    )
  }

  function lastDialogOpts(): { type: string; message: string } {
    return showMessageBox.mock.calls.at(-1)![0] as never
  }

  beforeEach(() => {
    netFetch.mockReset()
    appState.version = '0.11.0-dev.1'
    bake({ uniworkReleaseFeed: feed })
  })

  it('offers the newer dmg of its own arch after the initial delay', async () => {
    answer([release('0.11.0-dev.3'), release('0.11.0-dev.2')])
    const { initAutoUpdater, getPinnedUpdateChannel, backgroundCheckSupported } =
      await loadUpdater()
    initAutoUpdater(() => null)
    expect(getPinnedUpdateChannel()).toBe('dev')
    expect(backgroundCheckSupported()).toBe(true)
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS)

    expect(netFetch.mock.calls[0][0]).toBe(
      'https://api.github.com/repos/UNIAI-TEAM/uniwork-office/releases?per_page=30',
    )
    expect(updaterState.listeners.size).toBe(0)
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
    expect(lastShownState().phase).toBe('notify')
    expect(lastShownState().version).toBe('0.11.0-dev.3')
    lastShownActions().onOpenDownload()
    expect(openExternal).toHaveBeenCalledWith(
      'https://github.com/UNIAI-TEAM/uniwork-office/releases/download/v0.11.0-dev.3/' +
        dmg('0.11.0-dev.3', process.arch),
    )
  })

  it('skips background mac release checks while automatic checking is off, and still answers manual checks', async () => {
    let auto = false
    answer([release('0.11.0-dev.3')])
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(
      () => null,
      'stable',
      () => auto,
    )
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS + RECHECK_INTERVAL_MS)
    expect(netFetch).not.toHaveBeenCalled()
    expect(showUpdateWindow).not.toHaveBeenCalled()

    // an explicit Help › Check for Updates… still asks the GitHub feed
    await checkForUpdatesNow()
    expect(netFetch).toHaveBeenCalledTimes(1)
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)

    // turning automatic checks back on resumes periodic polling
    auto = true
    answer([release('0.11.0-dev.4')])
    await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS)
    expect(netFetch).toHaveBeenCalledTimes(2)
    expect(showUpdateWindow).toHaveBeenCalledTimes(2)
    expect(lastShownState().version).toBe('0.11.0-dev.4')
  })

  it('stays quiet about a version put off with later until a manual check', async () => {
    answer([release('0.11.0-dev.3')])
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS)
    lastShownActions().onLater()
    expect(closeUpdateWindow).toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS)
    expect(netFetch).toHaveBeenCalledTimes(2)
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)

    await checkForUpdatesNow()
    expect(showUpdateWindow).toHaveBeenCalledTimes(2)
    expect(showMessageBox).not.toHaveBeenCalled()
  })

  it('answers a manual check with up-to-date when nothing newer is out', async () => {
    answer([release('0.11.0-dev.1'), release('0.10.0-dev.9')])
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)

    await checkForUpdatesNow()

    expect(showUpdateWindow).not.toHaveBeenCalled()
    expect(lastDialogOpts().type).toBe('info')
    expect(lastDialogOpts().message).toContain('0.11.0-dev.1')
  })

  it.each([
    ['is missing', { ok: false, status: 404 }],
    ['is not JSON', { ok: true, json: () => Promise.reject(new SyntaxError('<html>')) }],
    ['is no manifest', { ok: true, json: () => Promise.resolve({ schema: 7 }) }],
  ])('says nothing by itself when releases.json %s, and never up to date', async (_name, reply) => {
    bake({
      uniworkReleaseFeed: {
        manifest: 'https://uniworkos.com/downloads/office/releases.json',
        channel: 'dev',
      },
    })
    netFetch.mockImplementation(() => Promise.resolve(reply))
    const { initAutoUpdater, checkForUpdatesNow, getPinnedUpdateChannel } = await loadUpdater()
    initAutoUpdater(() => null)
    expect(getPinnedUpdateChannel()).toBe('dev')
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS)
    expect(netFetch.mock.calls[0][0]).toBe('https://uniworkos.com/downloads/office/releases.json')
    expect(showMessageBox).not.toHaveBeenCalled()
    expect(showUpdateWindow).not.toHaveBeenCalled()

    await checkForUpdatesNow()
    expect(lastDialogOpts().type).toBe('warning')
  })

  it('answers a manual check with the failure dialog when GitHub cannot be read', async () => {
    netFetch.mockImplementation(() => Promise.resolve({ ok: false, status: 403 }))
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)

    await checkForUpdatesNow()

    expect(lastDialogOpts().type).toBe('warning')
    // a background check that fails stays silent
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS)
    expect(showMessageBox).toHaveBeenCalledTimes(1)
  })

  it('stays inactive when the build version is not on the baked channel', async () => {
    appState.version = '0.11.0-beta.1'
    const { initAutoUpdater, checkForUpdatesNow } = await loadUpdater()
    initAutoUpdater(() => null)
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS)
    expect(netFetch).not.toHaveBeenCalled()

    await checkForUpdatesNow()
    expect(lastDialogOpts().message).toBe('此版本的更新需从下载页面获取并安装。')
  })

  it('is mac only: a Windows build without app-update.yml ignores the release feed', async () => {
    platformSpy?.restore()
    setPlatform('win32')
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(() => null)
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS)
    expect(netFetch).not.toHaveBeenCalled()
  })
})

describe('declined update stays quiet across restarts (genoffice#3324)', () => {
  const DAY_MS = 24 * 60 * 60 * 1000

  function memoryStore(initial: { version: string; at: number } | null = null) {
    let value = initial
    return {
      read: () => value,
      write: vi.fn((next: { version: string; at: number } | null) => {
        value = next
      }),
    }
  }

  async function start(store: ReturnType<typeof memoryStore>) {
    const { initAutoUpdater } = await loadUpdater()
    initAutoUpdater(
      () => null,
      'stable',
      () => true,
      undefined,
      store,
    )
    return updaterState.listeners.get('update-available')!
  }

  it('records the version when the card is put away', async () => {
    const store = memoryStore()
    const available = await start(store)
    available({ version: '0.2.0' })
    lastShownActions().onLater()
    expect(store.write).toHaveBeenCalledWith({ version: '0.2.0', at: Date.now() })
  })

  it('does not offer that version again on the next launch', async () => {
    const available = await start(memoryStore({ version: '0.2.0', at: Date.now() - DAY_MS }))
    available({ version: '0.2.0' })
    expect(showUpdateWindow).not.toHaveBeenCalled()
  })

  it('offers it again once seven days have passed', async () => {
    const available = await start(memoryStore({ version: '0.2.0', at: Date.now() - 8 * DAY_MS }))
    available({ version: '0.2.0' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
  })

  it('offers a newer version straight away', async () => {
    const available = await start(memoryStore({ version: '0.2.0', at: Date.now() - DAY_MS }))
    available({ version: '0.3.0' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
  })

  it('ignores a record dated in the future', async () => {
    const available = await start(memoryStore({ version: '0.2.0', at: Date.now() + DAY_MS }))
    available({ version: '0.2.0' })
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
  })

  it('still shows the declined version when the user asks for a check', async () => {
    const available = await start(memoryStore({ version: '0.2.0', at: Date.now() - DAY_MS }))
    checkForUpdates.mockImplementationOnce(() => {
      available({ version: '0.2.0' })
      return Promise.resolve({ isUpdateAvailable: true }) as never
    })
    const { checkForUpdatesNow } = await import('../src/main/updater')
    await checkForUpdatesNow()
    expect(showUpdateWindow).toHaveBeenCalledTimes(1)
  })
})
