// @vitest-environment node
import { existsSync } from 'node:fs'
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
  listeners = new Map<string, () => void>()
  once = (event: string, fn: () => void) => this.listeners.set(event, fn)
  on = this.once
  setWindowOpenHandler = vi.fn()
  loadURL = vi.fn()
  loadFile = vi.fn()
  isDestroyed = () => false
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
import { createPdfView } from '../src/main/pdf-main'

const dirs: string[] = []

afterEach(async () => {
  lastContents?.listeners.get('destroyed')?.()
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
  return { source, original, call, preview }
}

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

  it('takes back the grant of the preview a newer one replaces', async () => {
    const s = await setup()
    const first = await s.preview()
    const second = await s.preview()
    await expect(s.call(PDF_CHANNELS.readFile, first.path)).rejects.toThrow(/not granted/)
    await expect(s.call(PDF_CHANNELS.readFile, second.path)).resolves.toBeDefined()
  })
})
