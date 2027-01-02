// @vitest-environment node
/**
 * What the close prompt and the recovery copy ask of a session: is anything unsaved.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openPptx, type TextElement } from '@genoffice/pptx-engine'
import {
  MemoryHostIO,
  callSessionHandler,
  createSession,
  sessions,
  type HandlerContext,
} from '../src/session'

const here = dirname(fileURLToPath(import.meta.url))
const FIXTURE = join(
  here,
  '..',
  '..',
  '..',
  'packages',
  'pptx-engine',
  'tests',
  'fixtures',
  '01_standard_business.pptx',
)
const FIT = 1280

afterAll(() => {
  sessions.clear()
})

async function openClient(clientId: number): Promise<HandlerContext> {
  const opened = await openPptx(new Uint8Array(readFileSync(FIXTURE)))
  createSession(clientId, { path: 'deck.pptx', opened, fitWidthPx: FIT })
  return { clientId, host: new MemoryHostIO() }
}

const firstText = (ctx: HandlerContext) =>
  sessions
    .get(ctx.clientId)!
    .opened.deck.slides[0]!.elements.find((e) => e.type === 'text' && !!e.text) as TextElement

const dirty = (ctx: HandlerContext) => callSessionHandler('slides:is-dirty', ctx)

const THEME = {
  name: 'Harness',
  colors: {
    dk1: '#000000',
    lt1: '#FFFFFF',
    dk2: '#1F2937',
    lt2: '#F3F4F6',
    accent1: '#2563EB',
    accent2: '#DC2626',
    accent3: '#16A34A',
    accent4: '#CA8A04',
    accent5: '#9333EA',
    accent6: '#0891B2',
    hlink: '#2563EB',
    folHlink: '#7C3AED',
  },
  fitWidthPx: FIT,
}

describe('unsaved work', () => {
  it('a text edit is still unsaved after the same theme is applied again', async () => {
    const ctx = await openClient(201)
    await callSessionHandler('slides:apply-theme', ctx, THEME)
    await callSessionHandler('slides:save', ctx)
    expect(await dirty(ctx)).toBe(false)

    const el = firstText(ctx)
    const edited = await callSessionHandler('slides:edit-text', ctx, {
      slideIndex: 0,
      sourceId: el.id,
      paragraphs: [{ runs: [{ text: 'not saved yet' }] }],
    })
    expect(edited).not.toBeNull()
    expect(await dirty(ctx)).toBe(true)

    await callSessionHandler('slides:apply-theme', ctx, THEME)
    expect(await dirty(ctx)).toBe(true)
  })

  it('a clean deck stays clean when its own theme is applied again', async () => {
    const ctx = await openClient(202)
    await callSessionHandler('slides:apply-theme', ctx, THEME)
    await callSessionHandler('slides:save', ctx)
    await callSessionHandler('slides:apply-theme', ctx, THEME)
    expect(await dirty(ctx)).toBe(false)
  })

  it('a border change alone is unsaved work', async () => {
    const ctx = await openClient(203)
    expect(await dirty(ctx)).toBe(false)
    const r = await callSessionHandler('slides:edit-stroke', ctx, {
      slideIndex: 0,
      sourceId: firstText(ctx).id,
      stroke: { color: '#FF0000', widthPt: 3 },
    })
    expect(r).not.toBeNull()
    expect(await dirty(ctx)).toBe(true)
  })
})
