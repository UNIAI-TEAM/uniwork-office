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

const acquire = vi.fn()
const save = vi.fn()
/** what the server says about who holds the page */
const getState = vi.fn(async () => ({ lock: null as unknown, serverTime: '' }))

vi.mock('../src/main/uninote/client', () => ({
  createNativeNoteClient: () => ({
    get: async () => ({ title: 'Kế hoạch', editable: true }),
    save: (...args: unknown[]) => save(...args),
  }),
}))

vi.mock('../src/main/uniwork-edit-lock/client', () => ({
  createUniworkEditLockClient: () => ({
    acquire: (...args: unknown[]) => acquire(...args),
    release: async () => {},
    getState: () => getState(),
  }),
}))

vi.mock('../src/main/uniwork-auth', () => ({
  authorizedRequest: (call: (token: string) => unknown) => call('token'),
  onUniworkAccountStatus: (fn: () => void) => {
    accountChanged = fn
    return () => {}
  },
  uniworkDeploymentProfile: () => ({ apiOrigin: 'https://api.invalid' }),
  uniworkSessionIdentity: () => account,
}))

import { UniworkDocError } from '../src/main/uniwork-docs/errors'
import {
  keepNotes,
  noteEdits,
  noteIsDirty,
  noteRenamed,
  openNativeNote,
  requestNoteClose,
  type NoteHost,
} from '../src/main/uninote/view'

const ref = { workspaceId: 'ws1', documentId: 'page1' }
const since = '2026-01-01T09:00:00Z'
const locked = (heldByMe: boolean) =>
  new UniworkDocError('edit_locked', {
    editLock: { holderName: 'Trần Quốc Bảo', since, heldByMe } as never,
  })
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
      canAskMind: vi.fn(async () => false),
      askMind: vi.fn(),
      starred: vi.fn(async () => false),
      setStar: vi.fn(async () => true),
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

  it('asks whether Mind can take a page of this workspace', async () => {
    const { host, wc } = await openPage()
    await wc.handled.get('note:load')!({ senderFrame: wc.mainFrame })
    expect(host.canAskMind).toHaveBeenCalledWith('ws1')
  })

  it('takes the title the person types', async () => {
    const { host, wc } = await openPage()
    wc.say('note:dirty', true, draft)
    expect(host.retitle).toHaveBeenLastCalledWith(wc.id, 'Kế hoạch')
  })

  it('counts the typed work it is told of, so a choice about older words expires', async () => {
    const { host } = fakeHost()
    await openNativeNote(ref, () => 'vi', host)
    const wc = views.at(-1)!.webContents
    wc.say('note:dirty', true, draft)
    const first = noteEdits(wc.id)
    // a picture report carries no words
    wc.say('note:dirty', true)
    expect(noteEdits(wc.id)).toBe(first)
    wc.say('note:dirty', true, { ...draft, title: 'Sau đó' })
    expect(noteEdits(wc.id)).toBeGreaterThan(first)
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

describe('signing out with unsaved words', () => {
  const load = (wc: FakeContents) =>
    wc.handled.get('note:load')!({ senderFrame: wc.mainFrame }) as Promise<{
      value: { draft?: unknown }
    }>

  it('gives the words back to the same account, and to nobody else', async () => {
    acquire.mockReset().mockResolvedValue({
      lockId: 'l1',
      heartbeatIntervalMs: 60_000,
      ttlMs: 120_000,
    })
    const signedOut = async (next: typeof account) => {
      const first = await openPage()
      first.wc.say('note:dirty', true, draft)
      const mine = account
      account = null
      accountChanged()
      account = next ?? mine
      first.wc.destroy()
      const again = await openPage()
      const opened = await load(again.wc)
      again.wc.say('note:dirty', false)
      again.wc.destroy()
      return opened.value.draft
    }
    expect(await signedOut(null)).toEqual(draft)
    expect(
      await signedOut({ accountId: 'a2', deploymentId: 'd1', deviceSessionId: 's2' }),
    ).toBeUndefined()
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

  it('holds the page from writing while it asks, and lets it go on when it stays', async () => {
    const { wc, contents } = await openPage()
    wc.say('note:dirty', true, draft)
    const held = () => wc.sent.filter(([channel]) => channel === 'note:hold')
    showMessageBox.mockImplementationOnce(async () => {
      expect(held()).toEqual([['note:hold', true]])
      return { response: 2 }
    })
    expect(await requestNoteClose(contents)).toBe(false)
    expect(held()).toEqual([
      ['note:hold', true],
      ['note:hold', false],
    ])
    wc.destroy()
  })

  it('tells the page to stop writing what was given up, and to go on if it stays', async () => {
    const { wc, contents } = await openPage()
    wc.say('note:dirty', true, draft)
    showMessageBox.mockResolvedValue({ response: 1 })
    expect(await requestNoteClose(contents)).toBe(true)
    expect(wc.sent).toContainEqual(['note:hold', true])
    keepNotes([wc.id])
    expect(wc.sent).toContainEqual(['note:hold', false])
    wc.destroy()
  })

  const kept = (wc: FakeContents) =>
    wc.sent.filter(([channel, hold]) => channel === 'note:hold' && hold === false)

  it('lets go only of the pages of the window whose close was called off', async () => {
    const mine = await openPage()
    const other = await openPage()
    keepNotes([mine.wc.id])
    expect(kept(mine.wc)).toHaveLength(1)
    expect(kept(other.wc)).toHaveLength(0)
    mine.wc.destroy()
    other.wc.destroy()
  })

  it('never lets go of a page that is being asked about', async () => {
    const { wc, contents } = await openPage()
    wc.say('note:dirty', true, draft)
    let answer: (value: { response: number }) => void = () => {}
    showMessageBox.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const closing = requestNoteClose(contents)
    keepNotes([wc.id])
    expect(kept(wc)).toHaveLength(0)
    answer({ response: 2 })
    expect(await closing).toBe(false)
    expect(kept(wc)).toHaveLength(1)
    wc.destroy()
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

describe('who holds the page', () => {
  const ask = (wc: FakeContents, name: string) =>
    wc.handled.get('note:' + name)!({ senderFrame: wc.mainFrame })

  it('names somebody else who is editing it', async () => {
    acquire.mockReset().mockRejectedValue(locked(false))
    const { wc } = await openPage()
    expect(await ask(wc, 'load')).toMatchObject({
      value: { editable: false, holder: { kind: 'other', name: 'Trần Quốc Bảo', since } },
    })
  })

  const refused = async (error: UniworkDocError) => {
    acquire.mockReset().mockResolvedValue({
      lockId: 'l1',
      heartbeatIntervalMs: 60_000,
      ttlMs: 120_000,
    })
    const { wc } = await openPage()
    await ask(wc, 'load')
    save.mockReset().mockRejectedValueOnce(error)
    await ask(wc, 'save')
    return wc
  }

  it('offers the way back after a save refused because the lock was lost', async () => {
    const wc = await refused(
      new UniworkDocError('edit_locked', { serverCode: 'edit_lock_lost', lostReason: 'expired' }),
    )
    expect(wc.sent.filter(([channel]) => channel === 'note:lock').at(-1)).toEqual([
      'note:lock',
      false,
      { kind: 'free', lost: { reason: 'expired', byName: '' } },
    ])
    expect(await ask(wc, 'editHere')).toEqual({ ok: true, value: true })
    wc.destroy()
  })

  it.each([
    [true, { kind: 'self' }],
    [false, { kind: 'other', name: 'Trần Quốc Bảo', since }],
  ])(
    'reads who has the page after a lost lock, without asking for it (%s)',
    async (mine, holder) => {
      getState.mockResolvedValueOnce({
        lock: { holderName: 'Trần Quốc Bảo', since, heldByMe: mine },
        serverTime: since,
      })
      const wc = await refused(
        new UniworkDocError('server_error', {
          serverCode: 'edit_lock_lost',
          lostReason: 'unknown',
        }),
      )
      await vi.waitFor(() =>
        expect(wc.sent.filter(([channel]) => channel === 'note:lock').at(-1)).toEqual([
          'note:lock',
          false,
          holder,
        ]),
      )
      expect(acquire).toHaveBeenCalledTimes(1)
      wc.destroy()
    },
  )

  const lastHolder = (wc: FakeContents) =>
    wc.sent.filter(([channel]) => channel === 'note:lock').at(-1)?.[2]
  const lost = (reason: string) =>
    new UniworkDocError('server_error', {
      serverCode: 'edit_lock_lost',
      lostReason: reason as never,
      byName: 'Lan',
    })

  it('does not call a page free while nobody could be asked who has it', async () => {
    getState.mockRejectedValueOnce(new Error('offline'))
    const shell = fakeHost()
    acquire.mockReset().mockResolvedValue({
      lockId: 'l1',
      heartbeatIntervalMs: 60_000,
      ttlMs: 120_000,
    })
    await openNativeNote(ref, () => 'vi', shell.host)
    const wc = views.at(-1)!.webContents
    await ask(wc, 'load')
    save.mockReset().mockRejectedValueOnce(lost('taken_over'))
    await ask(wc, 'save')
    await new Promise((r) => setTimeout(r, 20))
    expect(lastHolder(wc)).toEqual({
      kind: 'unknown',
      lost: { reason: 'taken_over', byName: 'Lan' },
    })
    // the next wake asks again, and only a read that found no lock says free
    const session = (shell.host.holdLock.mock.calls[0] as unknown[])[1] as { wake(): Promise<void> }
    await session.wake()
    expect(lastHolder(wc)).toEqual({ kind: 'free', lost: { reason: 'taken_over', byName: 'Lan' } })
    wc.destroy()
  })

  it('offers no edit after the access to the page was lost', async () => {
    const wc = await refused(lost('access_lost'))
    await new Promise((r) => setTimeout(r, 20))
    expect(lastHolder(wc)).toEqual({
      kind: 'unknown',
      lost: { reason: 'access_lost', byName: 'Lan' },
    })
    wc.destroy()
  })

  it('follows the name when the page passes from one person to another', async () => {
    acquire.mockReset().mockRejectedValue(locked(false))
    const shell = fakeHost()
    await openNativeNote(ref, () => 'vi', shell.host)
    const wc = views.at(-1)!.webContents
    await ask(wc, 'load')
    getState.mockResolvedValueOnce({
      lock: { holderName: 'Lan', since: '2026-01-02T09:00:00Z', heldByMe: false },
      serverTime: since,
    })
    const session = (shell.host.holdLock.mock.calls[0] as unknown[])[1] as { wake(): Promise<void> }
    await session.wake()
    expect(lastHolder(wc)).toEqual({ kind: 'other', name: 'Lan', since: '2026-01-02T09:00:00Z' })
    wc.destroy()
  })

  it('offers no way back once the permission to edit is gone', async () => {
    const wc = await refused(new UniworkDocError('permission_revoked'))
    expect(wc.sent.filter(([channel]) => channel === 'note:lock').at(-1)).toEqual([
      'note:lock',
      false,
    ])
    expect(await ask(wc, 'editHere')).toMatchObject({ ok: false, error: 'forbidden' })
    wc.destroy()
  })

  it('takes it back from my own other window when asked', async () => {
    // the session asks twice before it believes the other window is real
    acquire.mockReset().mockRejectedValueOnce(locked(true)).mockRejectedValueOnce(locked(true))
    acquire.mockResolvedValue({ lockId: 'l1', heartbeatIntervalMs: 60_000, ttlMs: 120_000 })
    const { wc } = await openPage()
    expect(await ask(wc, 'load')).toMatchObject({ value: { holder: { kind: 'self' } } })
    expect(await ask(wc, 'editHere')).toEqual({ ok: true, value: true })
    expect(acquire).toHaveBeenLastCalledWith(expect.objectContaining({ moveFromSelf: true }))
    wc.destroy()
  })
})

describe('a page renamed in Documents while it is open', () => {
  it('reads the page again and hands it what the server now holds', async () => {
    const { host, wc } = await openPage()
    noteRenamed('page1', 'Tên mới')
    expect(host.retitle).toHaveBeenLastCalledWith(wc.id, 'Tên mới')
    await vi.waitFor(() =>
      expect(wc.sent.find(([channel]) => channel === 'note:renamed')).toEqual([
        'note:renamed',
        { title: 'Kế hoạch', editable: true },
      ]),
    )
    wc.destroy()
  })
})

describe('a save answered "lock lost" for a lock the page has left behind', () => {
  const ask = (wc: FakeContents, name: string) =>
    wc.handled.get('note:' + name)!({ senderFrame: wc.mainFrame })

  it('takes nothing from the lock held now', async () => {
    const tenure = (lockId: string) => ({ lockId, heartbeatIntervalMs: 60_000, ttlMs: 120_000 })
    acquire.mockReset().mockResolvedValueOnce(tenure('l1')).mockResolvedValue(tenure('l2'))
    let answer: (error: unknown) => void = () => {}
    save.mockReset().mockImplementation(() => new Promise((_, reject) => (answer = reject)))
    const { host, wc } = await openPage()
    await ask(wc, 'load')
    const session = (host.holdLock.mock.calls[0] as unknown[])[1] as {
      lockId(): string | null
      release(): Promise<void>
      acquire(): Promise<void>
    }
    const late = ask(wc, 'save')
    await vi.waitFor(() => expect(save).toHaveBeenCalled())
    await session.release()
    await session.acquire()
    expect(session.lockId()).toBe('l2')
    answer(new UniworkDocError('edit_locked', { serverCode: 'edit_lock_lost' }))
    expect(await late).toEqual({ ok: false, error: 'edit_lock_stale' })
    expect(session.lockId()).toBe('l2')
    wc.destroy()
  })
})

describe('who has a page: nobody, then a read that fails, then a good one', () => {
  it('offers the way back only after a read that found no lock', async () => {
    const ask = (wc: FakeContents, name: string) =>
      wc.handled.get('note:' + name)!({ senderFrame: wc.mainFrame })
    const holders = (wc: FakeContents) =>
      wc.sent
        .filter(([channel]) => channel === 'note:lock')
        .map(([, , holder]) => (holder as { kind: string } | null)?.kind)
    acquire
      .mockReset()
      .mockResolvedValue({ lockId: 'l1', heartbeatIntervalMs: 60_000, ttlMs: 120_000 })
    save
      .mockReset()
      .mockRejectedValue(new UniworkDocError('edit_locked', { serverCode: 'edit_lock_lost' }))
    getState.mockReset().mockResolvedValue({ lock: null, serverTime: since })
    const { host, wc } = await openPage()
    await ask(wc, 'load')
    await ask(wc, 'save')
    await vi.waitFor(() => expect(holders(wc).at(-1)).toBe('free'))
    const session = (host.holdLock.mock.calls[0] as unknown[])[1] as { wake(): Promise<void> }
    getState.mockRejectedValue(new UniworkDocError('network_error'))
    await session.wake()
    expect(holders(wc).at(-1)).toBe('unknown')
    const reads = getState.mock.calls.length
    await new Promise((r) => setTimeout(r, 50))
    expect(getState.mock.calls.length).toBe(reads)
    getState.mockResolvedValue({ lock: null, serverTime: since })
    await session.wake()
    expect(holders(wc).at(-1)).toBe('free')
    wc.destroy()
  })
})
