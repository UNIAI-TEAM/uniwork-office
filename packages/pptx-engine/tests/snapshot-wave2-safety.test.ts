/**
 * What the snapshot port's new text, table, object and deck-setting code must not lose:
 * well-formed notes, cell text, other embedded files, trigger timing and deck lists.
 */
import { describe, expect, it } from 'vitest'
import {
  addElement,
  addOleObject,
  addTable,
  copyElementData,
  createBlankPptx,
  deleteSlide,
  duplicateSlide,
  editTableCellText,
  elementSpid,
  ensurePageMaster,
  getSlideAnimations,
  getSlideNotes,
  groupElements,
  mergeTableCells,
  openPptx,
  pasteElements,
  readOlePackage,
  savePptx,
  setCustomShows,
  setElementConnection,
  setOleObjectData,
  setSlideAnimations,
  setSlideNotes,
  solidPng,
  type OpenedPptx,
  type TableElement,
} from '../src/index'
import { writeReadOnlyRecommendedXml } from '../src/read-only-recommended'

const A14 = 'http://schemas.microsoft.com/office/drawing/2010/main'
const M = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
const MATH = `<a14:m xmlns:a14="${A14}"><m:oMath xmlns:m="${M}"><m:r><m:t>x</m:t></m:r></m:oMath></a14:m>`
const box = (x: number, y: number) => ({ x, y, cx: 900000, cy: 600000 })
const blank = async (): Promise<OpenedPptx> => openPptx(await createBlankPptx())
const reopen = async (opened: OpenedPptx) => openPptx(await savePptx(opened))
const text = (opened: OpenedPptx, path: string) => opened.archive.readText(path)!

describe('notes that hold an equation', () => {
  it('stay well-formed when edited again', async () => {
    const opened = await blank()
    setSlideNotes(opened, 0, 'first')
    const path = [...opened.archive.entries.keys()].find((p) =>
      /notesSlides\/notesSlide\d+\.xml$/.test(p),
    )!
    const withMath = text(opened, path).replace('<a:t>first</a:t></a:r>', (run) => run + MATH)
    opened.archive.entries.set(path, Buffer.from(withMath, 'utf8'))

    const slidePath = opened.deck.slides[0]!.path
    for (const line of ['second', 'third']) {
      setSlideNotes(opened, 0, `${getSlideNotes(opened.archive, slidePath)}\n${line}`)
    }
    const xml = text(opened, path)
    expect(xml).toContain('<m:t>x</m:t>')
    expect(xml).toContain('</mc:AlternateContent></p:spTree>')
  })
})

describe('merging a rectangle of cells', () => {
  async function table() {
    const opened = await blank()
    const r = addTable(opened, 0, { rows: 1, cols: 2, offset: box(1000000, 1000000) })!
    const el = () => opened.deck.slides[0]!.elements.find((e) => e.type === 'table') as TableElement
    const merge = () =>
      mergeTableCells(opened, 0, el().id, {
        kind: 'merge-range',
        row: 0,
        col: 0,
        row2: 0,
        col2: 1,
      })!
    const words = () =>
      el()
        .rows[0]![0]!.text!.paragraphs.map((p) => p.runs.map((x) => x.text).join(''))
        .join('|')
    const write = (col: number, value: string) =>
      editTableCellText(opened.deck.slides[0]!, r.elementId, 0, col, [{ runs: [{ text: value }] }])
    return { el, merge, words, write }
  }

  it('keeps $ patterns in the folded text as they are', async () => {
    const t = await table()
    t.write(0, 'A1')
    t.write(1, "cost $& $' $1")
    t.merge()
    expect(t.words()).toBe("A1|cost $& $' $1")
  })

  it('keeps the text when the first cell has no text body', async () => {
    const t = await table()
    t.write(1, 'Revenue')
    const el = t.el()
    el.anchor.originalXml = el.anchor.originalXml.replace(/<a:txBody>[\s\S]*?<\/a:txBody>/, '')
    t.merge()
    expect(t.words()).toBe('Revenue')
  })

  it('takes a first cell written as one empty tag', async () => {
    const t = await table()
    t.write(1, 'Revenue')
    const el = t.el()
    el.anchor.originalXml = el.anchor.originalXml.replace(/<a:tc>[\s\S]*?<\/a:tc>/, '<a:tc/>')
    t.merge()
    expect(t.words()).toBe('Revenue')
  })

  it('keeps a paragraph that is only an equation', async () => {
    const t = await table()
    t.write(0, 'A1')
    t.write(1, 'B1')
    const el = t.el()
    el.anchor.originalXml = el.anchor.originalXml.replace(
      /<a:p>(?:(?!<\/a:p>)[\s\S])*?<a:t>B1<\/a:t>[\s\S]*?<\/a:p>/,
      `<a:p>${MATH}</a:p>`,
    )
    t.merge()
    expect(t.el().anchor.originalXml).toContain('<m:t>x</m:t>')
  })
})

describe('writing back an embedded file', () => {
  it('refuses a group, which would take its first member', async () => {
    const opened = await blank()
    const add = (bytes: number, x: number) =>
      addOleObject(opened, 0, {
        bytes: new Uint8Array([0x50, 0x4b, 3, 4, bytes]),
        ext: 'docx',
        icon: solidPng(8, 4, [10, 20, 30]),
        offset: box(x, 1000000),
        content: { cx: 2000000, cy: 1000000 },
      })
    add(1, 1000000)
    add(2, 3000000)
    const saved = await reopen(opened)
    const ids = saved.deck.slides[0]!.elements.filter((e) => e.type === 'passthrough').map(
      (e) => e.id,
    )
    expect(groupElements(saved, 0, ids)).toBeTruthy()
    const slide = saved.deck.slides[0]!
    const group = slide.elements.find((e) => e.type === 'group')!
    expect(readOlePackage(saved, slide, group)).toBeNull()
    expect(setOleObjectData(saved, slide, group, new Uint8Array([0x50, 0x4b, 9]))).toBe(false)
  })
})

describe('effects a shape click starts', () => {
  it('keep their delay when the last effect of the slide order is removed', async () => {
    const opened = await blank()
    const slide = opened.deck.slides[0]!
    addElement(slide, { kind: 'rect', offset: box(1000000, 1000000) })
    addElement(slide, { kind: 'rect', offset: box(3000000, 1000000) })
    const saved = await reopen(opened)
    const [a, b] = saved.deck.slides[0]!.elements.filter((e) => e.type === 'shape').map((e) =>
      elementSpid(e)!,
    )
    const base = { effect: 'fade' as const, trigger: 'onClick' as const, durationMs: 500 }
    setSlideAnimations(saved.deck.slides[0]!, [
      { ...base, spid: a!, delayMs: 0 },
      { ...base, spid: b!, delayMs: 1500, triggerSpid: a! },
    ])
    // as PowerPoint writes it: the delay sits on the click group, not on the effect
    const again = await reopen(saved)
    const target = again.deck.slides[0]!
    target.bodySuffix = target.bodySuffix.replace(
      /(nodeType="interactiveSeq"[\s\S]*?<p:childTnLst><p:par><p:cTn\b[^>]*><p:stCondLst><p:cond delay=")0("[\s\S]*?<p:cond delay=")1500"/,
      '$11500$20"',
    )
    const before = /<p:seq[^>]*><p:cTn[^>]*interactiveSeq[\s\S]*?<\/p:seq>/.exec(
      target.bodySuffix,
    )![0]
    expect(before).toContain('delay="1500"')
    const triggered = getSlideAnimations(target).filter((x) => x.triggerSpid != null)
    setSlideAnimations(target, triggered)
    expect(target.bodySuffix).toContain(before)
  })
})

describe('build numbers of a kept trigger sequence', () => {
  it('follow each shape when one click animates two of them', async () => {
    const opened = await blank()
    const slide = opened.deck.slides[0]!
    for (const x of [1000000, 3000000, 5000000]) {
      addElement(slide, { kind: 'rect', offset: box(x, 1000000) })
    }
    const saved = await reopen(opened)
    const target = saved.deck.slides[0]!
    const [x, y, by] = target.elements.filter((e) => e.type === 'shape').map((e) => elementSpid(e)!)
    const base = { effect: 'fade' as const, durationMs: 500, delayMs: 0 }
    const triggered = [
      { ...base, spid: x!, trigger: 'onClick' as const, triggerSpid: by! },
      { ...base, spid: y!, trigger: 'withPrev' as const, triggerSpid: by! },
    ]
    setSlideAnimations(target, triggered)
    // a number may be written with a leading zero
    target.bodySuffix = target.bodySuffix.replace(/(<p:cTn\b[^>]*\bgrpId=")0"/g, '$100"')
    setSlideAnimations(target, [{ ...base, spid: x!, trigger: 'onClick' }, ...triggered])
    const trigger = /<p:seq[^>]*><p:cTn[^>]*interactiveSeq[\s\S]*?<\/p:seq>/.exec(
      target.bodySuffix,
    )![0]
    const groupOf = (spid: number) =>
      new RegExp(`grpId="(\\d+)"(?:(?!grpId=)[\\s\\S])*?spid="${spid}"`).exec(trigger)![1]
    expect([groupOf(x!), groupOf(y!)].map(Number)).toEqual([1, 0])
  })
})

describe('deck lists', () => {
  it('writes the read-only recommendation into the properties list, not a nested one', () => {
    const own = '<p:ext uri="{own}"/>'
    const nested = writeReadOnlyRecommendedXml(
      `<p:presentationPr><p:showPr><p:extLst>${own}</p:extLst></p:showPr></p:presentationPr>`,
      true,
    )
    expect(nested).toContain(`<p:showPr><p:extLst>${own}</p:extLst></p:showPr><p:extLst>`)
    const empty = writeReadOnlyRecommendedXml(
      '<p:presentationPr><p:extLst/></p:presentationPr>',
      true,
    )
    expect(empty.match(/<p:extLst\b/g)).toHaveLength(1)
    expect(empty).toContain('readonlyRecommended')
  })

  it('finds the last child past a comment that follows it', async () => {
    const out = writeReadOnlyRecommendedXml(
      '<p:presentationPr><p:extLst><p:ext uri="{own}"/></p:extLst><!-- c --></p:presentationPr>',
      true,
    )
    expect(out.match(/<p:extLst\b/g)).toHaveLength(1)
    const opened = await blank()
    const path = 'ppt/presentation.xml'
    const plain = text(opened, path).replace(
      /<p:defaultTextStyle\b[\s\S]*<\/p:defaultTextStyle>/,
      '',
    )
    opened.archive.entries.set(
      path,
      Buffer.from(plain.replace('</p:presentation>', '<p:extLst/><!-- c --></p:presentation>')),
    )
    expect(setCustomShows(opened, [{ id: 0, name: 'One', slideIndexes: [0] }])).toBe(true)
    expect(text(opened, path)).toContain('</p:custShowLst><p:extLst/>')
  })

  it('keeps a theme copy beside the theme, where its image targets hold', async () => {
    const opened = await blank()
    const theme = [...opened.archive.entries.keys()].find((p) =>
      /^ppt\/theme\/theme\d+\.xml$/.test(p),
    )!
    const master = [...opened.archive.entries.keys()].find((p) =>
      /slideMasters\/slideMaster\d+\.xml$/.test(p),
    )!
    const moved = 'ppt/theme/custom/theme1.xml'
    opened.archive.entries.set(moved, opened.archive.entries.get(theme)!)
    opened.archive.entries.delete(theme)
    const masterRels = master.replace('slideMasters/', 'slideMasters/_rels/') + '.rels'
    opened.archive.entries.set(
      masterRels,
      Buffer.from(
        text(opened, masterRels).replace(/Target="[^"]*theme\d+\.xml"/, `Target="/${moved}"`),
      ),
    )
    const added = ensurePageMaster(opened.archive, 'notes')!
    const used = [...opened.archive.readRels(added).values()].find((r) =>
      r.type.endsWith('/theme'),
    )!
    expect(used.target).toMatch(/theme\/custom\/theme\d+\.xml$/)
  })

  it('puts the first custom show at presentation level', async () => {
    const opened = await blank()
    const path = 'ppt/presentation.xml'
    const pres = text(opened, path).replace(
      /<p:sldId\b([^>]*?)\/>/,
      '<p:sldId$1><p:extLst><p:ext uri="{x}"/></p:extLst></p:sldId>',
    )
    const plain = pres.replace(/<p:defaultTextStyle\b[\s\S]*<\/p:defaultTextStyle>/, '')
    opened.archive.entries.set(
      path,
      Buffer.from(plain.replace('</p:presentation>', '<p:extLst/></p:presentation>'), 'utf8'),
    )
    expect(setCustomShows(opened, [{ id: 0, name: 'One', slideIndexes: [0] }])).toBe(true)
    expect(text(opened, path)).toMatch(/<\/p:custShowLst><p:extLst\/><\/p:presentation>/)
  })

  it('drops a show emptied by deleting its slide, however the entry is written', async () => {
    const opened = await blank()
    duplicateSlide(opened, 0)
    setCustomShows(opened, [{ id: 0, name: 'One', slideIndexes: [1] }])
    const path = 'ppt/presentation.xml'
    opened.archive.entries.set(
      path,
      Buffer.from(text(opened, path).replace(/<p:sld (r:id="[^"]+")\/>/, '<p:sld $1></p:sld>')),
    )
    expect(deleteSlide(opened, 1)).toBe(true)
    expect(text(opened, path)).not.toContain('custShow')
  })

  it('gives a new notes master the images its theme copy embeds', async () => {
    const opened = await blank()
    const theme = [...opened.archive.entries.keys()].find((p) =>
      /^ppt\/theme\/theme\d+\.xml$/.test(p),
    )!
    const rels = theme.replace('theme/', 'theme/_rels/') + '.rels'
    const image =
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/bg.png"/></Relationships>'
    opened.archive.entries.set(rels, Buffer.from(image))
    const master = ensurePageMaster(opened.archive, 'notes')!
    const used = [...opened.archive.readRels(master).values()].find((r) =>
      r.type.endsWith('/theme'),
    )!
    const copy = `ppt/theme/_rels/${used.target.split('/').pop()}.rels`
    expect(copy).not.toBe(rels)
    expect(opened.archive.readText(copy)).toBe(image)
  })
})

describe('pasting a connector', () => {
  it('drops or renumbers a glue written as an open and a close tag', async () => {
    const opened = await blank()
    const slide = opened.deck.slides[0]!
    const shape = addElement(slide, { kind: 'rect', offset: box(1000000, 1000000) })
    const line = addElement(slide, { kind: 'line', offset: box(3000000, 1000000) })
    expect(
      setElementConnection(slide, line.id, {
        start: { elementId: shape.id, idx: 1 },
      } as never),
    ).toBe(true)
    const saved = await reopen(opened)
    const connector = saved.deck.slides[0]!.elements.find((e) =>
      e.anchor.originalXml.includes('stCxn'),
    )!
    connector.anchor.originalXml = connector.anchor.originalXml.replace(
      /<a:stCxn\b([^>]*?)\/>/,
      '<a:stCxn$1></a:stCxn>',
    )
    const item = copyElementData(saved, saved.deck.slides[0]!, connector)
    const pasted = pasteElements(saved, 0, [item], { dx: 100, dy: 100 })!
    const copy = pasted.slide.elements.find((e) => e.id === pasted.elementIds[0])!
    // the shape stayed behind, so the copy is glued to nothing
    expect(copy.anchor.originalXml).not.toContain('stCxn')
  })
})
