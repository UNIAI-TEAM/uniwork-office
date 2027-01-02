import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// File > Rename in an open deck: the shell keys recents, stars, tabs and project history on the path.
const env = vi.hoisted(() => ({
  dir: '',
  handlers: new Map<string, (...args: never[]) => unknown>(),
  saveDialogPath: '' as string,
  saveDialogOptions: [] as Array<{ defaultPath?: string }>,
  openDialogPath: '' as string,
  openDialogOptions: [] as Array<{ filters?: Array<{ extensions: string[] }> }>,
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => env.dir,
    getName: () => 'slides-test',
    getVersion: () => '0',
    whenReady: () => Promise.resolve(),
  },
  dialog: {
    showSaveDialog: async (...args: unknown[]) => {
      env.saveDialogOptions.push(args.at(-1) as { defaultPath?: string })
      return { canceled: false, filePath: env.saveDialogPath }
    },
    showOpenDialog: async (...args: unknown[]) => {
      env.openDialogOptions.push(args.at(-1) as { filters?: Array<{ extensions: string[] }> })
      return {
        canceled: !env.openDialogPath,
        filePaths: env.openDialogPath ? [env.openDialogPath] : [],
      }
    },
  },
  clipboard: { writeBuffer: () => {} },
  ipcMain: {
    handle: (channel: string, fn: (...args: never[]) => unknown) => env.handlers.set(channel, fn),
    on: () => {},
    removeHandler: () => {},
  },
  BrowserWindow: class {
    static getFocusedWindow() {
      return null
    }
  },
  webContents: { getAllWebContents: () => [], fromId: () => null },
  Menu: { buildFromTemplate: () => ({}), setApplicationMenu: () => {} },
  session: {
    defaultSession: { protocol: { handle: () => {} }, setDisplayMediaRequestHandler: () => {} },
  },
  nativeImage: {},
  shell: {},
  desktopCapturer: { getSources: async () => [] },
  WebContentsView: class {},
}))
vi.mock('../src/main/shaped-metrics', () => ({
  shapedMetricsReady: async () => {},
  refineComplexWidths: async () => {},
  complexScriptOf: () => null,
  initShapedMetrics: () => {},
  gtMeasure: (t: string) => ({ width: t.length * 8 }),
  shapedFamily: () => null,
  shapedMeasure: () => ({ width: 0 }),
}))

import { createBlankPptx, openPptx } from '@genoffice/pptx-engine'
import { registerSlidesIpc, setSlidesFileMovedHook } from '../src/main/slides-main'
import { sessions } from '../src/main/session-state'

const event = { sender: { id: 1 } } as never

beforeAll(() => {
  env.dir = mkdtempSync(join(tmpdir(), 'slides-moved-'))
  registerSlidesIpc()
})

afterAll(() => {
  setSlidesFileMovedHook(null)
  sessions.clear()
  rmSync(env.dir, { recursive: true, force: true })
})

describe('a deck that takes a new name', () => {
  it('tells the shell the old and the new path', async () => {
    const from = join(env.dir, 'before.pptx')
    const to = join(env.dir, 'after.pptx')
    writeFileSync(from, 'deck')
    const opened = await openPptx(await createBlankPptx())
    sessions.set(1, { path: from, fitWidthPx: 1280, undoStack: [], redoStack: [], opened })
    const moved = vi.fn<(oldPath: string, newPath: string) => void>()
    setSlidesFileMovedHook(moved)

    const rename = env.handlers.get('slides:rename-file') as (...args: unknown[]) => unknown
    await expect(rename(event, 'after')).resolves.toEqual({ ok: true, path: to })

    expect(moved).toHaveBeenCalledExactlyOnceWith(from, to)
    expect(existsSync(to)).toBe(true)
    expect(sessions.get(1)?.path).toBe(to)
  })
})
