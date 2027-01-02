// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PDF_CHANNELS, type SavePdfRequest } from '../src/shared/ipc'
import { DEFAULT_PRINT_LAYOUT } from '../src/shared/print-layout'

type Handler = (event: { sender: FakeContents }, ...args: any[]) => any
const handlers = new Map<string, Handler>()
let lastContents: FakeContents
let nextId = 300
class FakeContents {
  id = ++nextId
  listeners = new Map<string, (() => void)[]>()
  once = (event: string, fn: () => void) =>
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn])
  on = this.once
  destroy = () => {
    this.destroyed = true
    for (const fn of this.listeners.get('destroyed') ?? []) fn()
    this.listeners.clear()
  }
  destroyed = false
  setWindowOpenHandler = vi.fn()
  loadURL = vi.fn()
  loadFile = vi.fn()
  isDestroyed = () => this.destroyed
  send = vi.fn()
}
vi.mock('electron', () => ({
  app: { on: vi.fn(), whenReady: () => new Promise(() => {}), getPath: () => tmpdir() },
  dialog: {},
  shell: {},
  BrowserWindow: { fromWebContents: () => null },
  WebContentsView: class {
    webContents = (lastContents = new FakeContents())
  },
  ipcMain: {
    handle: (channel: string, fn: Handler) => handlers.set(channel, fn),
    on: (channel: string, fn: Handler) => handlers.set(channel, fn),
    removeHandler: vi.fn(),
  },
}))
/** holds a layout until the test lets it go on */
let gate: Promise<void> | null = null
const layouts = vi.fn()
vi.mock('../src/main/print-imposition', async (original) => {
  const real = await original<typeof import('../src/main/print-imposition')>()
  return {
    ...real,
    imposePrintPdf: async (...args: Parameters<typeof real.imposePrintPdf>) => {
      layouts(args[1])
      await gate
      return real.imposePrintPdf(...args)
    },
    // a preview of the file as it stands reads it by ranges (F16)
    imposePrintFile: async (...args: Parameters<typeof real.imposePrintFile>) => {
      layouts(args[1])
      await gate
      return real.imposePrintFile(...args)
    },
  }
})
import { createPdfView } from '../src/main/pdf-main'

const dirs: string[] = []

afterEach(async () => {
  lastContents?.destroy()
  gate = null
  layouts.mockClear()
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

/** A view on a two-page file: 300×200, then 400×500 */
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'print-preview-'))
  dirs.push(dir)
  const source = join(dir, 'doc.pdf')
  const pdf = await PDFDocument.create()
  pdf.addPage([300, 200])
  pdf.addPage([400, 500])
  const original = await pdf.save()
  await writeFile(source, original)
  createPdfView(source)
  const wc = lastContents
  const call = (channel: string, ...args: unknown[]) =>
    handlers.get(channel)!({ sender: wc }, ...args)
  const preview = (over: Record<string, unknown> = {}) =>
    call(PDF_CHANNELS.imposePrint, {
      path: source,
      layout: DEFAULT_PRINT_LAYOUT,
      preview: true,
      ...over,
    }) as Promise<{ ok: boolean; path: string }>
  return { source, original, call, preview, wc }
}

function hold() {
  let release!: () => void
  gate = new Promise((r) => (release = r))
  return () => {
    gate = null
    release()
  }
}
const printDirs = () =>
  readdirSync(tmpdir()).filter((name) => name.startsWith('genoffice-print-')).length

const pagesOf = async (path: string) =>
  (await PDFDocument.load(await readFile(path)))
    .getPages()
    .map((p) => [p.getWidth(), p.getRotation().angle])

describe('print preview handler', () => {
  it('shows the pending page changes without writing them to the file', async () => {
    const s = await setup()
    const pending: SavePdfRequest = {
      path: s.source,
      markups: [],
      drawings: [],
      formValues: [],
      stamps: [],
      rotations: [{ pageIndex: 1, delta: 90 }],
      pageOrder: [1, 0],
    }
    const r = await s.preview({ pending, asSaved: true })
    expect(r.ok).toBe(true)
    expect(await pagesOf(r.path)).toEqual([
      [400, 90],
      [300, 0],
    ])
    expect(new Uint8Array(await readFile(s.source))).toEqual(s.original)
  })

  it('releases a preview that ends after a newer one, file and grant', async () => {
    const s = await setup()
    // the older request is still laying out when the newer one is done
    const older = s.preview()
    const newer = s.preview()
    const [first, second] = await Promise.all([older, newer])
    expect(second.ok).toBe(true)
    expect(first.ok).toBe(false)
    const staleFile = second.path.replace(/preview-(\d+)/, (_m, n) => `preview-${Number(n) - 1}`)
    expect(existsSync(staleFile)).toBe(false)
    await expect(s.call(PDF_CHANNELS.readFile, staleFile)).rejects.toThrow(/not granted/)
  })

  it('leaves no file behind when the view closes while its first preview is made', async () => {
    const s = await setup()
    const before = printDirs()
    const release = hold()
    const running = s.preview()
    await vi.waitFor(() => expect(layouts).toHaveBeenCalledTimes(1))
    s.wc.destroy()
    release()
    expect((await running).ok).toBe(false)
    await vi.waitFor(() => expect(printDirs()).toBe(before))
  })

  it('drops the running and the shown preview when the dialog no longer wants one', async () => {
    const s = await setup()
    const shown = await s.preview()
    const release = hold()
    const running = s.preview()
    await vi.waitFor(() => expect(layouts).toHaveBeenCalledTimes(2))
    await s.call(PDF_CHANNELS.imposePrint, { preview: true, cancel: true })
    release()
    expect((await running).ok).toBe(false)
    await expect(s.call(PDF_CHANNELS.readFile, shown.path)).rejects.toThrow(/not granted/)
    await vi.waitFor(() => expect(existsSync(shown.path)).toBe(false))
    expect(existsSync(shown.path.replace(/preview-(\d+)/, (_m, n) => `preview-${+n + 1}`))).toBe(
      false,
    )
    // and the next time the dialog opens it works again
    expect((await s.preview()).ok).toBe(true)
  })

  it('lays out one preview at a time and skips those replaced while they waited', async () => {
    const s = await setup()
    const release = hold()
    const first = s.preview({ pages: [1] })
    await vi.waitFor(() => expect(layouts).toHaveBeenCalledTimes(1))
    const second = s.preview({ pages: [2] })
    const third = s.preview({ pages: [1, 2] })
    // answered at once, while the first is still held: nothing keeps its request
    expect((await second).ok).toBe(false)
    expect(layouts).toHaveBeenCalledTimes(1)
    release()
    const results = await Promise.all([first, second, third])
    expect(results.map((r) => r.ok)).toEqual([false, false, true])
    expect(layouts.mock.calls.map((c) => c[0])).toEqual([[1], [1, 2]])
  })

  it('goes on with the waiting preview when the running one fails', async () => {
    const s = await setup()
    const release = hold()
    const first = s.preview({ pages: [9] })
    await vi.waitFor(() => expect(layouts).toHaveBeenCalledTimes(1))
    const second = s.preview({ pages: [2] })
    release()
    expect((await first).ok).toBe(false)
    expect((await second).ok).toBe(true)
    expect((await s.preview()).ok).toBe(true)
  })

  it('takes back the grant of the preview a newer one replaces', async () => {
    const s = await setup()
    const first = await s.preview()
    const second = await s.preview()
    await expect(s.call(PDF_CHANNELS.readFile, first.path)).rejects.toThrow(/not granted/)
    await expect(s.call(PDF_CHANNELS.readFile, second.path)).resolves.toBeDefined()
  })
})
