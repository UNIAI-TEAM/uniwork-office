import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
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
  htmlSaveToPath,
  requestHtmlSave,
  setHtmlUserSaveHook,
  setUniworkDocumentPolicy,
} from '../src/main/html-main'
import { writeImageIntoOwnedAssets } from '../src/main/asset-lifecycle'
import { HTML_CHANNELS } from '../src/shared/ipc'
import type { SaveHtmlRequest, SaveHtmlResult } from '../src/shared/ipc'

const directories: string[] = []

async function openDocument(): Promise<{ path: string; contents: FakeWebContents }> {
  const directory = await mkdtemp(join(tmpdir(), 'html-uniwork-'))
  directories.push(directory)
  const path = join(directory, 'page.html')
  await writeFile(path, 'old')
  const view = createHtmlView(path)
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
  for (const contents of webContents.splice(0)) contents.listeners.get('destroyed')?.()
  await Promise.all(directories.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

describe('html UniWork user-save hook', () => {
  it('fires once for an explicit Save that rewrote the same file', async () => {
    const { path, contents } = await openDocument()
    const hook = vi.fn()
    setHtmlUserSaveHook(hook)
    await expect(save(contents, {})).resolves.toMatchObject({ ok: true, path })
    expect(await readFile(path, 'utf8')).toBe('new')
    expect(hook).toHaveBeenCalledTimes(1)
    expect(hook).toHaveBeenCalledWith(path)
  })

  it('does not fire for an AutoSave of a plain local file, which still writes', async () => {
    const { path, contents } = await openDocument()
    const hook = vi.fn()
    setHtmlUserSaveHook(hook)
    await expect(save(contents, { origin: 'auto' })).resolves.toMatchObject({ ok: true, path })
    expect(await readFile(path, 'utf8')).toBe('new')
    expect(hook).not.toHaveBeenCalled()
  })

  it('does not fire for Save As to another path', async () => {
    const { path, contents } = await openDocument()
    const copy = join(path, '..', 'copy.html')
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    const hook = vi.fn()
    setHtmlUserSaveHook(hook)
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
    setHtmlUserSaveHook(hook)
    await expect(save(contents, { mode: 'saveAs' })).resolves.toMatchObject({ ok: true, path })
    expect(await readFile(path, 'utf8')).toBe('new')
    expect(hook).toHaveBeenCalledTimes(1)
    expect(hook).toHaveBeenCalledWith(path)
  })

  it('does not fire for an agent save-to-path', async () => {
    const { path, contents } = await openDocument()
    const hook = vi.fn()
    setHtmlUserSaveHook(hook)
    const done = htmlSaveToPath(contents as never, path)
    const id = contents.send.mock.lastCall![2] as number
    const res = await save(contents, { nativeSaveId: id })
    expect(res).toMatchObject({ ok: true, path })
    handlers.get(HTML_CHANNELS.saveRequestAck)!(
      { sender: contents },
      res.ok && !('canceled' in res),
      id,
    )
    await expect(done).resolves.toBeUndefined()
    expect(await readFile(path, 'utf8')).toBe('new')
    expect(hook).not.toHaveBeenCalled()
  })
})

describe('html bound and view-only UniWork copies', () => {
  it('AutoSave never writes a bound copy', async () => {
    const { path, contents } = await openDocument()
    bindPolicy(path)
    const hook = vi.fn()
    setHtmlUserSaveHook(hook)
    await expect(save(contents, { origin: 'auto' })).resolves.toEqual({ ok: true, canceled: true })
    expect(await readFile(path, 'utf8')).toBe('old')
    expect(hook).not.toHaveBeenCalled()
  })

  it('an explicit Save of a clean bound copy still asks the renderer to write', async () => {
    const { path, contents } = await openDocument()
    void requestHtmlSave(contents as never, 'save')
    expect(contents.send).not.toHaveBeenCalled()
    bindPolicy(path)
    void requestHtmlSave(contents as never, 'save')
    expect(contents.send).toHaveBeenCalledWith(
      HTML_CHANNELS.saveRequest,
      'save',
      expect.any(Number),
    )
  })

  it('refuses to write a view-only copy and does not fire the hook', async () => {
    const { path, contents } = await openDocument()
    bindPolicy(path, true)
    const hook = vi.fn()
    setHtmlUserSaveHook(hook)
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
    const copy = join(path, '..', 'copy.html')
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
    const state = handlers.get(HTML_CHANNELS.uniworkState)!
    expect(state({ sender: contents })).toEqual({ bound: false, readOnly: false })
    bindPolicy(path, true)
    expect(state({ sender: contents })).toEqual({ bound: true, readOnly: true })
  })

  it('capture origin writes a bound editable copy without firing the user-save hook, and refuses read-only', async () => {
    const { uniworkSaveDecision } = await import('../src/main/uniwork-policy')
    const { path, contents } = await openDocument()
    const hook = vi.fn()
    setHtmlUserSaveHook(hook)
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

describe('html save picture cleanup', () => {
  it.each([
    ['a commented-out CSS rule', '<style>/* .a{background:url(assets/a.png)} */</style>'],
    ['a noscript fallback', '<noscript><img src="assets/a.png"></noscript>'],
    ['a script string', `<script>const s=['<img src="assets/a.png">']</script>`],
    ['a frame document', '<iframe srcdoc="<img src=&quot;assets/a.png&quot;>"></iframe>'],
    ['a lazy-load attribute', '<img data-src="assets/a.png">'],
    ['a srcset', '<picture><source srcset="assets/a.png 2x"></picture>'],
    ['a video poster', '<video poster="assets/a.png"></video>'],
    ['an SVG image', '<svg><image href="assets/a.png"/></svg>'],
    ['a link', '<a href="assets/a.png">open</a>'],
    ['an escaped address', '<a href="assets&#47;%61.png">open</a>'],
    ['an address with a named character', '<a href="assets/a&period;png">open</a>'],
    ['an address with a named slash', '<a href="assets&sol;a&period;png">open</a>'],
  ])('keeps an inserted picture that is only named in %s', async (_form, text) => {
    const { path, contents } = await openDocument()
    const picture = await writeImageIntoOwnedAssets(path, 'a.png', Buffer.from('picture'))
    expect(await save(contents, { text })).toMatchObject({ ok: true })
    expect(existsSync(join(dirname(path), picture))).toBe(true)
  })

  it('keeps a picture whose name looks like an HTML character name', async () => {
    const { path, contents } = await openDocument()
    const picture = await writeImageIntoOwnedAssets(path, 'a&copycat.png', Buffer.from('picture'))
    const text = '<a href="assets/a&copycat&period;png">open</a>'
    expect(await save(contents, { text })).toMatchObject({ ok: true })
    expect(existsSync(join(dirname(path), picture))).toBe(true)
  })

  it('keeps a picture that only a sibling page links to, and removes an unused one', async () => {
    const { path, contents } = await openDocument()
    const linked = await writeImageIntoOwnedAssets(path, 'linked.png', Buffer.from('linked'))
    const unused = await writeImageIntoOwnedAssets(path, 'unused.png', Buffer.from('unused'))
    await writeFile(join(dirname(path), 'other.html'), `<a href="${linked}">open</a>`)
    expect(await save(contents, { text: '<p>No picture</p>' })).toMatchObject({ ok: true })
    expect(existsSync(join(dirname(path), linked))).toBe(true)
    expect(existsSync(join(dirname(path), unused))).toBe(false)
  })
})

describe('html Save As with pictures it cannot rewrite', () => {
  it.each([
    ['a srcset', '<picture><source srcset="assets/a.png 2x"></picture>'],
    ['a video poster', '<video poster="assets/a.png"></video>'],
    ['a script string', `<script>const s=['<img src="assets/a.png">']</script>`],
    ['a link', '<a href="assets/a.png">open</a>'],
  ])('carries an inserted picture that is only named in %s', async (_form, text) => {
    const { path, contents } = await openDocument()
    const picture = await writeImageIntoOwnedAssets(path, 'a.png', Buffer.from('picture'))
    const copy = join(dirname(path), 'elsewhere', 'copy.html')
    await mkdir(dirname(copy))
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    expect(await save(contents, { mode: 'saveAs', text })).toMatchObject({ ok: true })
    expect(await readFile(copy, 'utf8')).toBe(text)
    expect(await readFile(join(dirname(copy), picture), 'utf8')).toBe('picture')
  })

  it.each([
    ['a link', '<a href="assets/a.png">open</a>'],
    ['an image with a srcset', '<img src="assets/a.png" srcset="assets/a.png 2x">'],
    ['a longer address', '<img src="assets/a.png" srcset="assets/./a.png 2x">'],
  ])('refuses a copy whose %s would show another picture of that name', async (_form, text) => {
    const { path, contents } = await openDocument()
    const picture = await writeImageIntoOwnedAssets(path, 'a.png', Buffer.from('picture'))
    const copy = join(dirname(path), 'elsewhere', 'copy.html')
    await mkdir(join(dirname(copy), 'assets'), { recursive: true })
    await writeFile(join(dirname(copy), picture), 'someone else')
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    expect(await save(contents, { mode: 'saveAs', text })).toMatchObject({ ok: false })
    expect(existsSync(copy)).toBe(false)
    expect(await readdir(join(dirname(copy), 'assets'))).toEqual(['a.png'])
    expect(await readFile(join(dirname(copy), picture), 'utf8')).toBe('someone else')
    expect(await readFile(join(dirname(path), picture), 'utf8')).toBe('picture')
  })

  it('keeps the original when the text only speaks of a name the new folder uses', async () => {
    const { path, contents } = await openDocument()
    const picture = await writeImageIntoOwnedAssets(path, 'a.png', Buffer.from('picture'))
    const copy = join(dirname(path), 'elsewhere', 'copy.html')
    await mkdir(join(dirname(copy), 'assets'), { recursive: true })
    await writeFile(join(dirname(copy), picture), 'someone else')
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    const text = '<p>See a.png</p>'
    expect(await save(contents, { mode: 'saveAs', text })).toMatchObject({ ok: true })
    expect(await readFile(join(dirname(path), picture), 'utf8')).toBe('picture')
  })

  it('takes along only the pictures the page names', async () => {
    const { path, contents } = await openDocument()
    await writeImageIntoOwnedAssets(path, 'a.png', Buffer.from('picture'))
    await writeImageIntoOwnedAssets(path, 'data.png', Buffer.from('chart'))
    await writeImageIntoOwnedAssets(path, 'private.png', Buffer.from('another page'))
    const copy = join(dirname(path), 'elsewhere', 'copy.html')
    await mkdir(dirname(copy))
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    const text = '<a href="assets/data&period;png">open</a>'
    expect(await save(contents, { mode: 'saveAs', text })).toMatchObject({ ok: true })
    const names = await readdir(join(dirname(copy), 'assets'))
    expect(names.filter((name) => name.endsWith('.png'))).toEqual(['data.png'])
  })

  it.each([
    ['a script picture', `<script>const s='<img src="assets/late.png">'</script>`],
    ['a script background', `<script>s.background='url(assets/late.png)'</script>`],
    ['a srcset', '<img srcset="assets/late.png 2x">'],
    ['a picture without a file type', `<script>const s='<img src="assets/late">'</script>`],
  ])('carries %s of a page that was made elsewhere', async (_form, text) => {
    const { path, contents } = await openDocument()
    const name = text.includes('late.png') ? 'late.png' : 'late'
    await mkdir(join(dirname(path), 'assets'))
    await writeFile(join(dirname(path), 'assets', name), 'late')
    const copy = join(dirname(path), 'elsewhere', 'copy.html')
    await mkdir(dirname(copy))
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    expect(await save(contents, { mode: 'saveAs', text })).toMatchObject({ ok: true })
    expect(await readFile(join(dirname(copy), 'assets', name), 'utf8')).toBe('late')
  })

  it('leaves a picture alone that only shares its name with one on another site', async () => {
    const { path, contents } = await openDocument()
    await mkdir(join(dirname(path), 'assets'))
    await writeFile(join(dirname(path), 'assets', 'logo.png'), 'another page')
    const copy = join(dirname(path), 'elsewhere', 'copy.html')
    await mkdir(join(dirname(copy), 'assets'), { recursive: true })
    await writeFile(join(dirname(copy), 'assets', 'logo.png'), 'someone else')
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    const text = '<img src="https://cdn.example/assets/logo.png">'
    expect(await save(contents, { mode: 'saveAs', text })).toMatchObject({ ok: true })
    expect(await readFile(join(dirname(copy), 'assets', 'logo.png'), 'utf8')).toBe('someone else')
  })

  it('renames a picture to a free name even when the page folder uses that name too', async () => {
    const { path, contents } = await openDocument()
    const from = join(dirname(path), 'assets')
    await mkdir(from)
    await writeFile(join(from, 'logo.png'), 'logo')
    await writeFile(join(from, 'logo-1.png'), 'second logo')
    const copy = join(dirname(path), 'elsewhere', 'copy.html')
    const to = join(dirname(copy), 'assets')
    await mkdir(to, { recursive: true })
    await writeFile(join(to, 'logo.png'), 'someone else')
    showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
    const text = '<img src="assets/logo.png"><img src="assets/logo-1.png">'
    expect(await save(contents, { mode: 'saveAs', text })).toMatchObject({ ok: true })
    const shown = [...(await readFile(copy, 'utf8')).matchAll(/src="([^"]+)"/g)].map((m) => m[1]!)
    const pictures = shown.map((source) => readFile(join(dirname(copy), source), 'utf8'))
    expect(await Promise.all(pictures)).toEqual(['logo', 'second logo'])
  })

  it('does not follow a picture that was replaced by a link out of the folder', async ({
    skip,
  }) => {
    const { path, contents } = await openDocument()
    const picture = await writeImageIntoOwnedAssets(path, 'a.png', Buffer.from('picture'))
    const outside = await mkdtemp(join(tmpdir(), 'uniwork-html-outside-'))
    try {
      await writeFile(join(outside, 'secret.png'), 'secret')
      await rm(join(dirname(path), picture))
      try {
        await symlink(join(outside, 'secret.png'), join(dirname(path), picture))
      } catch {
        skip('Windows without the right to make links')
      }
      const copy = join(dirname(path), 'elsewhere', 'copy.html')
      await mkdir(dirname(copy))
      showSaveDialogWithMemory.mockResolvedValue({ canceled: false, filePath: copy })
      const text = '<a href="assets/a.png">open</a>'
      expect(await save(contents, { mode: 'saveAs', text })).toMatchObject({ ok: true })
      expect(existsSync(join(dirname(copy), picture))).toBe(false)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })
})
