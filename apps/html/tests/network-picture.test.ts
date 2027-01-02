// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

/** a picture address in a page must not send this computer to another one */

const fake = vi.hoisted(() => ({
  schemes: new Map<string, (request: { url: string; headers: Headers }) => Promise<Response>>(),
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
  ipcMain: { handle: vi.fn(), on: vi.fn(), removeHandler: vi.fn() },
  net: { fetch: vi.fn() },
  protocol: {
    handle: vi.fn((scheme: string, handler: never) => fake.schemes.set(scheme, handler)),
    registerSchemesAsPrivileged: vi.fn(),
  },
  shell: { openExternal: vi.fn() },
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
  rendererUrl: vi.fn(() => 'genoffice-app://html/index.html'),
  safeExternalUrl: vi.fn(() => null),
  showOpenDialogWithMemory: vi.fn(),
  showSaveDialogWithMemory: vi.fn(),
}))

import { createHtmlView } from '../src/main/html-main'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

describe('a picture that names another computer', () => {
  it('is refused by html-asset before any file call', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'html-network-picture-'))
    directories.push(directory)
    await writeFile(join(directory, 'page.html'), '<img src="a.png">')
    createHtmlView(join(directory, 'page.html'))
    fake.touched.length = 0
    for (const path of [
      '/nethost/share/a.png',
      '%2F%2Fnethost/share/a.png',
      '%5C%5Cnethost%5Cshare%5Ca.png',
      '%5C%5C%3F%5CUNC%5Cnethost%5Cshare%5Ca.png',
    ]) {
      const response = await fake.schemes.get('html-asset')!({
        url: `html-asset://local/${path}`,
        headers: new Headers(),
      })
      expect(response.status, path).toBe(403)
    }
    expect(fake.touched.filter((path) => path.includes('nethost'))).toEqual([])
  })
})
