/** When the record of the withheld cells, or its copy in the names, is believed. */
import { describe, expect, it } from 'vitest'
import {
  applyRedactionNameMirror,
  hasPlacesUnknownSign,
  REDACTION_PART_PATH,
  serializeRedactionPart,
  setPlacesUnknownSign,
  type SheetRedactionState,
} from '../src/gateway/xlsx-redaction'
import { readRedactions } from '../src/gateway/xlsx-redaction-read'

const FILL = '<fill><patternFill patternType="solid"><fgColor rgb="FFe8e1f5"/></patternFill></fill>'
const STYLES =
  '<styleSheet><fills count="2"><fill/>' +
  `${FILL}</fills><cellXfs count="2"><xf fillId="0"/><xf fillId="1"/></cellXfs></styleSheet>`
const RELS =
  '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/>' +
  '<Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>'
const workbook = (...names: string[]) =>
  `<workbook><sheets>${names
    .map((name, at) => `<sheet name="${name}" sheetId="${at + 1}" r:id="rId${at + 1}"/>`)
    .join('')}</sheets></workbook>`
const sheet = (rows: string, columns = '') =>
  `<worksheet><cols>${columns}</cols><sheetData>${rows}</sheetData></worksheet>`
const marks = (...areas: [number, number, number, number][]): SheetRedactionState[] => [
  {
    sheetName: 'Data',
    marks: areas.map(([startRow, startColumn, endRow, endColumn]) => ({
      ...{ startRow, startColumn, endRow, endColumn },
      label: 'phone',
    })),
  },
]
const A1A2 = marks([0, 0, 1, 0])
const BOTH = '<row r="1"><c r="A1" s="1"/></row><row r="2"><c r="A2" s="1"/></row>'

/** `names`: the file has its marks in the defined names only. */
function read(
  states: SheetRedactionState[],
  sheetXml: string,
  {
    names = false,
    book = workbook('Data', 'Other'),
    ...parts
  }: Record<string, unknown> & { names?: boolean; book?: string } = {},
) {
  const files: Record<string, unknown> = {
    'xl/workbook.xml': names ? applyRedactionNameMirror(book, states, ['Data', 'Other']) : book,
    'xl/_rels/workbook.xml.rels': RELS,
    'xl/styles.xml': STYLES,
    'xl/worksheets/sheet1.xml': sheetXml,
    'xl/worksheets/sheet2.xml': sheet(''),
    ...(names ? {} : { [REDACTION_PART_PATH]: serializeRedactionPart(states) }),
    ...parts,
  }
  return readRedactions({
    has: async (path) => files[path] !== undefined,
    readText: async (path) => {
      if (typeof files[path] !== 'string') throw new Error(`Workbook is missing ${path}.`)
      return files[path]
    },
  })
}

describe.each([false, true])('the cells the file names (names only: %s)', (names) => {
  const status = async (states: SheetRedactionState[], xml: string, parts = {}) =>
    (await read(states, xml, { names, ...parts })).status

  it('are believed when every one has the fill', async () => {
    expect(await status(A1A2, sheet(BOTH))).toBe('ok')
  })

  it('are not when one has lost it, or is not written at all', async () => {
    expect(await status(A1A2, sheet(BOTH.replace('"A2" s="1"', '"A2"')))).toBe('places-unknown')
    expect(await status(A1A2, sheet('<row r="1"><c r="A1" s="1"/></row>'))).toBe('places-unknown')
    expect(await status(A1A2, sheet(BOTH.replace('<c r="A2" s="1"/>', '')))).toBe('places-unknown')
    expect(await status(A1A2, '<worksheet><sheetData/></worksheet>')).toBe('places-unknown')
  })

  it('a row or a column gives the fill to cells that are not written, not to others', async () => {
    const column = '<col min="1" max="2" style="1"/>'
    expect(await status(marks([0, 0, 999, 1]), sheet('', column))).toBe('ok')
    expect(await status(marks([0, 0, 999, 2]), sheet('', column))).toBe('places-unknown')
    expect(await status(A1A2, sheet('<row r="2"><c r="A2"/></row>', column))).toBe('places-unknown')
    const row = '<row r="1" s="1" customFormat="1"/>'
    expect(await status(marks([0, 0, 0, 25]), sheet(row))).toBe('ok')
    expect(await status(marks([0, 0, 0, 25]), sheet('<row r="1" s="1"/>'))).toBe('places-unknown')
  })

  it('overlapping marks, rows before and after, and cells without an address', async () => {
    const xml = sheet(
      `<row><c s="1"/><c/></row><row><c s="1"/><c s="1"/></row><row r="9"><c r="A9"/></row>`,
    )
    expect(await status(marks([0, 0, 1, 0], [1, 0, 1, 1]), xml)).toBe('ok')
    expect(await status(marks([0, 0, 1, 1]), xml)).toBe('places-unknown')
  })

  it('what cannot be judged is not believed', async () => {
    expect(await status(A1A2, sheet(BOTH), { 'xl/styles.xml': undefined })).toBe('places-unknown')
    expect(await status(A1A2, sheet(BOTH), { 'xl/worksheets/sheet1.xml': undefined })).toBe(
      'places-unknown',
    )
  })

  it('the sign closes the file whatever else it says', async () => {
    const book = setPlacesUnknownSign(workbook('Data', 'Other'), true)
    expect(await read(A1A2, sheet(BOTH), { names, book })).toMatchObject({
      status: 'places-unknown',
      states: A1A2,
    })
    expect(await status([], sheet(''), { book })).toBe('places-unknown')
  })
})

describe('what the file points at', () => {
  it('a sheet renamed elsewhere is found by the names, which count sheets', async () => {
    const renamed = applyRedactionNameMirror(workbook('Clients', 'Other'), A1A2, ['Data', 'Other'])
    expect(await read(A1A2, sheet(BOTH), { 'xl/workbook.xml': renamed })).toEqual({
      status: 'places-unknown',
      states: [{ sheetName: 'Clients', marks: A1A2[0]!.marks }],
    })
  })

  it('a name for a sheet that is gone closes the file, and is left out', async () => {
    const gone = applyRedactionNameMirror(workbook('Data'), marks([0, 0, 1, 0]), ['x', 'y', 'Data'])
    expect(await read([], sheet(BOTH), { 'xl/workbook.xml': gone, names: true })).toEqual({
      status: 'places-unknown',
      states: [],
    })
  })

  it('a name this version cannot read is no such case without the sign', async () => {
    const strange = applyRedactionNameMirror(workbook('Data'), A1A2, ['Data']).replace(
      '{""v"":1',
      '{""v"":2',
    )
    const status = async (book: string) =>
      (await read([], sheet(BOTH), { 'xl/workbook.xml': book, names: true })).status
    expect(await status(strange)).toBe('unreadable')
    expect(await status(setPlacesUnknownSign(strange, true))).toBe('places-unknown')
  })
})

describe('the sign', () => {
  it('is read without regard to case, hidden or not, and taken away whole', () => {
    const plain = workbook('Data')
    const other = '<definedName name="_GXREDACTIONPLACESUNKNOWN">1</definedName>'
    const file = plain.replace('</sheets>', `</sheets><definedNames>${other}</definedNames>`)
    expect(hasPlacesUnknownSign(file)).toBe(true)
    expect(setPlacesUnknownSign(file, true)).toBe(file)
    expect(setPlacesUnknownSign(file, false)).toBe(plain)
    expect(hasPlacesUnknownSign(applyRedactionNameMirror(plain, A1A2, ['Data']))).toBe(false)
  })
})
