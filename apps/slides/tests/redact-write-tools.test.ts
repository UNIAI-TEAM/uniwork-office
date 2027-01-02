// @vitest-environment jsdom
/**
 * What Mind's writing tools do to a word or picture withheld from it: refused,
 * the deck as it was, and the person's own Undo and Redo still there.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createBlankPptx,
  elementDurableId,
  openPptx,
  savePptx,
  syncRedactExt,
  type SlideElement,
} from '@genoffice/pptx-engine'
import { runTxn } from '@genoffice/pptx-ops'
import type { RenderSlide } from '@genoffice/pptx-render'
import { createSlidesSkill, type DeckAccess } from '../src/renderer/ai/slides-skill'
import { sessions } from '../src/session'
import { createMockPort } from '../../../web/docs/bridge/testing/mock-port'
import { SLIDES_WEB_CAPABILITIES } from '../../../web/modules/slides/capabilities'
import { WEB_CLIENT_ID, createWebSlidesApi } from '../../../web/modules/slides/web-slides-api'

const FIT = 1280
const LABEL = 'client phone'
const SECRET = '0901234567'
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

/** page 1: a text box with a hidden word and a hidden picture; page 2: plain text */
async function markedDeck(): Promise<Uint8Array> {
  const opened = await openPptx(await createBlankPptx())
  const box = (slide: number, runs: { text: string; bold?: boolean }[]) => ({
    op: 'addElement',
    target: { slide },
    kind: 'textbox',
    offset: { x: 0, y: 0, cx: 1828800, cy: 914400 },
    paragraphs: [{ runs }],
  })
  runTxn(opened, { ops: [{ op: 'addBlankSlide', target: { slide: 0 } }] })
  const made = runTxn(opened, {
    ops: [
      box(0, [{ text: 'Call ' }, { text: SECRET, bold: true }]),
      box(1, [{ text: 'Open words 0901' }]),
      {
        op: 'addPicture',
        target: { slide: 0 },
        bytes: new Uint8Array(Buffer.from(PNG, 'base64')),
        ext: 'png',
        offset: { x: 0, y: 914400, cx: 914400, cy: 914400 },
      },
    ],
  })
  if (!made.applied) throw new Error(JSON.stringify(made.failures))
  const saved = await openPptx(await savePptx(opened))
  const first = saved.deck.slides[0]!.path
  const xml = saved.archive
    .readText(first)!
    .replace(/<a:r>(?:(?!<\/a:r>)[\s\S])*<\/a:r>/g, (run) =>
      run.includes(SECRET) ? syncRedactExt(run, 'a:rPr', LABEL) : run,
    )
    .replace(/<p:pic>[\s\S]*?<\/p:pic>/, (pic) => syncRedactExt(pic, 'p:spPr', 'logo'))
  saved.archive.entries.set(first, Buffer.from(xml, 'utf8'))
  return savePptx(saved)
}

const bytes = await markedDeck()

async function frame() {
  const mock = createMockPort()
  const file = mock.seed('deck.pptx', bytes)
  const { slidesApi: api } = createWebSlidesApi({
    client: mock.port,
    capabilities: { ...SLIDES_WEB_CAPABILITIES, save: true, saveAs: true },
  })
  mock.init({ documentId: file.fileId })
  const opened = await api.consumePendingOpen(FIT)
  if (!opened) throw new Error('the frame did not open the document')
  // something the person did and took back: their Redo has to outlive a refusal
  const added = await api.applyTxn({
    ops: [{ op: 'setNotes', target: { slide: 1 }, text: 'Said by the person' }],
  })
  if (!added?.applied) throw new Error(JSON.stringify(added?.failures))
  const slides = (await api.undo())!
  const session = () => sessions.get(WEB_CLIENT_ID)!
  const id = (type: SlideElement['type']) =>
    elementDurableId(
      session().opened.deck.slides[0]!.elements.find((e) =>
        type === 'text' ? 'text' in e && !!e.text : e.type === type,
      )!,
    )!
  return { api, slides, session, id }
}
type Frame = Awaited<ReturnType<typeof frame>>

/** the hidden word and picture are there, marked, and Redo still brings the person's edit back */
async function untouched({ api, session }: Frame): Promise<void> {
  const saved = await openPptx(await savePptx(session().opened))
  expect(saved.deck.slides).toHaveLength(2)
  const first = JSON.stringify(saved.deck.slides[0]!.elements)
  expect(first).toContain(SECRET)
  expect(first).toContain(`"redact":"${LABEL}"`)
  expect(first).toContain('"redact":"logo"')
  expect(session().undoStack).toHaveLength(0)
  expect(session().redoStack).toHaveLength(1)
  expect(await api.redo()).not.toBeNull()
}

async function generated(api: Frame['api']): Promise<string> {
  const r = await api.localGeneratePage({
    specJson: JSON.stringify({
      background: '#102030',
      elements: [
        {
          type: 'text',
          x: 80,
          y: 80,
          w: 800,
          h: 60,
          paragraphs: [{ runs: [{ text: 'GeneratedPage', sizePt: 24 }] }],
        },
      ],
    }),
  })
  if (!r.ok || !r.marker) throw new Error(`page generation failed: ${r.error}`)
  return r.marker
}

let f: Frame
beforeEach(async () => {
  f = await frame()
  ;(window as unknown as { slidesApi: unknown }).slidesApi = f.api
})
afterEach(() => {
  vi.restoreAllMocks()
  sessions.clear()
})

describe('landing', () => {
  it('a page is not generated over one with hidden words', async () => {
    const r = await f.api.landGeneratedPages([await generated(f.api)], FIT, 'replace_at', 0)
    expect(r).toEqual({ error: expect.stringContaining('withheld from the model') })
    await untouched(f)
  })

  it('a deck is not generated over one with hidden words', async () => {
    const r = await f.api.landGeneratedPages([await generated(f.api)], FIT, 'replace')
    expect(r).toEqual({ error: expect.stringContaining('withheld from the model') })
    await untouched(f)
  })

  it('pages are added, and the page without hidden words is generated anew', async () => {
    const marker = await generated(f.api)
    expect(await f.api.landGeneratedPages([marker], FIT, 'append')).toHaveProperty('slides')
    expect(await f.api.landGeneratedPages([marker], FIT, 'replace_at', 1)).toHaveProperty('slides')
  })

  it('the person takes a mark off as before', async () => {
    const r = await f.api.applyTxn({
      ops: [{ op: 'setRedaction', target: { slide: 0, el: f.id('picture') }, label: null }],
    })
    expect(r?.applied).toBe(true)
  })
})

describe("Mind's tools", () => {
  const writer = vi.fn(async () => ({ ok: true, marker: 'localpptx:x' }))
  const land = vi.fn(async () => ({ ok: true, pages: 1 }))
  const run = (name: string, input: Record<string, unknown>) => {
    let slides: RenderSlide[] = f.slides
    const access = {
      getSlides: () => slides,
      getCurrent: () => 0,
      getSelectedIds: () => [],
      applySlide: () => {},
      applyDeck: (all: RenderSlide[]) => (slides = all),
      fitWidthPx: FIT,
      isCloudPageGenEnabled: async () => false,
      generatePageLocal: writer,
      regenerateSlide: land,
      landGeneratedPages: land,
      resolveAttachmentImage: async () => ({ ok: true, base64: PNG, ext: 'png' }),
    } as unknown as DeckAccess
    return createSlidesSkill(access).executeTool!({ id: 't', name, input })
  }
  beforeEach(() => {
    writer.mockClear()
    land.mockClear()
  })

  const refused = async (r: { isError?: boolean; output: string }) => {
    expect(r.isError).toBe(true)
    expect(r.output).toContain('withheld from the model')
    expect(r.output).not.toContain(SECRET)
    expect(writer).not.toHaveBeenCalled()
    expect(land).not.toHaveBeenCalled()
    await untouched(f)
  }

  it('execute_slide_script: setText over a hidden word', async () => {
    const r = await run('execute_slide_script', {
      slideIndex: 0,
      code: `setText('${f.id('text')}', 'New words')`,
    })
    await refused(r)
  })

  it('execute_slide_script: the box is moved and made bold', async () => {
    const id = f.id('text')
    const r = await run('execute_slide_script', {
      slideIndex: 0,
      code: `moveBy('${id}', 10, 10); setStyle('${id}', { bold: true })`,
    })
    expect(r.isError, r.output).toBeFalsy()
  })

  it('apply_ops: the text written anew', async () => {
    const id = f.id('text')
    await refused(
      await run('apply_ops', {
        ops: [
          {
            op: 'setText',
            target: { slide: 0, el: id },
            paragraphs: [{ runs: [{ text: 'New words' }] }],
          },
        ],
      }),
    )
  })

  it('apply_ops: open words are replaced although a picture is hidden', async () => {
    const r = await run('apply_ops', {
      ops: [{ op: 'findReplace', find: 'Open', replace: 'New' }],
    })
    expect(r.isError, r.output).toBeFalsy()
  })

  it('apply_ops: a hidden word of another page does not stop a command held to one', async () => {
    const r = await run('apply_ops', {
      ops: [{ op: 'findReplace', find: '0901', replace: 'x', slideIndex: 1 }],
    })
    expect(r.isError, r.output).toBeFalsy()
    expect(JSON.stringify(f.session().opened.deck.slides[1]!.elements)).toContain('Open words x')
    expect(JSON.stringify(f.session().opened.deck.slides[0]!.elements)).toContain(SECRET)
  })

  it.each([
    ['its page', () => ({ slideIndex: 0 })],
    ['its box', () => ({ slideIndex: 0, elementId: f.slides[0]!.nodes[0]!.sourceId })],
    ['the first hit', () => ({ firstOnly: true })],
  ])('apply_ops: a part of a hidden word replaced by a command held to %s', async (_, held) => {
    const op = { op: 'findReplace', find: '0901', replace: 'x', ...held() }
    await refused(await run('apply_ops', { ops: [op] }))
  })

  it('apply_ops: a part of a hidden word replaced', async () => {
    await refused(
      await run('apply_ops', { ops: [{ op: 'findReplace', find: '0901', replace: 'x' }] }),
    )
  })

  it('apply_ops: the page deleted', async () => {
    await refused(await run('apply_ops', { ops: [{ op: 'deleteSlide', target: { slide: 0 } }] }))
  })

  it('apply_ops: the mark taken off a picture', async () => {
    const target = { slide: 0, el: f.id('picture') }
    await refused(await run('apply_ops', { ops: [{ op: 'setRedaction', target, label: null }] }))
  })

  it('replace_image over a hidden picture', async () => {
    const replace = vi.fn(async () => null)
    ;(window as unknown as { slidesApi: unknown }).slidesApi = {
      ...f.api,
      replacePictureUrl: replace,
    }
    const r = await run('replace_image', {
      slideIndex: 0,
      sourceId: f.id('picture'),
      url: 'attachment://new.png',
    })
    expect(replace).not.toHaveBeenCalled()
    await refused(r)
  })

  it('regenerate_slide asks for no page over hidden words', async () => {
    await refused(await run('regenerate_slide', { slideIndex: 0, brief: 'Three cards' }))
  })

  it('generate_deck asks for no deck over hidden words', async () => {
    const pages = [{ title: 'One', brief: 'Two lines', layout: 'text' }]
    await refused(await run('generate_deck', { topic: 'A talk', style: 'plain', pages }))
  })
})
