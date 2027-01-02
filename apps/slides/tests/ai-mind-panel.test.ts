/** @vitest-environment jsdom */
// UNI-3062: PowerPoint's dock as the document's Mind. A turn's tools write into the real deck
// session through the real handlers, and what is proved here is the promise the panel makes: the
// deck's own Undo, pressed as often as the line says, gives the deck back as it was.
import { tmpdir } from 'node:os'
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const ipcHandlers = new Map<string, (...args: never[]) => unknown>()
const pushed: Array<(state: unknown) => void> = []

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
    handle: (channel: string, fn: (...args: never[]) => unknown) => ipcHandlers.set(channel, fn),
    on: () => {},
    removeHandler: () => {},
  },
  BrowserWindow: class {},
  webContents: {
    getAllWebContents: () => [],
    fromId: () => ({
      send: (channel: string, state: unknown) => {
        if (channel === 'slides:history-changed') for (const hear of pushed) hear(state)
      },
      isDestroyed: () => false,
    }),
  },
  Menu: { buildFromTemplate: () => ({}), setApplicationMenu: () => {} },
  session: {
    defaultSession: { protocol: { handle: () => {} }, setDisplayMediaRequestHandler: () => {} },
  },
  nativeImage: {
    createFromBuffer: () => ({ getSize: () => ({ width: 4, height: 2 }), isEmpty: () => false }),
  },
  shell: {},
  desktopCapturer: { getSources: async () => [] },
  WebContentsView: class {},
}))
// The shaping chain loads a harfbuzz wasm that cannot resolve in the unit-test env
vi.mock('../src/main/shaped-metrics', () => ({
  shapedMetricsReady: async () => {},
  refineComplexWidths: async () => {},
  complexScriptOf: () => null,
  initShapedMetrics: () => {},
  gtMeasure: (t: string) => ({ width: t.length * 8 }),
  shapedFamily: () => null,
  shapedMeasure: () => ({ width: 0 }),
}))

import { createBlankPptx, openPptx, savePptx } from '@genoffice/pptx-engine'
import { buildPagePptx, parsePageSpec } from '@genoffice/pipelines/slides/page-spec'
import type { RenderSlide } from '@genoffice/pptx-render'
import { ack } from '../../../packages/ui/src/ai-uniwork-composer/ack-store'
import { answer, clientTools, fakeHost, gate } from '../../../packages/ui/tests/mind-document-kit'
import { AI_QUEUE_LABELS } from '../../../packages/ui/src/strings-ai-queue'
import { done as done_, runFrame } from '../../../packages/agent-core/tests/mind-fake-server'
import type { Follow } from '../../../packages/agent-core/tests/mind-fake-server'
import { setToastEmitter } from '../src/renderer/components/toast-bus'
import { zh } from '../src/renderer/i18n/ai/zh'
import { registerSlidesIpc } from '../src/main/slides-main'
import { sessions, type Session } from '../src/main/session-state'
import { SlidesMindPanel, type SlidesMindPanelProps } from '../src/renderer/ai/SlidesMindPanel'
import { createSlidesMindPort, type SlidesMindHost } from '../src/renderer/ai/mind-port'
import { mindText } from '../../../packages/ui/src/strings-mind-document'
import { getLang, t } from '../src/renderer/i18n/locale'
import { createGeneratedPageStore, landGeneratedPagesInSession } from '../src/session'
import { buildAllRenderSlides } from '../src/session/render'
import { chooseSkill, SKILL, skillBridge } from '../../../packages/ui/tests/mind-skill-pick'

const WC = 1
const event = { sender: { id: WC } } as never
const ipc = (channel: string, ...args: unknown[]): unknown =>
  (ipcHandlers.get(channel) as (...a: unknown[]) => unknown)(event, ...args)

let session: Session
/** every page the model is asked to write waits on this */
let writing: Promise<void>
const writerCalls: Array<{ mindTurn?: string }> = []

const PAGE = JSON.stringify({
  background: '#FFFFFF',
  elements: [
    {
      type: 'text',
      x: 80,
      y: 60,
      w: 800,
      h: 90,
      paragraphs: [{ runs: [{ text: 'A generated page', sizePt: 32, color: '#111111' }] }],
    },
  ],
})

/** the frame's own slidesApi, over the real session handlers */
function installSlidesApi() {
  const pages = createGeneratedPageStore()
  const streams = new Set<(chunk: Record<string, unknown>) => void>()
  const api: Record<string, unknown> = {
    applyTxn: async (op: unknown) => ipc('slides:apply-txn', op),
    applyEditScript: async (op: unknown) => ipc('slides:apply-edit-script', op),
    beginHistoryBatch: async (held?: boolean) => ipc('slides:history-batch-begin', held),
    endHistoryBatch: async () => ipc('slides:history-batch-end'),
    onHistoryChanged: (hear: (state: unknown) => void) => {
      pushed.push(hear)
      return () => pushed.splice(pushed.indexOf(hear), 1)
    },
    onAiStream: (hear: (chunk: Record<string, unknown>) => void) => {
      streams.add(hear)
      return () => streams.delete(hear)
    },
    aiStream: async (request: { requestId: string; writer?: { mindTurn?: string } }) => {
      writerCalls.push({ mindTurn: request.writer?.mindTurn })
      await writing
      for (const hear of [...streams]) {
        hear({ requestId: request.requestId, type: 'delta', text: PAGE })
        hear({ requestId: request.requestId, type: 'done' })
      }
    },
    aiStreamCancel: async () => {},
    aiGskStatus: async () => ({ loggedIn: true }),
    cloudGenStatus: async () => ({ enabled: false }),
    localGeneratePage: async ({ specJson }: { specJson: string }) => {
      const parsed = parsePageSpec(specJson)
      if (!parsed.ok) return { ok: false, error: parsed.error }
      const { bytes } = await buildPagePptx(parsed.spec, { fetchImage: async () => null })
      return { ok: true, marker: pages.put(bytes) }
    },
    landGeneratedPages: async (
      markers: string[],
      fitWidthPx: number,
      mode?: 'replace' | 'append' | 'replace_at' | 'insert_at',
      at?: number,
    ) => landGeneratedPagesInSession(WC, markers, pages, fitWidthPx, mode, at),
    mindRun: vi.fn(),
    // a picture Mind made arrives as bytes
    insertImageUrl: async (op: unknown) => ipc('ai:insert-image-url', op),
    replacePictureUrl: async (op: unknown) => ipc('ai:replace-picture-url', op),
  }
  Object.assign(window, { slidesApi: api })
  return api
}

/** the deck open now: a whole new one takes the session's place */
const deck = () => sessions.get(WC)!.opened

/** everything of the deck a person could see or save: slides, and every part with its bytes */
const deckState = (): string =>
  JSON.stringify([
    deck().deck.slides,
    [...deck().archive.entries]
      .map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')])
      .sort(([a], [b]) => a!.localeCompare(b!)),
  ])

const texts = (): string => JSON.stringify(deck().deck.slides)

let el: HTMLDivElement
let root: Root
let props: Partial<SlidesMindPanelProps>
let redraw: () => void

function App({ host }: { host: SlidesMindPanelProps['host'] }) {
  const [slides, setSlides] = useState<RenderSlide[]>(() =>
    buildAllRenderSlides(session.opened, 1280),
  )
  const [, setTick] = useState(0)
  redraw = () => setTick((n) => n + 1)
  return createElement(SlidesMindPanel, {
    slides,
    current: 0,
    selectedIds: [],
    applySlide: (i: number, slide: RenderSlide) =>
      setSlides((now) => now.map((s, n) => (n === i ? slide : s))),
    applyDeck: (all: RenderSlide[]) => setSlides(all),
    fitWidthPx: 1280,
    settings: { provider: 'uniwork', providers: {} },
    currentFilePath: '/d/deck.pptx',
    documentName: 'deck.pptx',
    host,
    ...props,
  })
}

// real time: the session's zip and XML work runs on the real event loop
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)))
const until = async (check: () => boolean) => {
  for (let i = 0; i < 300 && !check(); i++) await settle()
  expect(check()).toBe(true)
}
const shown = () => el.textContent ?? ''
/** the line a finished turn ends with: how to take it back, in the deck's own words */
const undoLine = () =>
  [...el.querySelectorAll('.mind-doc-work-row [role="status"]')]
    .slice(1)
    .map((line) => line.textContent)
    .join(' ')
const done = () => shown().includes('Done.')

async function mount(host: SlidesMindPanelProps['host']) {
  await act(async () => root.render(createElement(App, { host })))
  await settle()
}

async function ask(text = 'Change the deck') {
  const box = el.querySelector<HTMLTextAreaElement>('textarea.mind-box-field')!
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    set.call(box, text)
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await settle()
}

/** a turn of the server: one follow per step of calls, then the answer */
function turn(
  steps: Array<Array<[string, Record<string, unknown>]>>,
  waits: Array<Promise<void> | undefined> = [],
) {
  const follows: Follow[] = steps.map((calls, step) => ({
    frames: [
      clientTools(
        1,
        step + 1,
        calls.map(([name, input], i) => ({ id: `${step}-${i}`, name, input })),
      ),
    ],
    ...(waits[step] ? { after: waits[step] } : {}),
  }))
  const { host } = fakeHost({}, [follows[0]!])
  follows.slice(1).forEach((follow, i) => (host.routes.segments[i + 1] = [follow]))
  host.routes.segments[steps.length] = [answer('Done.')]
  return host
}

const addSlide: [string, Record<string, unknown>] = [
  'apply_ops',
  { ops: [{ op: 'addBlankSlide', target: { slide: 0 } }] },
]
const note = (text: string): [string, Record<string, unknown>] => [
  'apply_ops',
  { ops: [{ op: 'setNotes', target: { slide: 0 }, text }] },
]
const pages = (...titles: string[]): [string, Record<string, unknown>] => [
  'generate_deck',
  {
    core_hook: 'Quarter four',
    style: 'Plain: white background, dark text.',
    insert_mode: 'append',
    pages: titles.map((title) => ({ title, brief: title })),
  },
]

beforeAll(() => {
  registerSlidesIpc()
  Element.prototype.scrollTo ??= () => {}
})

beforeEach(async () => {
  sessions.clear()
  pushed.length = 0
  writerCalls.length = 0
  writing = Promise.resolve()
  props = {}
  session = {
    path: '',
    fitWidthPx: 1280,
    undoStack: [],
    redoStack: [],
    opened: await openPptx(await createBlankPptx()),
  }
  sessions.set(WC, session)
  installSlidesApi()
  Object.assign(window, {
    uniworkCloudStatus: {
      get: async () => ({ signedIn: true, accountId: 'a', orgId: 'o', orgName: 'O' }),
    },
  })
  ack({ account: 'a', org: 'o' })
  el = document.createElement('div')
  // as App holds the panel: what stands outside it is the deck's
  el.className = 'ai-dock'
  document.body.append(el)
  root = createRoot(el)
})

afterEach(() => {
  act(() => root.unmount())
  el.remove()
})

describe('PowerPoint’s Mind dock', () => {
  it('offers the installed skills under "+" and sends the chosen one with the question', async () => {
    Object.assign(window.slidesApi, skillBridge)
    const host = turn([[addSlide]])
    await mount(host)
    await chooseSkill(settle)
    await ask()
    await until(done)

    expect(host.routes.starts[0]!.skills).toEqual([SKILL])
  })

  it('asks with what it is about to do, and changes the deck after the press alone', async () => {
    const [name, input] = note('Say the total first')
    const { host } = fakeHost({}, [
      { frames: [clientTools(1, 1, [{ id: 'a', name, input, needs_person: true }])] },
    ])
    host.routes.segments[1] = [answer('Done.')]
    await mount(host)
    const before = deckState()
    await ask()
    await until(() => el.querySelector('.mind-doc-review') !== null)
    const card = el.querySelector('.mind-doc-review')!
    expect(card.textContent).toContain(zh.aiOpSpeakerNotes)
    expect(deckState()).toBe(before)

    await act(async () => card.querySelector<HTMLButtonElement>('.is-primary')!.click())
    await until(done)
    expect(deckState()).not.toBe(before)
    expect(host.routes.sent[0]!.results[0]!.content).not.toMatch(/^Error/)
  })

  it('asks with what its own model picker has', async () => {
    Object.assign(window.slidesApi, {
      getAiSettings: async () => ({ uniworkModels: ['openai/gpt-y'], uniworkEfforts: ['high'] }),
    })
    const host = turn([[addSlide]])
    await mount(host)
    await ask()
    await until(done)

    expect(el.querySelector('.ai-model-chip')).not.toBeNull()
    expect(host.routes.starts[0]).toMatchObject({ effort: 'high' })
  })

  it('one Undo takes back a turn of several steps: slides, notes and generated pages', async () => {
    ipc('slides:add-element', {
      slideIndex: 0,
      kind: 'rect',
      xPx: 40,
      yPx: 40,
      wPx: 120,
      hPx: 80,
      fitWidthPx: 1280,
    })
    const before = deckState()
    await mount(
      turn([
        [addSlide, note('Say the total first')],
        [
          [
            'execute_slide_script',
            { slideIndex: 0, code: 'setText(els[els.length - 1].id, "Total")' },
          ],
        ],
        [pages('Risks', 'Next steps')],
      ]),
    )
    await ask()
    await until(done)
    await until(() => undoLine().includes('Z'))

    expect(session.opened.deck.slides).toHaveLength(4)
    expect(texts()).toContain('Total')
    expect(texts()).toContain('A generated page')
    // one press, said as one: no count in the line
    expect(undoLine()).not.toMatch(/\d/)
    ipc('slides:undo')
    expect(deckState()).toBe(before)
    // the person took it back: nothing more is offered for it
    await until(() => undoLine() === '')
  })

  it('one Undo gives back the blank deck a whole new one replaced', async () => {
    const before = deckState()
    const [name, input] = pages('Cover', 'Risks', 'Next steps')
    await mount(turn([[[name, { ...input, insert_mode: 'replace' }]]]))
    await ask()
    await until(done)
    await until(() => undoLine().includes('Z'))

    expect(deck().deck.slides).toHaveLength(3)
    ipc('slides:undo')
    expect(deckState()).toBe(before)
  })

  it('names the turn on the page writers’ calls', async () => {
    await mount(turn([[pages('Risks')]]))
    await ask()
    await until(done)
    expect(writerCalls.map((c) => c.mindTurn)).toEqual([expect.any(String)])
  })

  it('a turn stopped half-way is one Undo, with the page that was still being written', async () => {
    const before = deckState()
    const page = gate()
    const waits = gate()
    await mount(turn([[note('Half done')], [pages('Risks', 'Next steps')]], [waits.promise]))
    writing = page.promise
    await ask()
    waits.open()
    await until(() => writerCalls.length > 0)
    await act(async () => el.querySelector<HTMLButtonElement>('.mind-send.is-stop')!.click())
    page.open()
    await until(() => undoLine().includes('Z'))

    expect(deckState()).not.toBe(before)
    ipc('slides:undo')
    expect(deckState()).toBe(before)
  })

  it('Undo pressed while Mind works leaves what it goes on to do as one step', async () => {
    const before = deckState()
    const held = gate()
    await mount(turn([[addSlide], [note('After the undo')], [addSlide]], [undefined, held.promise]))
    await ask()
    await until(() => session.opened.deck.slides.length === 2)
    await act(async () => void ipc('slides:undo'))
    held.open()
    await until(done)
    await until(() => undoLine().includes('Z'))

    expect(session.opened.deck.slides).toHaveLength(2)
    ipc('slides:undo')
    expect(deckState()).toBe(before)
  })

  it('counts the presses when the person changed the deck afterwards', async () => {
    const before = deckState()
    await mount(turn([[note('From Mind')]]))
    await ask()
    await until(done)
    await act(async () => void ipc('slides:add-slide', { sourceIndex: 0, fitWidthPx: 1280 }))
    await until(() => undoLine().includes('2'))

    ipc('slides:undo')
    ipc('slides:undo')
    expect(deckState()).toBe(before)
  })

  it('is one Undo when the history is already full', async () => {
    for (let i = 0; i < 55; i++) ipc('slides:add-slide', { sourceIndex: 0, fitWidthPx: 1280 })
    const before = deckState()
    await mount(turn([[note('One'), addSlide]]))
    await ask()
    await until(done)
    await until(() => undoLine().includes('Z'))

    ipc('slides:undo')
    expect(deckState()).toBe(before)
  })

  it('offers no writing tool on a deck another person locked', async () => {
    const before = deckState()
    props = { readOnly: true }
    const host = turn([[addSlide, ['read_slide', { slideIndex: 0 }]]])
    await mount(host)
    await ask()
    await until(done)

    const offered = host.routes.starts[0]!.tools.map((t) => t.function.name)
    expect(offered).toContain('read_slide')
    expect(offered).not.toContain('apply_ops')
    expect(offered).not.toContain('generate_deck')
    expect(deckState()).toBe(before)
    expect(host.routes.sent[0]!.results.map((r) => r.content.startsWith('Error:'))).toEqual([
      true,
      false,
    ])
  })

  it('stops editing when the lock arrives in the middle of a turn', async () => {
    const held = gate()
    const host = turn([[addSlide], [addSlide]], [undefined, held.promise])
    await mount(host)
    await ask()
    await until(() => session.opened.deck.slides.length === 2)
    await act(async () => {
      props = { readOnly: true }
      redraw()
    })
    held.open()
    await until(done)

    expect(session.opened.deck.slides).toHaveLength(2)
    expect(host.routes.sent[1]!.results[0]!.content).toMatch(/^Error:/)
  })

  it('pages that arrive after the lock did are not put into the deck', async () => {
    const before = deckState()
    const page = gate()
    await mount(turn([[pages('Risks')]]))
    writing = page.promise
    await ask()
    await until(() => writerCalls.length > 0)
    await act(async () => {
      props = { readOnly: true }
      redraw()
    })
    page.open()
    await until(done)

    expect(deckState()).toBe(before)
  })

  it.each(['replace', 'append'])(
    'pages written for one deck never land in the deck opened meanwhile (%s)',
    async (mode) => {
      const parsed = parsePageSpec(PAGE)
      if (!parsed.ok) throw new Error(parsed.error)
      const made = await buildPagePptx(parsed.spec, { fetchImage: async () => null })
      const arrives = gate()
      const landing = landGeneratedPagesInSession(
        WC,
        ['one'],
        { take: () => arrives.promise.then(() => made.bytes) },
        1280,
        mode as 'replace' | 'append',
      )
      const other: Session = {
        path: '/d/other.pptx',
        fitWidthPx: 1280,
        undoStack: [],
        redoStack: [],
        opened: await openPptx(await createBlankPptx()),
      }
      sessions.set(WC, other)
      const before = deckState()
      arrives.open()

      expect(await landing).toHaveProperty('error')
      expect(sessions.get(WC)).toBe(other)
      expect(deckState()).toBe(before)
    },
  )

  it('Undo then Redo while Mind works still leaves one step', async () => {
    const before = deckState()
    const held = gate()
    await mount(turn([[addSlide], [addSlide]], [undefined, held.promise]))
    await ask()
    await until(() => deck().deck.slides.length === 2)
    await act(async () => {
      ipc('slides:redo') // nothing to redo
      ipc('slides:undo')
      ipc('slides:redo')
    })
    held.open()
    await until(done)
    await until(() => undoLine().includes('Z'))

    expect(deck().deck.slides).toHaveLength(3)
    expect(undoLine()).not.toMatch(/\d/)
    ipc('slides:undo')
    expect(deckState()).toBe(before)
  })

  it('an edit sent from the selection while Mind answers waits with its instruction', async () => {
    const first = gate()
    const { host } = fakeHost({}, [
      { frames: [runFrame(1), done_(2, 'Done.')], after: first.promise },
      answer('Again.'),
    ])
    await mount(host)
    await ask()
    await act(async () => {
      props = {
        preset: {
          text: 'Shorten exactly element A on page 1',
          displayText: 'shorten',
          autoRun: true,
          nonce: 1,
        },
      }
      redraw()
    })
    await settle()
    first.open()
    await until(() => shown().includes('Done.'))
    expect(host.routes.starts).toHaveLength(1)
    await act(async () =>
      el
        .querySelector<HTMLButtonElement>(`[aria-label="${AI_QUEUE_LABELS.zh.resumeTitle}"]`)!
        .click(),
    )
    await until(() => host.routes.starts.length === 2)

    expect(host.routes.starts[1]!.question).toBe('shorten')
    expect(host.routes.starts[1]!.context).toContain('Shorten exactly element A')
  })

  it('a selection edit handed while the chat still loads keeps its instruction', async () => {
    const first = gate()
    const { host } = fakeHost(
      {
        conversation: { id: 'c1', title: 't' },
        messages: [],
        liveTurn: { id: 'T0', segment: 0, state: 'running' },
      },
      [{ frames: [runFrame(1), done_(2, 'Done.')], after: first.promise }, answer('Again.')],
    )
    props = {
      preset: {
        text: 'Shorten exactly element A on page 1',
        displayText: 'shorten',
        autoRun: true,
        nonce: 1,
      },
    }
    await mount(host)
    first.open()
    await until(() => !!el.querySelector(`[aria-label="${AI_QUEUE_LABELS.zh.resumeTitle}"]`))
    await until(() => !el.querySelector('.mind-send.is-stop'))
    await act(async () =>
      el
        .querySelector<HTMLButtonElement>(`[aria-label="${AI_QUEUE_LABELS.zh.resumeTitle}"]`)!
        .click(),
    )
    await until(() => host.routes.starts.length === 1)

    expect(host.routes.starts[0]!.question).toBe('shorten')
    expect(host.routes.starts[0]!.context).toContain('Shorten exactly element A')
  })

  it('a picture Mind made is put in the deck and saved, and one Undo takes it out', async () => {
    const before = deckState()
    await mount(
      turn([
        [
          [
            'insert_web_image',
            { slideIndex: 0, url: `mind-image:${'0'.repeat(26)}`, x: 40, y: 40, w: 200, h: 100 },
          ],
        ],
      ]),
    )
    await ask()
    await until(done)
    await until(() => undoLine().includes('Z'))

    const saved = await openPptx(await savePptx(deck()))
    expect(saved.deck.slides[0]!.elements.map((e) => e.type)).toContain('picture')
    const parts = [...saved.archive.entries]
    expect(parts.some(([path]) => /^ppt\/media\/.*\.png$/.test(path))).toBe(true)
    expect(parts.some(([, bytes]) => Buffer.from(bytes).includes('mind-image:'))).toBe(false)
    ipc('slides:undo')
    expect(deckState()).toBe(before)
  })

  it('the person’s edits wait while a turn works, and go through again after it', async () => {
    const held = gate()
    const { host } = fakeHost({}, [
      { frames: [runFrame(1), done_(2, 'Done.')], after: held.promise },
    ])
    const heard: string[] = []
    const hear = (e: Event): void => void heard.push(e.type)
    const types = ['keydown', 'paste', 'drop', 'pointerdown', 'click', 'contextmenu']
    const toasts: string[] = []
    const untoast = setToastEmitter((toast) => toasts.push(toast.text))
    const stage = document.createElement('div')
    const thumb = document.createElement('div')
    thumb.className = 'thumb'
    document.body.append(stage, thumb)
    for (const type of types) window.addEventListener(type, hear)
    const attempt = (): string[] => {
      heard.length = 0
      stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
      for (const type of types.slice(1))
        stage.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }))
      return [...heard]
    }

    await mount(host)
    await ask()
    await until(() => !!el.querySelector('.mind-send.is-stop'))

    expect(attempt()).toEqual([])
    expect(toasts).toContain(zh.aiEditsPaused)
    // looking on is not editing: saving, and picking a slide
    heard.length = 0
    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))
    thumb.dispatchEvent(new Event('click', { bubbles: true }))
    const box = el.querySelector('textarea.mind-box-field')!
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    expect(heard).toEqual(['keydown', 'click', 'keydown'])

    held.open()
    await until(done)
    await until(() => attempt().length === types.length)

    for (const type of types) window.removeEventListener(type, hear)
    untoast()
    stage.remove()
    thumb.remove()
  })

  it('a deck resumes at the part it stopped, and Undo takes back that part alone', async () => {
    const { host } = fakeHost(
      {
        conversation: { id: 'c1', title: 'Quarter four' },
        messages: [],
        pending: { title: 'Quarter four' },
      },
      [
        {
          frames: [
            clientTools(1, 1, [
              { id: 'a', name: pages('Part two')[0], input: pages('Part two')[1] },
            ]),
          ],
        },
      ],
    )
    host.routes.segments[1] = [answer('Done.')]
    // the first part is in the deck already, written before the panel closed
    ipc('slides:add-slide', { sourceIndex: 0, fitWidthPx: 1280 })
    const first = deckState()
    const kept = JSON.stringify(session.opened.deck.slides)
    await mount(host)
    await until(done)
    await until(() => undoLine().includes('Z'))

    expect(host.routes.starts.map((s) => s.run_pending)).toEqual([true])
    expect(session.opened.deck.slides).toHaveLength(3)
    expect(JSON.stringify(session.opened.deck.slides.slice(0, 2))).toBe(kept)
    ipc('slides:undo')
    expect(deckState()).toBe(first)
  })
})

describe('what PowerPoint’s card says of an edit', () => {
  const title = {
    id: 'n1',
    sourceId: 'e',
    type: 'text',
    text: { lines: [{ runs: [{ text: 'Quarter four results' }] }] },
  }
  const cell = (row: number, col: number, text: string) => ({
    row,
    col,
    text: { lines: [{ runs: [{ text }] }] },
  })
  const table = {
    id: 'n2',
    sourceId: 't',
    type: 'table',
    cells: [cell(0, 0, 'Region'), cell(0, 1, 'Revenue'), cell(1, 0, 'North'), cell(1, 1, '12')],
  }
  const port = createSlidesMindPort(
    { id: 't', systemPrompt: '', tools: [], executeTool: () => ({ output: '', summary: '' }) },
    () =>
      ({ slides: () => [{ nodes: [title, table] }, { nodes: [] }] }) as unknown as SlidesMindHost,
  )
  const said = async (name: string, input: Record<string, unknown>) =>
    (await port.describe!({ id: 'c', name, input })).map((line) => line.where)
  const onSlide = (what: string) => `${t('aiScopeSlide', { n: 1 })} · ${what}`
  const op = (fields: Record<string, unknown>) =>
    said('apply_ops', { ops: [{ target: { slide: 0, el: 'e' }, ...fields }] })

  it('names what a script calls beside the sentence that came with it', async () => {
    const lines = await said('execute_slide_script', {
      slideIndex: 0,
      explanation: 'Move the title',
      code: 'setText("title", "Overwritten")',
    })
    expect(lines).toEqual([onSlide('Move the title'), onSlide(t('aiOpEditText'))])
  })

  it('reads a script’s names as the runner does, not as they are spelled', async () => {
    const names = async (code: string) =>
      (await said('execute_slide_script', { slideIndex: 0, code })).join()
    expect(await names('s\\u0065tText("title", "X")')).toContain(t('aiOpEditText'))
    expect(await names('// setText\nmoveBy("title", -1, 0)')).toBe(onSlide(t('aiOpMoveElement')))
  })

  it('quotes the words of the element an op rewrites or deletes', async () => {
    const quoted = { text: 'Quarter four results' }
    expect(await op({ op: 'deleteElement' })).toEqual([
      onSlide(mindText(getLang(), 'willDeleteText', quoted)),
    ])
    expect(await op({ op: 'setText', paragraphs: [] })).toEqual([
      onSlide(mindText(getLang(), 'willReplaceText', quoted)),
    ])
  })

  it('names a table row or column by its first cell', async () => {
    const onTable = (kind: string, index: number) =>
      said('apply_ops', {
        ops: [{ op: 'tableStructure', target: { slide: 0, el: 't' }, kind, index }],
      })
    expect(await onTable('delete-row', 1)).toEqual([
      onSlide(mindText(getLang(), 'willDeleteRow', { text: 'North' })),
    ])
    expect(await onTable('insert-col', 1)).toEqual([
      onSlide(mindText(getLang(), 'willAddColumn', { text: 'Revenue' })),
    ])
  })

  it('counts rows and slides as the ops before leave them', async () => {
    const rows = (index: number) => ({
      op: 'tableStructure',
      target: { slide: 0, el: 't' },
      kind: 'delete-row',
      index,
    })
    const goes = (text: string) => onSlide(mindText(getLang(), 'willDeleteRow', { text }))
    expect(await said('apply_ops', { ops: [rows(0), rows(0)] })).toEqual([
      goes('Region'),
      goes('North'),
    ])

    const drop = { op: 'deleteSlide', target: { slide: 0 } }
    const lines = await said('apply_ops', { ops: [drop, drop] })
    expect(lines).toEqual([
      expect.stringContaining(t('aiScopeSlide', { n: 1 })),
      expect.stringContaining(t('aiScopeSlide', { n: 2 })),
    ])
  })

  it('numbers a slide by where it was before an earlier call took one out', async () => {
    const drop = {
      id: 'a',
      name: 'apply_ops',
      input: { ops: [{ op: 'deleteSlide', target: { slide: 0 } }] },
    }
    const redo = { id: 'b', name: 'regenerate_slide', input: { slideIndex: 0 } }
    const lines = await port.describe!(redo, [drop])

    expect(lines[0]!.where).toContain(t('aiScopeSlide', { n: 2 }))
  })

  it('tells a deletion from an insertion, and a redone slide from a new one', async () => {
    const deleted = onSlide(mindText(getLang(), 'willDelete'))
    expect(await op({ op: 'tableStructure', kind: 'insert-row', index: 0 })).not.toContain(deleted)
    expect(await op({ op: 'tableStructure', kind: 'delete-row', index: 0 })).toContain(deleted)
    expect(await op({ op: 'clearNarration' })).toEqual([deleted])
    expect(await said('regenerate_slide', { slideIndex: 0 })).toEqual([
      onSlide(mindText(getLang(), 'willRedoSlide')),
    ])
  })
})
