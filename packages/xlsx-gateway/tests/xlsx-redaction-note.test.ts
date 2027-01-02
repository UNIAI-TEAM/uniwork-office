/** The note in the record: when it fits, and when a save may write one. */
import { crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { MutationPlan } from '../src/gateway/xlsx-gateway'
import {
  applyRedactionNameMirror,
  parseRedactionPart,
  REDACTION_PART_PATH,
  serializeRedactionPart,
  setPlacesUnknownSign,
  type SheetRedactionState,
} from '../src/gateway/xlsx-redaction'
import { savesSameCells, withRedactionNote } from '../src/gateway/xlsx-redaction-note'
import { readRedactions } from '../src/gateway/xlsx-redaction-read'

type Files = Record<string, string>
const A1: SheetRedactionState[] = [
  {
    sheetName: 'Data',
    marks: [{ startRow: 0, startColumn: 0, endRow: 0, endColumn: 0, label: 'phone' }],
  },
]
const BOOK = 'xl/workbook.xml'
const SHEET = 'xl/worksheets/sheet1.xml'
/** No cell has the colour of a hidden one: only a note that fits makes this file trusted. */
const PLAIN: Files = {
  [BOOK]: applyRedactionNameMirror(
    '<workbook><sheets><sheet name="Data" sheetId="1" r:id="rId1"/>' +
      '<sheet name="Other" sheetId="2" r:id="rId2"/></sheets></workbook>',
    A1,
    ['Data', 'Other'],
  ),
  'xl/_rels/workbook.xml.rels':
    '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
  'xl/styles.xml':
    '<styleSheet><fills><fill/></fills><cellXfs><xf fillId="0"/></cellXfs></styleSheet>',
  [SHEET]: '<worksheet><sheetData><row r="1"><c r="A1"/></row></sheetData></worksheet>',
  'xl/worksheets/sheet2.xml': '<worksheet><sheetData/></worksheet>',
  [REDACTION_PART_PATH]: serializeRedactionPart(A1),
}

const sourceOf = (files: Files) => ({
  has: async (path: string) => path in files,
  readText: async (path: string) => {
    if (!(path in files)) throw new Error(`Workbook is missing ${path}.`)
    return files[path]!
  },
  crcOf: (path: string) => (path in files ? crc32(files[path]!) : undefined),
})
const status = async (files: Files) => (await readRedactions(sourceOf(files))).status

/** The file after a save that wrote `written` and took `removed` away. */
async function saved(
  files: Files,
  written: Files,
  { sameCells = true, removed = [] as string[] } = {},
): Promise<Files> {
  const isNew = (path: string) => !(path in files)
  const entries = Object.entries(written)
  const plan: MutationPlan = {
    replaced: new Map(entries.filter(([path]) => !isNew(path))),
    added: new Map(entries.filter(([path]) => isNew(path))),
    addedBinary: new Map(),
    touchedEntries: Object.keys(written).filter((path) => !isNew(path)),
    addedEntries: Object.keys(written).filter(isNew),
    removedEntries: removed,
  }
  const noted = await withRedactionNote(plan, sourceOf(files), sameCells)
  expect([...noted.replaced.keys()].sort()).toEqual([...noted.touchedEntries].sort())
  expect([...noted.added.keys()]).toEqual(noted.addedEntries)
  const after = { ...files, ...Object.fromEntries([...noted.replaced, ...noted.added]) }
  for (const path of removed) delete after[path]
  return after
}
const record = (files: Files) => JSON.parse(files[REDACTION_PART_PATH]!) as Record<string, unknown>
const withParts = (files: Files, parts: unknown): Files => ({
  ...files,
  [REDACTION_PART_PATH]: JSON.stringify({ ...record(files), parts }),
})
const RECORD = { [REDACTION_PART_PATH]: PLAIN[REDACTION_PART_PATH]! }

describe('a note in the record', () => {
  it('names the workbook and every sheet as the zip has them, and beats the colours', async () => {
    expect(await status(PLAIN)).toBe('places-unknown')
    const file = await saved(PLAIN, RECORD)
    const hex = (path: string) => crc32(PLAIN[path]!).toString(16).padStart(8, '0')
    expect(record(file)).toEqual({
      ...record(PLAIN),
      parts: {
        [BOOK]: hex(BOOK),
        [SHEET]: hex(SHEET),
        'xl/worksheets/sheet2.xml': hex('xl/worksheets/sheet2.xml'),
      },
    })
    expect(await readRedactions(sourceOf(file))).toEqual({
      status: 'ok',
      source: 'part',
      states: parseRedactionPart(PLAIN[REDACTION_PART_PATH]!),
    })
  })

  it('does not fit once a sheet or the workbook is another one', async () => {
    const file = await saved(PLAIN, RECORD)
    for (const path of [BOOK, SHEET, 'xl/worksheets/sheet2.xml']) {
      expect(await status({ ...file, [path]: `${file[path]} ` })).toBe('places-unknown')
    }
    expect(await status({ ...file, 'xl/styles.xml': `${file['xl/styles.xml']} ` })).toBe('ok')
  })

  it('does not fit when a part is missing, too many, or no such value', async () => {
    const file = await saved(PLAIN, RECORD)
    const parts = record(file).parts as Record<string, string>
    const { [SHEET]: crc, ...fewer } = parts
    const odd = [
      fewer,
      { ...parts, 'xl/styles.xml': crc32(PLAIN['xl/styles.xml']!).toString(16).padStart(8, '0') },
      { ...parts, [SHEET]: crc!.toUpperCase().replace(/^/, '0') },
      { ...parts, [SHEET]: crc32(PLAIN[SHEET]!) },
      { ...fewer, 'xl/worksheets/Sheet1.xml': crc },
      ...[{}, [], null, 'x', 1],
    ]
    for (const note of odd) expect(await status(withParts(file, note))).toBe('places-unknown')
  })

  it('that does not fit closes no file whose cells have the colour', async () => {
    const coloured = {
      ...PLAIN,
      'xl/styles.xml': PLAIN['xl/styles.xml']!.replace(
        '<fill/>',
        '<fill><patternFill patternType="solid"><fgColor rgb="FFE8E1F5"/></patternFill></fill>',
      ),
    }
    expect(await status(withParts(coloured, {}))).toBe('ok')
  })

  it('opens no file with the sign, and is not written beside one', async () => {
    const book = setPlacesUnknownSign(PLAIN[BOOK]!, true)
    const file = await saved(PLAIN, { ...RECORD, [BOOK]: book })
    expect(record(file)).not.toHaveProperty('parts')
    const parts = record(await saved(PLAIN, RECORD)).parts as Files
    const forged = { ...parts, [BOOK]: crc32(book).toString(16).padStart(8, '0') }
    expect(await status(withParts({ ...PLAIN, [BOOK]: book }, forged))).toBe('places-unknown')
  })

  it('without a record there is none', async () => {
    const { [REDACTION_PART_PATH]: _, ...bare } = PLAIN
    expect(await saved(bare, { [SHEET]: '<worksheet/>' })).not.toHaveProperty([REDACTION_PART_PATH])
    const gone = await saved(PLAIN, {}, { removed: [REDACTION_PART_PATH] })
    expect(gone).not.toHaveProperty([REDACTION_PART_PATH])
  })
})

describe('a save that leaves the record as it is', () => {
  const edit = { [SHEET]: PLAIN[SHEET]!.replace('"A1"', '"A1" t="n"') }

  it('makes the note anew when it fitted, for values written at the same places', async () => {
    const file = await saved(await saved(PLAIN, RECORD), edit)
    expect(file[SHEET]).toBe(edit[SHEET])
    expect(await status(file)).toBe('ok')
  })

  it('makes none when it did not fit, or there was none', async () => {
    expect(await status(await saved(PLAIN, edit))).toBe('places-unknown')
    const moved = { ...(await saved(PLAIN, RECORD)), [SHEET]: '<worksheet> </worksheet>' }
    expect(await status(await saved(moved, edit))).toBe('places-unknown')
  })

  it('makes none when cells or sheets move', async () => {
    const file = await saved(await saved(PLAIN, RECORD), edit, { sameCells: false })
    expect(await status(file)).toBe('places-unknown')
    const none = { renames: [], additions: [], removals: [] }
    expect(savesSameCells()).toBe(true)
    expect(savesSameCells([], none)).toBe(true)
    expect(savesSameCells([{}], none)).toBe(false)
    expect(savesSameCells([], { ...none, renames: [{}] as never })).toBe(false)
    expect(savesSameCells([], { ...none, additions: [{}] as never })).toBe(false)
    expect(savesSameCells([], { ...none, removals: [{}] as never })).toBe(false)
  })
})

it('a sheet of several million characters, with pairs across the pieces, gets the CRC of its UTF-8', async () => {
  for (const lead of ['', 'x']) {
    const text = `${lead}${'😀é'.repeat(800_000)}`
    const file = await saved(PLAIN, { ...RECORD, [SHEET]: text })
    expect((record(file).parts as Files)[SHEET]).toBe(crc32(text).toString(16).padStart(8, '0'))
  }
})
