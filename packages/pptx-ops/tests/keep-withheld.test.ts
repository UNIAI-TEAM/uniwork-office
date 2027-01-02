/**
 * `keepWithheld`: an op whose result has lost a withheld word or picture, or
 * the mark on it, is refused. Without it (the person's own edits) nothing is.
 */
import { describe, expect, it } from 'vitest'
import {
  createBlankPptx,
  elementDurableId,
  openPptx,
  redactExtXml,
  savePptx,
  setRedactExt,
  syncRedactExt,
  type OpenedPptx,
  type SlideElement,
} from '@genoffice/pptx-engine'
import { runTxn, type Op } from '../src'

const LABEL = 'client phone'
const SECRET = '0901234567'
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const bytes = (more: number[] = []) => new Uint8Array([...Buffer.from(PNG, 'base64'), ...more])
const frame = (y: number) => ({ x: 0, y, cx: 1828800, cy: 914400 })

/** page 1: text, table, picture and a group of two boxes, each with a hidden part; page 2: plain */
async function deck(): Promise<OpenedPptx> {
  const opened = await openPptx(await createBlankPptx())
  const target = { slide: 0 }
  const box = (y: number, runs: string[]): Op => ({
    op: 'addElement',
    target,
    kind: 'textbox',
    offset: frame(y),
    paragraphs: [{ runs: runs.map((text, i) => ({ text, bold: i === 1 })) }],
  })
  const made = runTxn(opened, {
    ops: [
      { op: 'addBlankSlide', target },
      box(0, ['Call ', `${SECRET}1`]),
      {
        op: 'addTable',
        target,
        rows: 2,
        cols: 2,
        offset: frame(914400),
      },
      { op: 'addPicture', target, bytes: bytes(), ext: 'png', offset: frame(1828800) },
      box(2743200, ['In a group ', `${SECRET}3`]),
      box(3657600, ['Beside it']),
      { op: 'setNotes', target, text: `Say ${SECRET}4` },
    ],
  })
  if (!made.applied) throw new Error(JSON.stringify(made.failures))
  const els = opened.deck.slides[0]!.elements.map((el) => el.id)
  const grouped = runTxn(opened, {
    ops: [
      {
        op: 'setTableCell',
        target: { slide: 0, el: els[1] },
        row: 1,
        col: 1,
        paragraphs: [{ runs: [{ text: `${SECRET}2` }] }],
      },
      { op: 'groupElements', target, els: els.slice(-2) },
    ],
  })
  if (!grouped.applied) throw new Error(JSON.stringify(grouped.failures))

  const saved = await openPptx(await savePptx(opened))
  for (const [path, data] of saved.archive.entries) {
    if (!/^ppt\/(slides|notesSlides)\/[^/]+\.xml$/.test(path)) continue
    const xml = Buffer.from(data as Uint8Array)
      .toString('utf8')
      .replace(/<a:r>(?:(?!<\/a:r>)[\s\S])*<\/a:r>/g, (run) => {
        if (!run.includes(SECRET)) return run
        if (!run.includes('<a:rPr'))
          return run.replace(
            '<a:r>',
            `<a:r><a:rPr><a:extLst>${redactExtXml(LABEL)}</a:extLst></a:rPr>`,
          )
        return run.replace(/<a:rPr\b[^>]*\/>|<a:rPr\b[\s\S]*?<\/a:rPr>/, (rPr) =>
          setRedactExt(rPr, LABEL),
        )
      })
      .replace(/<p:pic>[\s\S]*?<\/p:pic>/, (pic) => syncRedactExt(pic, 'p:spPr', 'logo'))
    saved.archive.entries.set(path, Buffer.from(xml, 'utf8'))
  }
  return openPptx(await savePptx(saved))
}

const el = (opened: OpenedPptx, type: SlideElement['type']) =>
  opened.deck.slides[0]!.elements.find((e) => e.type === type)!.id
const textId = (opened: OpenedPptx) =>
  opened.deck.slides[0]!.elements.find((e) => 'text' in e && !!e.text)!.id
/** every slide and notes page as it would be saved */
const state = async (opened: OpenedPptx) => {
  const { archive } = await openPptx(await savePptx(opened))
  return [...archive.entries.keys()]
    .filter((path) => /^ppt\/(slides|notesSlides)\/[^/]+\.xml$/.test(path))
    .map((path) => archive.readText(path))
    .join('\n')
}

const paragraphs = [{ runs: [{ text: 'New words' }] }]
const at = (id: string) => ({ slide: 0, el: id })

const LOSES: [string, (opened: OpenedPptx) => Op][] = [
  ['text written anew', (d) => ({ op: 'setText', target: at(textId(d)), paragraphs })],
  [
    'the mark taken off and the words kept',
    (d) => ({
      op: 'setText',
      target: at(textId(d)),
      paragraphs: [{ runs: [{ text: `${SECRET}1`, srcRun: 1, redact: null }] }],
    }),
  ],
  ['the element deleted', (d) => ({ op: 'deleteElement', target: at(textId(d)) })],
  [
    'a table cell written anew',
    (d) => ({ op: 'setTableCell', target: at(el(d, 'table')), row: 1, col: 1, paragraphs }),
  ],
  [
    'a table row deleted',
    (d) => ({ op: 'tableStructure', target: at(el(d, 'table')), kind: 'delete-row', index: 1 }),
  ],
  [
    'a table column deleted',
    (d) => ({ op: 'tableStructure', target: at(el(d, 'table')), kind: 'delete-col', index: 1 }),
  ],
  ['the table deleted', (d) => ({ op: 'deleteElement', target: at(el(d, 'table')) })],
  ['the group deleted', (d) => ({ op: 'deleteElement', target: at(el(d, 'group')) })],
  [
    'the picture replaced',
    (d) => ({
      op: 'replacePicture',
      target: at(el(d, 'picture')),
      bytes: bytes([0]),
      ext: 'png',
    }),
  ],
  [
    'the mark taken off a picture',
    (d) => ({ op: 'setRedaction', target: at(el(d, 'picture')), label: null }),
  ],
  ['the page deleted', () => ({ op: 'deleteSlide', target: { slide: 0 } })],
  ['the speaker notes written anew', () => ({ op: 'setNotes', target: { slide: 0 }, text: 'New' })],
  ['part of a hidden word replaced', () => ({ op: 'findReplace', find: '0901', replace: '0902' })],
]

describe('keepWithheld', () => {
  for (const isolation of ['atomic', 'per_op'] as const) {
    it.each(LOSES)(`refuses %s (${isolation})`, async (_name, make) => {
      const opened = await deck()
      const before = await state(opened)
      const r = runTxn(opened, { ops: [make(opened)], isolation, keepWithheld: true })
      expect(r.applied).toBe(false)
      expect(r.failures?.[0]?.error).toContain('withheld from the model')
      expect(r.failures?.[0]?.error).not.toContain(SECRET)
      expect(await state(opened)).toBe(before)
    })
  }

  it.each(LOSES)('leaves it to the person: %s', async (_name, make) => {
    const opened = await deck()
    expect(runTxn(opened, { ops: [make(opened)] }).applied).toBe(true)
  })

  it('lets through what keeps every hidden word', async () => {
    const opened = await deck()
    // the table and the group get new ids on the way, so by name
    const named = (type: SlideElement['type']) => {
      const found = opened.deck.slides[0]!.elements.find((e) => e.type === type)!
      return { slide: 0, el: elementDurableId(found)! }
    }
    const table = named('table')
    const r = runTxn(opened, {
      keepWithheld: true,
      ops: [
        { op: 'setTransform', target: at(textId(opened)), box: frame(100) },
        { op: 'setFont', target: at(textId(opened)), font: { bold: true } },
        { op: 'setTableCell', target: table, row: 1, col: 0, paragraphs },
        { op: 'tableStructure', target: table, kind: 'insert-row', index: 0 },
        { op: 'tableStructure', target: table, kind: 'delete-row', index: 0 },
        // the joined cell takes the hidden word over, marked
        { op: 'tableMerge', target: table, kind: 'merge-range', row: 0, col: 1, row2: 1, col2: 1 },
        { op: 'ungroupElement', target: named('group') },
        { op: 'duplicateSlide', target: { slide: 0 } },
        { op: 'moveSlide', target: { slide: 0 }, to: 2 },
        { op: 'setNotes', target: { slide: 1 }, text: 'New' },
      ],
    })
    expect(r.failures?.map((f) => f.error)).toBeUndefined()
    expect(r.applied).toBe(true)
  })

  it('per_op: the ops around a refused one stay', async () => {
    const opened = await deck()
    const r = runTxn(opened, {
      isolation: 'per_op',
      keepWithheld: true,
      ops: [
        { op: 'setNotes', target: { slide: 1 }, text: 'Kept note' },
        { op: 'deleteSlide', target: { slide: 0 } },
      ],
    })
    expect(r.applied).toBe(true)
    expect(r.failures?.map((f) => f.index)).toEqual([1])
    expect(opened.deck.slides).toHaveLength(2)
  })
})
