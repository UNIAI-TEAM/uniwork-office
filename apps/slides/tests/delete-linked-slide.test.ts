import { tmpdir } from 'node:os'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const handlers = new Map<string, (...args: never[]) => unknown>()

vi.mock('electron', () => ({
  app: {
    getPath: () => tmpdir(),
    getName: () => 'slides-test',
    getVersion: () => '0',
    whenReady: () => Promise.resolve(),
  },
  dialog: {},
  clipboard: { writeBuffer: () => {} },
  ipcMain: {
    handle: (channel: string, fn: (...args: never[]) => unknown) => handlers.set(channel, fn),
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

import {
  addElement,
  addSection,
  createBlankPptx,
  getSlideLinks,
  insertBlankSlide,
  openPptx,
  savePptx,
  setElementLink,
} from '@genoffice/pptx-engine'
import type { RenderNode } from '@genoffice/pptx-render'
import { registerSlidesIpc } from '../src/main/slides-main'
import { sessions, type Session } from '../src/main/session-state'
import type { SlideUpdate } from '../src/shared/ipc'

const WC = 1
const call = (channel: string, ...args: unknown[]) =>
  (handlers.get(channel) as (...a: unknown[]) => unknown)({ sender: { id: WC } }, ...args)

let session: Session
const linkTargets = () =>
  getSlideLinks(session.opened, 0).map((l) => l.target.kind === 'slide' && l.target.slideIndex)
const ids = (nodes: RenderNode[]) => nodes.map((n) => n.sourceId)

beforeAll(() => registerSlidesIpc())

/** Slide 1 links to slides 2 and 3; slide 3 is a section of its own. */
beforeEach(async () => {
  const opened = await openPptx(await createBlankPptx())
  insertBlankSlide(opened, 0)
  insertBlankSlide(opened, 1)
  for (const slideIndex of [1, 2]) {
    const el = addElement(opened.deck.slides[0]!, {
      kind: 'textbox',
      offset: { x: 0, y: 0, cx: 914400, cy: 914400 },
    })
    setElementLink(opened, 0, el.id, { kind: 'slide', slideIndex })
  }
  addSection(opened, 2, 'Last')
  sessions.clear()
  session = {
    path: '',
    fitWidthPx: 1280,
    undoStack: [],
    redoStack: [],
    opened: await openPptx(await savePptx(opened)),
  }
  sessions.set(WC, session)
})

describe('deleting a slide that another slide links to', () => {
  it.each([
    ['slides:delete-slide', () => 2],
    ['slides:delete-slides', () => ({ slideIndexes: [2] })],
    [
      'slides:remove-section-slides',
      () => ({ id: (call('slides:get-sections') as { id: string }[]).at(-1)!.id }),
    ],
  ])('%s sends the window the slide that lost its link', (channel, arg) => {
    expect(linkTargets()).toEqual([1, 2])
    const [linking, plain] = session.opened.deck.slides
    const update = call(channel, arg()) as SlideUpdate
    expect(linkTargets()).toEqual([1])
    expect(update.slides.map((s) => s.partPath)).toEqual([linking!.path])
    expect(ids(update.slides[0]!.nodes)).toEqual(linking!.elements.map((el) => el.id))
    expect(session.opened.deck.slides[1]).toBe(plain)
  })

  it('undo brings the slide and the link to it back, also in the saved file', async () => {
    call('slides:delete-slide', 2)
    expect(linkTargets()).toEqual([1])
    call('slides:undo')
    expect(linkTargets()).toEqual([1, 2])
    session.opened = await openPptx(await savePptx(session.opened))
    expect(session.opened.deck.slides).toHaveLength(3)
    expect(linkTargets()).toEqual([1, 2])
    call('slides:redo')
    expect(linkTargets()).toEqual([1])
  })
})
