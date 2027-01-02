// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

/** both print pages are local files: a picture on another computer is refused while they load */

type Listener = (details: object, respond: (answer: { cancel: boolean }) => void) => void

const fake = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
  listener: undefined as Listener | undefined,
  refused: [] as boolean[],
  target: '',
  ask: () => {
    fake.listener?.({ url: 'file://nethost/share/a.png', webContentsId: 7 }, (answer) =>
      fake.refused.push(answer.cancel),
    )
  },
}))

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
    webContents = {
      id: 7,
      session: {
        webRequest: {
          onBeforeRequest: (_filter: unknown, listener: Listener) => (fake.listener = listener),
        },
      },
      printToPDF: async () => Buffer.from('%PDF'),
    }
    loadFile = async () => fake.ask()
    destroy = () => {}
  },
  dialog: { showMessageBox: vi.fn() },
  ipcMain: {
    handle: vi.fn((channel: string, handler: never) => fake.handlers.set(channel, handler)),
    on: vi.fn(),
    removeHandler: vi.fn(),
  },
  net: { fetch: vi.fn() },
  protocol: { handle: vi.fn(), registerSchemesAsPrivileged: vi.fn() },
  shell: { openExternal: vi.fn(), openPath: vi.fn() },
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
  isHeadlessMode: vi.fn(() => false),
  isHiddenExport: vi.fn(() => true),
  safeExternalUrl: vi.fn(() => null),
  showOpenDialogWithMemory: vi.fn(),
  showSaveDialogWithMemory: vi.fn(async () => ({ canceled: false, filePath: fake.target })),
  printHtmlDocument: vi.fn(async () => {
    fake.ask()
    return { ok: true }
  }),
}))

import { createHtmlView } from '../src/main/html-main'
import { HTML_CHANNELS } from '../src/shared/ipc'

const directories: string[] = []
afterAll(async () => {
  await Promise.all(directories.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

async function openPage(): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'html-print-network-'))
  directories.push(directory)
  fake.target = join(directory, 'out.pdf')
  await writeFile(join(directory, 'page.html'), '<p>x</p>')
  createHtmlView(join(directory, 'page.html'))
  fake.refused.length = 0
}

const invoke = (channel: string) =>
  fake.handlers.get(channel)!({ sender: { id: 1 } }, { html: '<p>x</p>' })

describe('the HTML print windows', () => {
  it('refuse another computer while Export as PDF loads the page', async () => {
    await openPage()
    expect(await invoke(HTML_CHANNELS.exportPdf)).toMatchObject({ ok: true })
    expect(fake.refused).toEqual([true])
  })

  it('refuse it for Print too', async () => {
    await openPage()
    expect(await invoke(HTML_CHANNELS.printHtml)).toMatchObject({ ok: true })
    expect(fake.refused).toEqual([true])
  })
})
