import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

type IpcHandler = (event: { sender: FakeWebContents }, ...args: unknown[]) => unknown

interface FakeWebContents {
  id: number
  listeners: Map<string, () => void>
  isDestroyed: ReturnType<typeof vi.fn>
  loadFile: ReturnType<typeof vi.fn>
  loadURL: ReturnType<typeof vi.fn>
  on: ReturnType<typeof vi.fn>
  once: ReturnType<typeof vi.fn>
  send: ReturnType<typeof vi.fn>
  setWindowOpenHandler: ReturnType<typeof vi.fn>
}

const handlers = new Map<string, IpcHandler>()
const showSaveDialogWithMemory = vi.fn()
const webContents: FakeWebContents[] = []
let nextWebContentsId = 1

function makeWebContents(): FakeWebContents {
  const listeners = new Map<string, () => void>()
  const contents: FakeWebContents = {
    id: nextWebContentsId++,
    listeners,
    isDestroyed: vi.fn(() => false),
    loadFile: vi.fn(),
    loadURL: vi.fn(),
    on: vi.fn(),
    once: vi.fn((event: string, listener: () => void) => listeners.set(event, listener)),
    send: vi.fn(),
    setWindowOpenHandler: vi.fn(),
  }
  webContents.push(contents)
  return contents
}

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => tmpdir()),
    on: vi.fn(),
    quit: vi.fn(),
    whenReady: vi.fn(() => new Promise(() => {})),
  },
  BrowserWindow: class {
    static fromWebContents() {
      return null
    }
    static getFocusedWindow() {
      return null
    }
  },
  dialog: { showMessageBox: vi.fn() },
  ipcMain: {
    handle: vi.fn((channel: string, handler: IpcHandler) => handlers.set(channel, handler)),
    on: vi.fn((channel: string, handler: IpcHandler) => handlers.set(channel, handler)),
    removeHandler: vi.fn(),
  },
  net: { fetch: vi.fn() },
  protocol: { handle: vi.fn() },
  shell: { openExternal: vi.fn() },
  WebContentsView: class {
    webContents = makeWebContents()
  },
}))

vi.mock('@genoffice/electron-utils', () => ({
  configuredDefaultSaveDir: vi.fn(() => tmpdir()),
  contextMenuLabels: vi.fn(() => ({})),
  installContextMenu: vi.fn(),
  installNavigationGuard: vi.fn(),
  rendererUrl: vi.fn(() => 'genoffice-app://html/index.html'),
  safeExternalUrl: vi.fn(() => null),
  showOpenDialogWithMemory: vi.fn(),
  showSaveDialogWithMemory: (...args: unknown[]) => showSaveDialogWithMemory(...args),
}))

import {
  createHtmlView,
  htmlFileRenamed,
  setHtmlUserSaveHook,
  setUniworkDocumentPolicy,
} from '../src/main/html-main'
import { HTML_CHANNELS } from '../src/shared/ipc'
import type { SaveHtmlRequest, SaveHtmlResult } from '../src/shared/ipc'
import { writeImageIntoOwnedAssets } from '../src/main/asset-lifecycle'

const directories: string[] = []

async function openDocument(): Promise<{ path: string; contents: FakeWebContents }> {
  const directory = await mkdtemp(join(tmpdir(), 'html-uniwork-'))
  directories.push(directory)
  const path = join(directory, 'page.html')
  await writeFile(path, 'old')
  const view = createHtmlView(path)
  await vi.waitFor(() => expect(diskCapture.listeners.has(path)).toBe(true))
  return { path, contents: view.webContents as unknown as FakeWebContents }
}

function save(
  contents: FakeWebContents,
  request: Partial<SaveHtmlRequest>,
): Promise<SaveHtmlResult> {
  const handler = handlers.get(HTML_CHANNELS.save)!
  return handler(
    { sender: contents },
    { text: 'new', imageSources: [], mode: 'save', ...request },
  ) as Promise<SaveHtmlResult>
}

function bindPolicy(path: string, readOnly = false): void {
  setUniworkDocumentPolicy({
    isBound: (p) => p === path,
    isReadOnly: (p) => readOnly && p === path,
  })
}

afterEach(async () => {
  setUniworkDocumentPolicy(null)
  setHtmlUserSaveHook(null)
  showSaveDialogWithMemory.mockReset()
  diskCapture.failWrite = false
  diskCapture.holdWrite = null
  diskCapture.startedWrite = false
  for (const contents of webContents.splice(0)) contents.listeners.get('destroyed')?.()
  diskCapture.listeners.clear()
  await Promise.all(directories.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

const diskCapture = vi.hoisted(() => ({
  listeners: new Map<string, (stats: { mtimeMs: number; size: number; nlink: number }) => void>(),
  failWrite: false,
  holdWrite: null as Promise<void> | null,
  startedWrite: false,
}))

vi.mock('@genoffice/electron-utils/disk-watch', async (importOriginal) => {
  const real = await importOriginal<typeof import('@genoffice/electron-utils/disk-watch')>()
  return {
    ...real,
    createDocumentDiskWatcher: (changed: (path: string) => void) =>
      real.createDocumentDiskWatcher(changed, {
        fs: {
          watchFile: (path, _interval, listener) => {
            diskCapture.listeners.set(path, listener)
          },
          unwatchFile: (path) => {
            diskCapture.listeners.delete(path)
          },
          stat: async (path) => {
            try {
              return await stat(path)
            } catch {
              return null
            }
          },
        },
      }),
  }
})

vi.mock('../src/main/atomic-write', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/main/atomic-write')>()
  return {
    atomicWriteFile: async (path: string, bytes: Buffer) => {
      diskCapture.startedWrite = true
      if (diskCapture.holdWrite) await diskCapture.holdWrite
      if (diskCapture.failWrite && path.endsWith('.html')) throw new Error('Disk write refused')
      await real.atomicWriteFile(path, bytes)
      // A watcher tick during the owner's atomic write must stay quiet.
      diskCapture.listeners.get(path)?.(await stat(path))
    },
  }
})

async function externalEdit(path: string, text = '<p>Written by another editor</p>') {
  await writeFile(path, text)
  diskCapture.listeners.get(path)?.(await stat(path))
}

describe('HTML local-file disk conflict integration', () => {
  it('notifies the owning view and refuses an undecided in-place save', async () => {
    const { path, contents } = await openDocument()
    await externalEdit(path)
    expect(contents.send).toHaveBeenCalledWith(HTML_CHANNELS.fileChangedOnDisk, path)
    await expect(save(contents, { origin: 'auto' })).resolves.toMatchObject({
      ok: false,
      conflict: true,
    })
    expect(await readFile(path, 'utf8')).toBe('<p>Written by another editor</p>')
    await expect(save(contents, { overwrite: true })).resolves.toMatchObject({ ok: true, path })
    expect(await readFile(path, 'utf8')).toBe('new')
  })
  it('does not report its own writes and notices a subsequent external change', async () => {
    const { path, contents } = await openDocument()
    contents.send.mockClear()
    await expect(save(contents, {})).resolves.toMatchObject({ ok: true })
    expect(contents.send).not.toHaveBeenCalledWith(HTML_CHANNELS.fileChangedOnDisk, path)
    await externalEdit(path)
    expect(contents.send).toHaveBeenCalledWith(HTML_CHANNELS.fileChangedOnDisk, path)
  })
  it('keeps a conflict and the old watcher when Save As is cancelled', async () => {
    const { path, contents } = await openDocument()
    await externalEdit(path)
    showSaveDialogWithMemory.mockResolvedValue({ canceled: true })
    await expect(save(contents, { mode: 'saveAs' })).resolves.toEqual({ ok: true, canceled: true })
    expect(diskCapture.listeners.has(path)).toBe(true)
    await expect(save(contents, {})).resolves.toMatchObject({ ok: false, conflict: true })
  })
  it('follows a successful Save As and leaves the externally changed original untouched', async () => {
    const { path, contents } = await openDocument()
    await externalEdit(path)
    const copy = join(path, '..', 'copy.html')
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    await expect(save(contents, { mode: 'saveAs' })).resolves.toMatchObject({
      ok: true,
      path: copy,
    })
    expect(diskCapture.listeners.has(path)).toBe(false)
    expect(diskCapture.listeners.has(copy)).toBe(true)
    expect(await readFile(path, 'utf8')).toBe('<p>Written by another editor</p>')
    await externalEdit(copy)
    await expect(save(contents, {})).resolves.toMatchObject({ ok: false, conflict: true })
  })
  it('keeps watching the original when a Save As write fails', async () => {
    const { path, contents } = await openDocument()
    const copy = join(path, '..', 'copy.html')
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    diskCapture.failWrite = true
    await expect(save(contents, { mode: 'saveAs' })).resolves.toMatchObject({ ok: false })
    expect(diskCapture.listeners.has(path)).toBe(true)
    expect(diskCapture.listeners.has(copy)).toBe(false)
    diskCapture.failWrite = false
    await externalEdit(path)
    await expect(save(contents, {})).resolves.toMatchObject({ ok: false, conflict: true })
  })
  it('still sees an outside edit that landed while a Save As was failing', async () => {
    const { path, contents } = await openDocument()
    const copy = join(path, '..', 'copy.html')
    showSaveDialogWithMemory.mockImplementation(async () => {
      await writeFile(path, '<p>Written by another editor</p>')
      return { canceled: false, filePath: copy }
    })
    diskCapture.failWrite = true
    await expect(save(contents, { mode: 'saveAs' })).resolves.toMatchObject({ ok: false })
    diskCapture.failWrite = false
    await expect(save(contents, {})).resolves.toMatchObject({ ok: false, conflict: true })
    expect(await readFile(path, 'utf8')).toBe('<p>Written by another editor</p>')
  })
  it('follows a rename and releases the watcher with its view', async () => {
    const { path, contents } = await openDocument()
    const renamed = join(path, '..', 'renamed.html')
    await rename(path, renamed)
    htmlFileRenamed(contents as never, path, renamed)
    await vi.waitFor(() => expect(diskCapture.listeners.has(renamed)).toBe(true))
    expect(diskCapture.listeners.has(path)).toBe(false)
    await externalEdit(renamed)
    await expect(save(contents, {})).resolves.toMatchObject({ ok: false, conflict: true })
    contents.listeners.get('destroyed')?.()
    expect(diskCapture.listeners.has(renamed)).toBe(false)
  })
  it('rolls back copied assets after a failed Save As without losing the source asset', async () => {
    const { path, contents } = await openDocument()
    const asset = await writeImageIntoOwnedAssets(
      path,
      'photo.png',
      Buffer.from('ordinary picture bytes'),
    )
    const copyDirectory = join(path, '..', 'copy')
    await mkdir(copyDirectory)
    const copy = join(copyDirectory, 'copy.html')
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    diskCapture.failWrite = true
    await expect(
      save(contents, { mode: 'saveAs', text: `<img src="${asset}">`, imageSources: [asset] }),
    ).resolves.toMatchObject({ ok: false })
    expect(await readFile(join(path, '..', asset), 'utf8')).toBe('ordinary picture bytes')
    expect(
      (await readdir(join(copyDirectory, 'assets'))).filter((name) => name.endsWith('.png')),
    ).toEqual([])
    expect(diskCapture.listeners.has(path)).toBe(true)
    expect(diskCapture.listeners.has(copy)).toBe(false)
  })
  it('does not bypass a local conflict for a differently cased spelling of the same Windows path', async () => {
    if (process.platform !== 'win32') return
    const { path, contents } = await openDocument()
    await externalEdit(path)
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: path.toUpperCase() })
    await expect(save(contents, { mode: 'saveAs' })).resolves.toMatchObject({
      ok: false,
      conflict: true,
    })
    expect(await readFile(path, 'utf8')).toBe('<p>Written by another editor</p>')
  })
  it('does not reattach a watcher when a write finishes after release', async () => {
    const { path, contents } = await openDocument()
    let finish!: () => void
    diskCapture.holdWrite = new Promise<void>((resolve) => {
      finish = resolve
    })
    const pending = save(contents, {})
    await vi.waitFor(() => expect(diskCapture.startedWrite).toBe(true))
    contents.listeners.get('destroyed')?.()
    finish()
    await pending
    expect(diskCapture.listeners.has(path)).toBe(false)
  })
  it('keeps managed copies off the watcher and preserves explicit/autosave permission gates', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'html-managed-'))
    directories.push(directory)
    const path = join(directory, 'managed.html')
    await writeFile(path, 'original')
    bindPolicy(path)
    const view = createHtmlView(path)
    const contents = view.webContents as unknown as FakeWebContents
    expect(diskCapture.listeners.has(path)).toBe(false)
    await externalEdit(path)
    await expect(save(contents, { origin: 'auto', overwrite: true })).resolves.toEqual({
      ok: true,
      canceled: true,
    })
    await expect(save(contents, {})).resolves.toMatchObject({ ok: true })
    expect(diskCapture.listeners.has(path)).toBe(false)
    bindPolicy(path, true)
    await expect(save(contents, { overwrite: true })).resolves.toEqual({ ok: true, canceled: true })
  })
})
