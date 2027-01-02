// @vitest-environment node
/**
 * A copy of an embedded file is followed for the deck it came out of, and for no
 * other: a deck opened in the same window afterwards may hold the same slide and
 * object ids (a template saved from the first one does).
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const main = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  temp: '',
  opened: [] as string[],
}))
vi.mock('electron', () => ({
  app: {
    getPath: () => main.temp,
    getName: () => 'slides-test',
    getVersion: () => '0',
    whenReady: () => new Promise<void>(() => {}),
  },
  dialog: {},
  clipboard: {},
  ipcMain: {
    handle: (channel: string, fn: () => void) => main.handlers.set(channel, fn),
    on: () => {},
    removeHandler: () => {},
  },
  BrowserWindow: class {},
  webContents: { getAllWebContents: () => [], fromId: () => null },
  Menu: { buildFromTemplate: () => ({}), setApplicationMenu: () => {} },
  session: {
    defaultSession: { protocol: { handle: () => {} }, setDisplayMediaRequestHandler: () => {} },
  },
  nativeImage: {},
  net: {},
  screen: {},
  shell: {
    openPath: async (path: string) => {
      main.opened.push(path)
      return ''
    },
  },
  desktopCapturer: { getSources: async () => [] },
  WebContentsView: class {},
}))
vi.mock('../src/main/shaped-metrics', () => ({
  shapedMetricsReady: async () => {},
  refineComplexWidths: async () => {},
  complexScriptOf: () => null,
  initShapedMetrics: () => {},
  gtMeasure: (text: string) => ({ width: text.length * 8 }),
  shapedFamily: () => null,
  shapedMeasure: () => ({ width: 0 }),
}))

import { createBlankPptx, openPptx, readOlePackage, savePptx } from '@genoffice/pptx-engine'
import { findOleObject } from '@genoffice/pptx-engine'
import { registerDesktopFeatureIpc } from '../src/main/desktop-features'
import { sessions, type Session } from '../src/main/session-state'

const WC = 9
const ICON =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const sender = {
  id: WC,
  once: () => {},
  isDestroyed: () => false,
  send: () => {},
}
const call = (channel: string, ...args: unknown[]) =>
  main.handlers.get(channel)!({ sender }, ...args)

const sessionOf = async (bytes: Uint8Array): Promise<Session> => ({
  path: '/test/deck.pptx',
  fitWidthPx: 1280,
  undoStack: [],
  redoStack: [],
  opened: await openPptx(bytes),
})

const embedded = (session: Session, ref: string) => {
  const slide = session.opened.deck.slides[0]!
  return Buffer.from(readOlePackage(session.opened, slide, findOleObject(slide, ref)!.el)!.bytes)
}

/** what the other app saves: the same package with one more part in it */
async function editCopy(file: string, mark: string): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await readFile(file))
  zip.file(`xl/${mark}.xml`, `<${mark}/>`)
  const bytes = await zip.generateAsync({ type: 'nodebuffer' })
  await writeFile(file, bytes)
  return bytes
}

const settled = () => new Promise((r) => setTimeout(r, 1500))

beforeAll(() => {
  main.temp = mkdtempSync(join(tmpdir(), 'slides-ole-'))
  registerDesktopFeatureIpc({} as never)
})
afterEach(() => sessions.clear())

async function openCopy(): Promise<{ first: Session; ref: string; file: string }> {
  const first = await sessionOf(await createBlankPptx())
  sessions.set(WC, first)
  const added = (await call('slides:insert-object', {
    slideIndex: 0,
    create: 'xlsx',
    iconBase64: ICON,
    wPx: 100,
    hPx: 100,
    fitWidthPx: 1280,
  })) as { sourceId: string }
  expect(await call('slides:open-object', 0, added.sourceId)).toBe(true)
  const slide = first.opened.deck.slides[0]!
  return { first, ref: findOleObject(slide, added.sourceId)!.ref, file: main.opened.at(-1)! }
}

describe('a copy of an embedded file', () => {
  afterEach(() => rmSync(main.opened.at(-1)!, { force: true }))

  it('is taken back into its own deck', async () => {
    const { first, ref, file } = await openCopy()
    const saved = await editCopy(file, 'first')
    await settled()
    expect(embedded(first, ref).equals(saved)).toBe(true)
  })

  it('is not written into a deck opened in that window afterwards', async () => {
    const { first, ref, file } = await openCopy()
    const second = await sessionOf(await savePptx(first.opened))
    sessions.set(WC, second)
    const before = embedded(second, ref)
    await editCopy(file, 'second')
    await settled()
    expect(embedded(second, ref).equals(before)).toBe(true)
  })
})
