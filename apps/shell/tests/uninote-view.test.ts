/**
 * The page's view: what protects it, and what it asks of the shell that mounts it in a tab.
 * Electron and the account are stand-ins; the view module itself is the real one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const entry = 'https://uninote.invalid/index.html'
let nextId = 1

type Listener = (...args: unknown[]) => unknown

class FakeContents {
  id = nextId++
  destroyed = false
  mainFrame = { url: entry }
  sent: unknown[][] = []
  handled = new Map<string, Listener>()
  ipcListeners = new Map<string, Listener[]>()
  events = new Map<string, Listener[]>()
  openHandler: Listener | undefined
  ipc = {
    handle: (channel: string, fn: Listener) => void this.handled.set(channel, fn),
    on: (channel: string, fn: Listener) =>
      void this.ipcListeners.set(channel, [...(this.ipcListeners.get(channel) ?? []), fn]),
  }
  setWindowOpenHandler(fn: Listener) {
    this.openHandler = fn
  }
  on(name: string, fn: Listener) {
    this.events.set(name, [...(this.events.get(name) ?? []), fn])
  }
  once(name: string, fn: Listener) {
    this.on(name, fn)
  }
  send(...args: unknown[]) {
    this.sent.push(args)
  }
  isDestroyed() {
    return this.destroyed
  }
  async loadURL() {}
  destroy() {
    this.destroyed = true
    for (const fn of this.events.get('destroyed') ?? []) fn()
  }
  /** a message from the page itself */
  say(channel: string, ...args: unknown[]) {
    const event = { senderFrame: this.mainFrame }
    for (const fn of this.ipcListeners.get(channel) ?? []) fn(event, ...args)
  }
}

const views: Array<{
  webContents: FakeContents
  options: Electron.WebContentsViewConstructorOptions
}> = []
const sessions: Array<Record<string, Listener>> = []
const showMessageBox = vi.fn(async (..._args: unknown[]) => ({ response: 2 }))

vi.mock('electron', () => ({
  dialog: { showMessageBox: (...args: unknown[]) => showMessageBox(...args) },
  nativeTheme: { shouldUseDarkColors: false, on: vi.fn(), off: vi.fn() },
  session: {
    fromPartition: (name: string) => {
      const handlers: Record<string, Listener> = { name: () => name }
      sessions.push(handlers)
      return {
        setPermissionRequestHandler: (fn: Listener) => (handlers.request = fn),
        setPermissionCheckHandler: (fn: Listener) => (handlers.check = fn),
        on: (event: string, fn: Listener) => (handlers[event] = fn),
        protocol: { handle: (_scheme: string, fn: Listener) => (handlers.protocol = fn) },
      }
    },
  },
  WebContentsView: class {
    webContents = new FakeContents()
    constructor(readonly options: Electron.WebContentsViewConstructorOptions) {
      views.push(this)
    }
  },
}))

let account: { accountId: string; deploymentId: string; deviceSessionId: string } | null
let accountChanged: () => void = () => {}

vi.mock('../src/main/uniwork-auth', () => ({
  authorizedRequest: (call: (token: string) => unknown) => call('token'),
  onUniworkAccountStatus: (fn: () => void) => {
    accountChanged = fn
    return () => {}
  },
  uniworkDeploymentProfile: () => ({ apiOrigin: 'https://api.invalid' }),
  uniworkSessionIdentity: () => account,
}))

import {
  noteIsDirty,
  openNativeNote,
  requestNoteClose,
  type NoteHost,
} from '../src/main/uninote/view'

const ref = { workspaceId: 'ws1', documentId: 'page1' }
const draft = { revision: '1', title: 'Kế hoạch', icon: null, content: { type: 'doc' } }

function fakeHost() {
  const open = new Set<string>()
  const release = vi.fn()
  return {
    release,
    host: {
      show: vi.fn((docKey: string) => open.has(docKey)),
      open: vi.fn((_view: unknown, page: { docKey: string }) => void open.add(page.docKey)),
      drop: vi.fn(),
      retitle: vi.fn(),
      goToDocuments: vi.fn(),
      holdLock: vi.fn(() => release),
    } satisfies NoteHost,
  }
}

/** a freshly opened page */
async function openPage(language = 'vi') {
  const shell = fakeHost()
  expect(await openNativeNote(ref, () => language, shell.host)).toBe(true)
  const wc = views.at(-1)!.webContents
  return { ...shell, wc, contents: wc as unknown as Electron.WebContents }
}

beforeEach(() => {
  account = { accountId: 'a1', deploymentId: 'd1', deviceSessionId: 's1' }
  views.length = 0
  sessions.length = 0
  showMessageBox.mockClear()
  showMessageBox.mockResolvedValue({ response: 2 })
})

describe('what protects a page in a tab', () => {
  it('is sandboxed, in a private session that grants and downloads nothing', async () => {
    await openPage()
    expect(views[0]!.options.webPreferences).toMatchObject({
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      devTools: false,
    })
    const ses = sessions[0]!
    const done = vi.fn()
    ses.request!(null, 'media', done)
    expect(done).toHaveBeenCalledWith(false)
    expect(ses.check!()).toBe(false)
    const download = { preventDefault: vi.fn() }
    ses['will-download']!(download)
    expect(download.preventDefault).toHaveBeenCalled()
  })

  it('opens no window and goes nowhere else', async () => {
    const { wc } = await openPage()
    expect(wc.openHandler!()).toEqual({ action: 'deny' })
    for (const name of ['will-navigate', 'will-frame-navigate', 'will-attach-webview']) {
      const event = { preventDefault: vi.fn() }
      for (const fn of wc.events.get(name)!) fn(event)
      expect(event.preventDefault, name).toHaveBeenCalled()
    }
  })

  it('answers only its own page', async () => {
    const { wc } = await openPage()
    const load = wc.handled.get('note:load')!
    const foreign = { senderFrame: { url: entry } }
    expect(await load(foreign)).toEqual({ ok: false, error: 'forbidden' })
  })
})

describe('what a page asks of the shell', () => {
  it('brings an open page forward instead of opening it twice', async () => {
    const { host } = await openPage()
    expect(await openNativeNote(ref, () => 'vi', host)).toBe(true)
    expect(views).toHaveLength(1)
    expect(host.open).toHaveBeenCalledTimes(1)
  })

  it('takes the title the person types', async () => {
    const { host, wc } = await openPage()
    wc.say('note:dirty', true, draft)
    expect(host.retitle).toHaveBeenLastCalledWith(wc.id, 'Kế hoạch')
  })

  it('goes to Documents from the back arrow', async () => {
    const { host, wc } = await openPage()
    wc.say('note:back')
    expect(host.goToDocuments).toHaveBeenCalledWith('ws1', undefined)
    wc.say('note:back', 'folder1')
    expect(host.goToDocuments).toHaveBeenLastCalledWith('ws1', 'folder1')
  })

  it('gives its edit lock back when the view is gone', async () => {
    const { host, release, wc } = await openPage()
    expect(host.holdLock).toHaveBeenCalledTimes(1)
    wc.destroy()
    expect(release).toHaveBeenCalledTimes(1)
    expect(noteIsDirty(wc.id)).toBe(false)
  })

  it('is taken away when the account changes, its unsaved words kept for that account', async () => {
    const { host, wc } = await openPage()
    wc.say('note:dirty', true, draft)
    account = null
    accountChanged()
    expect(host.drop).toHaveBeenCalledWith(wc.id)
    expect(showMessageBox).not.toHaveBeenCalled()
  })
})

describe('closing a page with unsaved words asks as the web does', () => {
  it('asks nothing about a clean page', async () => {
    const { contents } = await openPage()
    expect(await requestNoteClose(contents)).toBe(true)
    expect(showMessageBox).not.toHaveBeenCalled()
  })

  it.each([
    ['vi', ['Lưu và rời đi', 'Rời đi và bỏ thay đổi', 'Ở lại'], 'Còn thay đổi chưa lưu'],
    ['en', ['Save and leave', 'Leave and drop the changes', 'Stay'], 'Unsaved changes'],
  ])('offers the three choices in %s', async (language, buttons, message) => {
    const { wc, contents } = await openPage(language)
    wc.say('note:dirty', true, draft)
    expect(await requestNoteClose(contents)).toBe(false)
    expect(showMessageBox.mock.calls[0]![0]).toMatchObject({ buttons, message, cancelId: 2 })
  })

  it('drops the changes only when told to', async () => {
    const { wc, contents } = await openPage()
    wc.say('note:dirty', true, draft)
    showMessageBox.mockResolvedValue({ response: 1 })
    const discarded = vi.fn()
    expect(await requestNoteClose(contents, null, discarded)).toBe(true)
    expect(discarded).toHaveBeenCalled()
  })

  it.each([
    [true, true],
    [false, false],
  ])('saves first, then leaves only when the save worked (%s)', async (saved, leaves) => {
    const { wc, contents } = await openPage()
    wc.say('note:dirty', true, draft)
    showMessageBox.mockResolvedValue({ response: 0 })
    const closing = requestNoteClose(contents)
    await vi.waitFor(() => expect(wc.sent).toContainEqual(['note:flush']))
    wc.say('note:flushed', saved)
    expect(await closing).toBe(leaves)
  })

  it('stays when the view goes while it is saving', async () => {
    const { wc, contents } = await openPage()
    wc.say('note:dirty', true, draft)
    showMessageBox.mockResolvedValue({ response: 0 })
    const closing = requestNoteClose(contents)
    await vi.waitFor(() => expect(wc.sent).toContainEqual(['note:flush']))
    wc.destroy()
    expect(await closing).toBe(false)
  })
})
