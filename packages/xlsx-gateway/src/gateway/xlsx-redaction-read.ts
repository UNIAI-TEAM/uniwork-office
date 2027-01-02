/// Which cells of a workbook are withheld from the model, and whether the file
/// can be believed about it.
///
/// The record (`xl/gxRedactions.json`) and its copy in the defined names hold
/// addresses. Another program moves the cells and leaves both as they are: Excel
/// keeps the record byte for byte when a row is inserted, rows are sorted or a
/// sheet gets another name. The cells they name are then others, and the withheld
/// ones are open. `placesAreRight` is the one place that decides about this.
///
/// Main, the web frame and the writer all ask here, over the file as it was
/// opened: an edit must not make a wrong place look right.

import { parseSheetElements, readAttribute } from './xlsx-sheets'
import { worksheetPartPath, worksheetTargets } from './xlsx-sheet-path'
import { parseStylesheetFormats } from './xlsx-style-read'
import { redactionNoteFits, type CrcOf } from './xlsx-redaction-note'
import {
  hasPlacesUnknownSign,
  parseRedactionPart,
  readRedactionNames,
  REDACTION_FILL,
  REDACTION_PART_PATH,
  type RedactionMark,
  type SheetRedactionState,
} from './xlsx-redaction'

const WORKBOOK_PATH = 'xl/workbook.xml'
const WORKBOOK_RELS_PATH = 'xl/_rels/workbook.xml.rels'
const STYLES_PATH = 'xl/styles.xml'

/// The parts of a package, decoded as `decodeOoxmlPart` does.
export interface RedactionSource {
  has(path: string): Promise<boolean>
  readText(path: string): Promise<string>
  /// The CRC-32 in the zip directory. Without it no note can be checked.
  crcOf?: CrcOf | undefined
}

/**
 * - `absent`: nothing is withheld.
 * - `ok`: these cells are. `source` says which copy answered.
 * - `places-unknown`: something is withheld, and the file is not sure where.
 *   `states` is what it points at, on sheets that exist.
 * - `unreadable`: there is a record this version does not understand.
 */
export type RedactionPartRead =
  | { readonly status: 'absent' }
  | {
      readonly status: 'ok'
      readonly states: readonly SheetRedactionState[]
      readonly source: 'part' | 'mirror'
    }
  | { readonly status: 'places-unknown'; readonly states: readonly SheetRedactionState[] }
  | { readonly status: 'unreadable'; readonly error: string }

/**
 * The record wins while it can be read, the names stand in for it. Any failure
 * once something is known to be there is `unreadable`: not knowing what is
 * withheld must never be read as "nothing is".
 */
export async function readRedactions(source: RedactionSource): Promise<RedactionPartRead> {
  try {
    const workbookXml = await source.readText(WORKBOOK_PATH)
    const sheetNames = parseSheetElements(workbookXml).map((sheet) => sheet.name)
    const part = await readPart(source)
    const unknown = (): RedactionPartRead => ({
      status: 'places-unknown',
      states: pointedAt(
        part !== null && 'states' in part ? part.states : [],
        readRedactionNames(workbookXml, sheetNames, true).states,
        sheetNames,
      ),
    })
    // before anything else: a file with the sign may hold names that fit nothing
    if (hasPlacesUnknownSign(workbookXml)) return unknown()

    let states: readonly SheetRedactionState[]
    if (part !== null && 'states' in part) {
      states = part.states
    } else {
      let names
      try {
        names = readRedactionNames(workbookXml, sheetNames)
      } catch (error) {
        // the record's own error says what is wrong with the file
        if (part === null) throw error
        return { status: 'unreadable', error: part.error }
      }
      if (names.astray !== null) return unknown()
      states = names.states
      if (states.length === 0 && part !== null) return { status: 'unreadable', error: part.error }
      if (states.length === 0) return { status: 'absent' }
    }
    const fromRecord = part !== null && 'states' in part
    if (!(await placesAreRight(source, workbookXml, states, fromRecord))) return unknown()
    return { status: 'ok', states, source: fromRecord ? 'part' : 'mirror' }
  } catch (error) {
    return { status: 'unreadable', error: messageOf(error) }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function readPart(
  source: RedactionSource,
): Promise<{ states: SheetRedactionState[] } | { error: string } | null> {
  if (!(await source.has(REDACTION_PART_PATH))) return null
  try {
    return { states: parseRedactionPart(await source.readText(REDACTION_PART_PATH)) }
  } catch (error) {
    return { error: messageOf(error) }
  }
}

/** What either copy names, once each: a sheet renamed elsewhere is only found by the names. */
function pointedAt(
  record: readonly SheetRedactionState[],
  names: readonly SheetRedactionState[],
  sheetNames: readonly string[],
): SheetRedactionState[] {
  return sheetNames.flatMap((sheetName) => {
    const marks = new Map<string, RedactionMark>()
    for (const state of [...record, ...names]) {
      if (state.sheetName !== sheetName) continue
      for (const mark of state.marks) {
        const key = [mark.startRow, mark.endRow, mark.startColumn, mark.endColumn].join()
        if (!marks.has(key)) marks.set(key, mark)
      }
    }
    return marks.size === 0 ? [] : [{ sheetName, marks: [...marks.values()] }]
  })
}

/**
 * Whether the cells `states` names are still the ones the person hid. Either the
 * record was written with just these sheets, or every cell it names has the fill
 * of a withheld one, in itself or from its row or column. What cannot be judged
 * is not right.
 */
async function placesAreRight(
  source: RedactionSource,
  workbookXml: string,
  states: readonly SheetRedactionState[],
  fromRecord: boolean,
): Promise<boolean> {
  const marked = states.filter((state) => state.marks.length > 0)
  if (marked.length === 0) return true
  try {
    if (fromRecord && (await redactionNoteFits(source))) return true
    const formats = parseStylesheetFormats(await source.readText(STYLES_PATH))
    const filled = formats.xfs.map(({ fillId }) => {
      const fill = formats.fills[fillId]
      return !!fill && 'fg' in fill && fill.pattern === 'solid' && fill.fg === REDACTION_FILL
    })
    if (!filled.includes(true)) return false
    const targets = new Map(worksheetTargets(await source.readText(WORKBOOK_RELS_PATH)))
    const sheets = new Map(
      parseSheetElements(workbookXml).map((sheet) => [sheet.name, sheet.relationshipId]),
    )
    for (const { sheetName, marks } of marked) {
      const target = targets.get(sheets.get(sheetName) ?? '')
      if (target === undefined) return false
      const xml = await source.readText(worksheetPartPath(target))
      if (!everyCellFilled(xml, marks, (style) => filled[style] === true)) return false
    }
    return true
  } catch (error) {
    console.warn('[xlsx] cannot tell whether the withheld cells are still where they were', error)
    return false
  }
}

function everyCellFilled(
  sheetXml: string,
  marks: readonly RedactionMark[],
  filled: (style: number) => boolean,
): boolean {
  const start = /<sheetData\b[^>]*>/.exec(sheetXml)
  if (!start) return false
  const columns = [...sheetXml.slice(0, start.index).matchAll(/<col\b[^>]*>/g)].map(([tag]) => ({
    min: numberOf(tag, 'min') - 1,
    max: numberOf(tag, 'max') - 1,
    filled: filled(numberOf(tag, 'style')),
  }))
  const columnFilled = (column: number): boolean =>
    columns.some((entry) => entry.filled && column >= entry.min && column <= entry.max)

  const waiting = [...marks].sort((left, right) => left.startRow - right.startRow)
  const rowsSeen = new Map<RedactionMark, number>()
  let taken = 0
  let here: RedactionMark[] = []
  let row = -1
  if (!start[0].endsWith('/>')) {
    const rows = /<row\b[^>]*>|<\/sheetData>/g
    rows.lastIndex = start.index + start[0].length
    for (
      let match = rows.exec(sheetXml);
      match?.[0].startsWith('<row');
      match = rows.exec(sheetXml)
    ) {
      const [tag] = match
      const given = readAttribute(tag, 'r')
      const next = given === undefined ? row + 1 : Number(given) - 1
      // rows in another order than theirs cannot be followed
      if (!(next > row)) return false
      row = next
      const content = rows.lastIndex
      const empty = tag.endsWith('/>')
      const end = empty ? content : sheetXml.indexOf('</row>', content)
      if (end < 0) return false
      rows.lastIndex = end
      here = here.filter((mark) => mark.endRow >= row)
      for (; waiting[taken] && waiting[taken]!.startRow <= row; taken += 1) {
        if (waiting[taken]!.endRow >= row) here.push(waiting[taken]!)
      }
      if (here.length === 0) continue
      const rowStyle = /^(?:1|true)$/.test(readAttribute(tag, 'customFormat') ?? '')
        ? filled(numberOf(tag, 's'))
        : null
      const cells = empty
        ? new Map<number, boolean>()
        : cellsOf(sheetXml.slice(content, end), filled)
      for (const mark of here) {
        for (let column = mark.startColumn; column <= mark.endColumn; column += 1) {
          if (!(cells.get(column) ?? rowStyle ?? columnFilled(column))) return false
        }
        rowsSeen.set(mark, (rowsSeen.get(mark) ?? 0) + 1)
      }
    }
  }
  // rows that are not written have only what their columns give them
  return marks.every((mark) => {
    if (rowsSeen.get(mark) === mark.endRow - mark.startRow + 1) return true
    for (let column = mark.startColumn; column <= mark.endColumn; column += 1) {
      if (!columnFilled(column)) return false
    }
    return true
  })
}

function cellsOf(rowXml: string, filled: (style: number) => boolean): Map<number, boolean> {
  const cells = new Map<number, boolean>()
  let column = -1
  for (const [tag] of rowXml.matchAll(/<c\b[^>]*>/g)) {
    const letters = /^[A-Z]+/.exec(readAttribute(tag, 'r') ?? '')?.[0]
    column =
      letters === undefined
        ? column + 1
        : [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1
    cells.set(column, filled(numberOf(tag, 's')))
  }
  return cells
}

function numberOf(tag: string, name: string): number {
  return Number(readAttribute(tag, name) ?? 0)
}
