// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

/** a picture address in a file must not send this computer to another one */

const fake = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  schemes: new Map<string, (request: { url: string }) => Promise<Response>>(),
  touched: [] as string[],
}))

const watched = vi.hoisted(() => (actual: Record<string, unknown>, names: string[]) => {
  const spied = { ...actual }
  for (const name of names) {
    const real = actual[name] as (...args: unknown[]) => unknown
    spied[name] = Object.assign(
      vi.fn((...args: unknown[]) => {
        fake.touched.push(String(args[0]))
        return real(...args)
      }),
      real,
    )
  }
  return { ...spied, default: spied }
})

vi.mock('node:fs', async (importOriginal) =>
  watched(await importOriginal(), ['existsSync', 'statSync', 'lstatSync', 'realpathSync']),
)
vi.mock('node:fs/promises', async (importOriginal) =>
  watched(await importOriginal(), ['stat', 'lstat', 'realpath', 'access', 'open', 'readFile']),
)

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => tmpdir()),
    on: vi.fn(),
    once: vi.fn(),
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
    handle: vi.fn((channel: string, handler: never) => fake.handlers.set(channel, handler)),
    on: vi.fn(),
    removeHandler: vi.fn(),
  },
  net: { fetch: vi.fn() },
  protocol: {
    handle: vi.fn((scheme: string, handler: never) => fake.schemes.set(scheme, handler)),
  },
  safeStorage: { isEncryptionAvailable: vi.fn(() => false) },
  shell: { openExternal: vi.fn() },
  webContents: { getAllWebContents: vi.fn(() => []) },
  WebContentsView: class {
    webContents = {
      id: 1,
      isDestroyed: vi.fn(() => false),
      loadFile: vi.fn(),
      loadURL: vi.fn(),
      on: vi.fn(),
      once: vi.fn(),
      send: vi.fn(),
      setWindowOpenHandler: vi.fn(),
    }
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
  showSaveDialogWithMemory: vi.fn(),
}))

import { createMarkdownView } from '../src/main/markdown-main'
import { MARKDOWN_CHANNELS } from '../src/shared/ipc'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

async function openNote(): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'markdown-network-picture-'))
  directories.push(directory)
  await writeFile(join(directory, 'note.md'), 'x')
  createMarkdownView(join(directory, 'note.md'))
  fake.touched.length = 0
}

const toNetwork = () => fake.touched.filter((path) => path.includes('nethost'))

describe('a picture that names another computer', () => {
  it('is refused by md-asset before any file call', async () => {
    await openNote()
    for (const path of [
      '//nethost/share/a.png',
      '%2F%2Fnethost/share/a.png',
      '%5C%5Cnethost%5Cshare%5Ca.png',
      '%5C%2Fnethost/share/a.png',
      '%5C%5C%3F%5CUNC%5Cnethost%5Cshare%5Ca.png',
    ]) {
      const response = await fake.schemes.get('md-asset')!({ url: `md-asset:///${path}` })
      expect(response.status, path).toBe(403)
    }
    expect(toNetwork()).toEqual([])
  })

  it('is not read for the Word export either', async () => {
    await openNote()
    const read = fake.handlers.get(MARKDOWN_CHANNELS.readImage)!
    for (const src of [
      '//nethost/share/a.png',
      '/%5C%5Cnethost/share/a.png',
      '//?/UNC/nethost/share/a.png',
    ]) {
      expect(await read({ sender: { id: 1 } }, src), src).toBeNull()
    }
    expect(toNetwork()).toEqual([])
  })
})
