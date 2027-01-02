import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { app } from 'electron'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

type IpcHandler = (event: { sender: FakeWebContents }, ...args: unknown[]) => unknown

interface FakeWebContents {
  id: number
  listeners: Map<string, () => void>
  isDestroyed: ReturnType<typeof vi.fn>
  loadFile: ReturnType<typeof vi.fn>
  loadURL: ReturnType<typeof vi.fn>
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
  rendererUrl: vi.fn(() => 'genoffice-app://markdown/index.html'),
  safeExternalUrl: vi.fn(() => null),
  showOpenDialogWithMemory: vi.fn(),
  showSaveDialogWithMemory: (...args: unknown[]) => showSaveDialogWithMemory(...args),
}))

import {
  createMarkdownView,
  markdownSaveToPath,
  requestMarkdownSave,
  setMarkdownUserSaveHook,
  setUniworkDocumentPolicy,
} from '../src/main/markdown-main'
import { writeImageIntoOwnedAssets } from '../src/main/asset-lifecycle'
import { MARKDOWN_CHANNELS } from '../src/shared/ipc'
import type { SaveMarkdownRequest, SaveMarkdownResult } from '../src/shared/ipc'

const directories: string[] = []

async function openDocument(): Promise<{ path: string; contents: FakeWebContents }> {
  const directory = await mkdtemp(join(tmpdir(), 'markdown-uniwork-'))
  directories.push(directory)
  const path = join(directory, 'note.md')
  await writeFile(path, 'old')
  const view = createMarkdownView(path)
  return { path, contents: view.webContents as unknown as FakeWebContents }
}

function save(
  contents: FakeWebContents,
  request: Partial<SaveMarkdownRequest>,
): Promise<SaveMarkdownResult> {
  const handler = handlers.get(MARKDOWN_CHANNELS.save)!
  return handler(
    { sender: contents },
    { text: 'new', imageSources: [], mode: 'save', ...request },
  ) as Promise<SaveMarkdownResult>
}

function bindPolicy(path: string, readOnly = false): void {
  setUniworkDocumentPolicy({
    isBound: (p) => p === path,
    isReadOnly: (p) => readOnly && p === path,
  })
}

afterEach(async () => {
  setUniworkDocumentPolicy(null)
  setMarkdownUserSaveHook(null)
  showSaveDialogWithMemory.mockReset()
  for (const contents of webContents.splice(0)) contents.listeners.get('destroyed')?.()
  await Promise.all(directories.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

describe('markdown UniWork user-save hook', () => {
  it('fires once for an explicit Save that rewrote the same file', async () => {
    const { path, contents } = await openDocument()
    const hook = vi.fn()
    setMarkdownUserSaveHook(hook)
    await expect(save(contents, {})).resolves.toMatchObject({ ok: true, path })
    expect(await readFile(path, 'utf8')).toBe('new')
    expect(hook).toHaveBeenCalledTimes(1)
    expect(hook).toHaveBeenCalledWith(path)
  })

  it('does not fire for an AutoSave of a plain local file, which still writes', async () => {
    const { path, contents } = await openDocument()
    const hook = vi.fn()
    setMarkdownUserSaveHook(hook)
    await expect(save(contents, { origin: 'auto' })).resolves.toMatchObject({ ok: true, path })
    expect(await readFile(path, 'utf8')).toBe('new')
    expect(hook).not.toHaveBeenCalled()
  })

  it('does not fire for Save As to another path', async () => {
    const { path, contents } = await openDocument()
    const copy = join(path, '..', 'copy.md')
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    const hook = vi.fn()
    setMarkdownUserSaveHook(hook)
    await expect(save(contents, { mode: 'saveAs' })).resolves.toMatchObject({
      ok: true,
      path: copy,
    })
    expect(hook).not.toHaveBeenCalled()
  })

  it('fires once for a Save As that picks the open file itself', async () => {
    const { path, contents } = await openDocument()
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: path })
    const hook = vi.fn()
    setMarkdownUserSaveHook(hook)
    await expect(save(contents, { mode: 'saveAs' })).resolves.toMatchObject({ ok: true, path })
    expect(await readFile(path, 'utf8')).toBe('new')
    expect(hook).toHaveBeenCalledTimes(1)
    expect(hook).toHaveBeenCalledWith(path)
  })

  it('does not fire for an agent save-to-path', async () => {
    const { path, contents } = await openDocument()
    const hook = vi.fn()
    setMarkdownUserSaveHook(hook)
    const done = markdownSaveToPath(contents as never, path)
    const id = contents.send.mock.lastCall![2] as number
    const res = await save(contents, { nativeSaveId: id })
    expect(res).toMatchObject({ ok: true, path })
    handlers.get(MARKDOWN_CHANNELS.saveRequestAck)!(
      { sender: contents },
      res.ok && !('canceled' in res),
      id,
    )
    await expect(done).resolves.toBeUndefined()
    expect(await readFile(path, 'utf8')).toBe('new')
    expect(hook).not.toHaveBeenCalled()
  })
})

describe('markdown bound and view-only UniWork copies', () => {
  it('AutoSave never writes a bound copy', async () => {
    const { path, contents } = await openDocument()
    bindPolicy(path)
    const hook = vi.fn()
    setMarkdownUserSaveHook(hook)
    await expect(save(contents, { origin: 'auto' })).resolves.toEqual({ ok: true, canceled: true })
    expect(await readFile(path, 'utf8')).toBe('old')
    expect(hook).not.toHaveBeenCalled()
  })

  it('an explicit Save of a clean bound copy still asks the renderer to write', async () => {
    const { path, contents } = await openDocument()
    void requestMarkdownSave(contents as never, 'save')
    expect(contents.send).not.toHaveBeenCalled()
    bindPolicy(path)
    void requestMarkdownSave(contents as never, 'save')
    expect(contents.send).toHaveBeenCalledWith(
      MARKDOWN_CHANNELS.saveRequest,
      'save',
      expect.any(Number),
    )
  })

  it('refuses to write a view-only copy and does not fire the hook', async () => {
    const { path, contents } = await openDocument()
    bindPolicy(path, true)
    const hook = vi.fn()
    setMarkdownUserSaveHook(hook)
    // an in-place Save ends quietly (the renderer leaves the decision to main)
    await expect(save(contents, {})).resolves.toEqual({ ok: true, canceled: true })
    expect(await readFile(path, 'utf8')).toBe('old')
    // picking the view-only file itself in Save As is refused with a reason
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: path })
    await expect(save(contents, { mode: 'saveAs' })).resolves.toMatchObject({ ok: false })
    expect(await readFile(path, 'utf8')).toBe('old')
    expect(hook).not.toHaveBeenCalled()
  })

  it('still lets Save As make a plain local copy of a view-only document', async () => {
    const { path, contents } = await openDocument()
    bindPolicy(path, true)
    const copy = join(path, '..', 'copy.md')
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    await expect(save(contents, { mode: 'saveAs' })).resolves.toMatchObject({
      ok: true,
      path: copy,
    })
    expect(await readFile(copy, 'utf8')).toBe('new')
    expect(await readFile(path, 'utf8')).toBe('old')
  })

  it('reports bound and view-only state to the renderer for its own document', async () => {
    const { path, contents } = await openDocument()
    const state = handlers.get(MARKDOWN_CHANNELS.uniworkState)!
    expect(state({ sender: contents })).toEqual({ bound: false, readOnly: false })
    bindPolicy(path, true)
    expect(state({ sender: contents })).toEqual({ bound: true, readOnly: true })
  })

  it('every Save of a bound copy (toolbar, menu, Ctrl+S) writes in place with no dialog and reports a user save', async () => {
    const { path, contents } = await openDocument()
    bindPolicy(path)
    const hook = vi.fn()
    setMarkdownUserSaveHook(hook)
    await expect(save(contents, {})).resolves.toMatchObject({ ok: true, path })
    expect(showSaveDialogWithMemory).not.toHaveBeenCalled()
    expect(await readFile(path, 'utf8')).toBe('new')
    expect(hook).toHaveBeenCalledWith(path)
    // the shell's File > Save / Ctrl+S accelerator asks the renderer for a plain Save
    void requestMarkdownSave(contents as never, 'save')
    expect(contents.send).toHaveBeenLastCalledWith(
      MARKDOWN_CHANNELS.saveRequest,
      'save',
      expect.any(Number),
    )
  })

  it('Save As of a bound copy starts from the file name, not the hidden working-copy folder', async () => {
    const { path, contents } = await openDocument()
    bindPolicy(path)
    showSaveDialogWithMemory.mockResolvedValue({ canceled: true })
    await expect(save(contents, { mode: 'saveAs' })).resolves.toMatchObject({ canceled: true })
    expect(showSaveDialogWithMemory.mock.calls[0]?.[2]).toMatchObject({ defaultPath: 'note.md' })
  })

  it('Save As of a plain local file still starts next to it', async () => {
    const { path, contents } = await openDocument()
    showSaveDialogWithMemory.mockResolvedValue({ canceled: true })
    await save(contents, { mode: 'saveAs' })
    expect(showSaveDialogWithMemory.mock.calls[0]?.[2]).toMatchObject({ defaultPath: path })
  })

  it('capture origin writes a bound editable copy without firing the user-save hook, and refuses read-only', async () => {
    const { uniworkSaveDecision } = await import('../src/main/uniwork-policy')
    const { path, contents } = await openDocument()
    const hook = vi.fn()
    setMarkdownUserSaveHook(hook)
    const captureSaved = vi.fn()
    setUniworkDocumentPolicy({
      isBound: (p) => p === path,
      isReadOnly: () => false,
      consumeCapture: (p) => p === path,
      captureSaved,
    })
    expect(
      uniworkSaveDecision({
        origin: 'capture',
        mode: 'save',
        currentPath: path,
        targetPath: path,
        mcp: false,
      }),
    ).toEqual({ write: true, fireHook: false, captured: true })
    await expect(save(contents, {})).resolves.toMatchObject({ ok: true, path })
    expect(await readFile(path, 'utf8')).toBe('new')
    expect(hook).not.toHaveBeenCalled()
    expect(captureSaved).toHaveBeenCalledExactlyOnceWith(path, false)

    bindPolicy(path, true)
    expect(
      uniworkSaveDecision({
        origin: 'capture',
        mode: 'save',
        currentPath: path,
        targetPath: path,
        mcp: false,
      }),
    ).toEqual({ write: false, fireHook: false })
  })
})

it('can retry Convert and open after the cache directory becomes available', async () => {
  const { path, contents } = await openDocument()
  const root = dirname(path)
  const cacheRoot = join(root, 'markdown-conversions')
  const userData = vi.mocked(app.getPath).mockReturnValue(root)
  const convert = () =>
    handlers.get(MARKDOWN_CHANNELS.exportDocx)!(
      { sender: contents },
      {
        mode: 'openInDocs',
        suggestedName: 'Notes',
        base64: Buffer.from('fixture bytes').toString('base64'),
      },
    ) as Promise<{ ok: boolean; path?: string }>
  try {
    await writeFile(cacheRoot, 'occupied')
    expect((await convert()).ok).toBe(false)
    await rm(cacheRoot)
    const result = await convert()
    expect(result.ok).toBe(true)
    expect(await readFile(result.path!, 'utf8')).toBe('fixture bytes')
    expect(await readFile(path, 'utf8')).toBe('old')
  } finally {
    userData.mockReturnValue(tmpdir())
  }
})

describe('markdown save picture cleanup', () => {
  it.each([
    ['a reference definition', '![pic][a]\n\n[a]: assets/a.png\n'],
    ['a wiki embed', '![[assets/a.png]]\n'],
    ['a link', '[open](assets/a.png)\n'],
  ])('keeps an inserted picture that is only named in %s', async (_form, text) => {
    const { path, contents } = await openDocument()
    const picture = await writeImageIntoOwnedAssets(path, 'a.png', Buffer.from('picture'))
    expect(await save(contents, { text })).toMatchObject({ ok: true })
    expect(existsSync(join(dirname(path), picture))).toBe(true)
    // the same form in a neighbouring note protects the file too
    await writeFile(join(dirname(path), 'other.md'), text)
    expect(await save(contents, { text: 'No picture\n' })).toMatchObject({ ok: true })
    expect(existsSync(join(dirname(path), picture))).toBe(true)
    await rm(join(dirname(path), 'other.md'))
    expect(await save(contents, { text: 'Still none\n' })).toMatchObject({ ok: true })
    expect(existsSync(join(dirname(path), picture))).toBe(false)
  })
})

describe('markdown Save As with pictures it cannot rewrite', () => {
  it.each([
    ['a reference definition', '![pic][a]\n\n[a]: assets/a.png\n'],
    ['a wiki embed', '![[assets/a.png]]\n'],
    ['a link', '[open](assets/a.png)\n'],
  ])('carries an inserted picture that is only named in %s', async (_form, text) => {
    const { path, contents } = await openDocument()
    const picture = await writeImageIntoOwnedAssets(path, 'a.png', Buffer.from('picture'))
    const copy = join(dirname(path), 'elsewhere', 'copy.md')
    await mkdir(dirname(copy))
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    expect(await save(contents, { mode: 'saveAs', text })).toMatchObject({ ok: true })
    expect(await readFile(copy, 'utf8')).toBe(text)
    expect(await readFile(join(dirname(copy), picture), 'utf8')).toBe('picture')
  })

  it.each([
    ['link', '[open](assets/a.png)\n'],
    ['wiki embed', '![[a.png]]\n'],
  ])('refuses a copy whose %s would show another picture of that name', async (_form, text) => {
    const { path, contents } = await openDocument()
    const picture = await writeImageIntoOwnedAssets(path, 'a.png', Buffer.from('picture'))
    const copy = join(dirname(path), 'elsewhere', 'copy.md')
    await mkdir(join(dirname(copy), 'assets'), { recursive: true })
    await writeFile(join(dirname(copy), picture), 'someone else')
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    expect(await save(contents, { mode: 'saveAs', text })).toMatchObject({ ok: false })
    expect(existsSync(copy)).toBe(false)
    expect(await readFile(join(dirname(copy), picture), 'utf8')).toBe('someone else')
    expect(await readFile(join(dirname(path), picture), 'utf8')).toBe('picture')
  })
})

describe('markdown Word export pictures and UniWork working copies', () => {
  const read = (contents: FakeWebContents, src: string) =>
    handlers.get(MARKDOWN_CHANNELS.readImage)!({ sender: contents }, src) as Promise<unknown>

  it.each([
    ['revoked', true],
    ['still open for editing', false],
  ])('a local note does not read a picture out of a working copy %s', async (_case, locked) => {
    const copy = await openDocument()
    const note = await openDocument()
    const picture = join(dirname(copy.path), 'figure.png')
    await writeFile(picture, 'png-bytes')
    await writeFile(join(dirname(note.path), 'own.png'), 'own-bytes')
    setUniworkDocumentPolicy({
      isBound: (p) => p === copy.path,
      isReadOnly: () => false,
      isLocked: (p) => locked && p === copy.path,
    })
    await expect(read(note.contents, picture)).resolves.toBeNull()
    // its own picture still goes into the export
    await expect(read(note.contents, 'own.png')).resolves.toMatchObject({ mime: 'image/png' })
  })

  it('a local note still reads a picture beside another local note', async () => {
    const other = await openDocument()
    const note = await openDocument()
    const picture = join(dirname(other.path), 'figure.png')
    await writeFile(picture, 'png-bytes')
    await expect(read(note.contents, picture)).resolves.toMatchObject({ mime: 'image/png' })
  })
})
