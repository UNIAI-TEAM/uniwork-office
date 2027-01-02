/**
 * A part of a large workbook that is loaded gets the cells that were changed since, with a few
 * commands for the whole part: the formula engine goes through the sheet again after each one.
 */
import { CellValueType, IUndoRedoService } from '@univerjs/core'
import { LocaleType, LogLevel, Univer, UniverInstanceType } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createEditJournal, type JournalEntry } from '../src/renderer/edit-journal'
import {
  installJournalSuppressionUndoFilter,
  journalSuppression,
} from '../src/renderer/univer-state'
import { applyJournalOverlay } from '../src/renderer/univer-sync'

const ROWS = 3000
const red = { bl: 1, cl: { rgb: '#FF0000' } }

/** what the file has in column A, and what was done to it since (null: nothing) */
const KINDS: Record<string, [file: object | null, since: Partial<JournalEntry> | null]> = {
  'a number': [{ v: 1 }, { hasValue: true, value: 5 }],
  'a number over a text': [
    { v: '1', t: CellValueType.FORCE_STRING },
    { hasValue: true, value: 5 },
  ],
  'digits that are text': [{ v: 1 }, { hasValue: true, value: '0123' }],
  'a truth value': [{ v: 1 }, { hasValue: true, value: true }],
  'an empty cell filled': [null, { hasValue: true, value: 'new' }],
  'a cleared cell': [
    { v: 'old', s: red },
    { hasValue: true, value: null },
  ],
  'a formula': [{ v: 1 }, { hasValue: true, value: null, formula: '=1+1' }],
  'a text over a formula': [
    { f: '=2+2', v: 4 },
    { hasValue: true, value: 'text' },
  ],
  'formatted text': [
    { v: 'old', s: { ff: 'Arial', fs: 9 } },
    { hasValue: true, value: 'ab', rich: [{ text: 'a', bold: true }, { text: 'b' }] },
  ],
  'lines of text': [
    { v: 'old', s: { ff: 'Arial', fs: 9 } },
    { hasValue: true, value: 'a\nb' },
  ],
  'a value and a format': [
    { v: 1, s: red },
    { hasValue: true, value: 2, style: { italic: true } },
  ],
  'a format over a formula': [{ f: '=3+3', v: 6 }, { style: { bold: true } }],
  'a format taken off': [{ v: 1, s: red }, { styleReset: true }],
  'another format after that': [
    { v: 1, s: red },
    { styleReset: true, style: { italic: true } },
  ],
  'the alignment of the column': [{ v: 1, s: { ht: 2 } }, { followsHorizontal: true }],
  'a lock': [{ v: 1, custom: { kept: 1 } }, { style: { protectionLocked: false } }],
  'a cleared cell with a lock': [
    { v: 1, custom: { kept: 1 } },
    { hasValue: true, value: null, style: { protectionHidden: true } },
  ],
  nothing: [{ v: 'file', s: red, custom: { kept: 1 } }, null],
} as never
const names = Object.keys(KINDS)

let univer: Univer
let api: FUniver

beforeEach(() => {
  univer = new Univer({
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: {} },
    logLevel: LogLevel.ERROR,
  })
  univer.registerPlugin(UniverFormulaEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  univer.registerPlugin(UniverSheetsFormulaPlugin)
  univer.createUnit(UniverInstanceType.UNIVER_SHEET, {
    id: 'wb',
    sheetOrder: ['s1'],
    sheets: {
      s1: {
        id: 's1',
        name: 'Data',
        rowCount: ROWS,
        columnCount: 3,
        cellData: Object.fromEntries(
          names.flatMap((name, row) => (KINDS[name]![0] ? [[row, { 0: KINDS[name]![0] }]] : [])),
        ) as never,
      },
    },
  })
  api = FUniver.newAPI(univer)
  installJournalSuppressionUndoFilter()
})

afterEach(() => univer.dispose())

const sheet = () => api.getActiveWorkbook()!.getSheetBySheetId('s1')!

function overlay(entries: readonly JournalEntry[]): string[] {
  const journal = createEditJournal()
  journal.cells.set('s1', new Map(entries.map((entry) => [`${entry.row}:${entry.column}`, entry])))
  const commands: string[] = []
  const listening = api.onCommandExecuted(({ id }) => {
    if (id.startsWith('sheet.command.')) commands.push(id)
  })
  journalSuppression.active = true
  try {
    applyJournalOverlay(sheet(), journal, {
      startRow: 0,
      endRow: ROWS - 1,
      startColumn: 0,
      endColumn: 2,
    })
  } finally {
    journalSuppression.active = false
    listening.dispose()
  }
  return commands
}

const changes = names.flatMap((name, row): JournalEntry[] =>
  KINDS[name]![1] ? [{ row, column: 0, hasValue: false, value: null, ...KINDS[name]![1] }] : [],
)

describe('the changed cells of a part that is loaded', () => {
  it('each come back as they were', () => {
    overlay(changes)

    const styles = api.getActiveWorkbook()!.getWorkbook().getStyles()
    const cells = names.map((name, row) => {
      const { s, p, ...cell } = sheet().getSheet().getCellRaw(row, 0) ?? {}
      const style = styles.getStyleByCell({ s })
      return [
        name,
        {
          ...cell,
          ...(style ? { style } : {}),
          ...(p ? { text: p.body!.dataStream, runs: p.body!.textRuns } : {}),
        },
      ]
    })
    expect(Object.fromEntries(cells)).toMatchInlineSnapshot(`
      {
        "a cleared cell": {
          "style": {
            "bl": 1,
            "cl": {
              "rgb": "#FF0000",
            },
          },
        },
        "a cleared cell with a lock": {
          "custom": {
            "xlsxHidden": true,
          },
        },
        "a format over a formula": {
          "f": "=3+3",
          "style": {
            "bl": 1,
          },
          "t": 2,
          "v": 6,
        },
        "a format taken off": {
          "t": 2,
          "v": 1,
        },
        "a formula": {
          "f": "=1+1",
        },
        "a lock": {
          "custom": {
            "kept": 1,
            "xlsxLocked": false,
          },
          "t": 2,
          "v": 1,
        },
        "a number": {
          "t": 2,
          "v": 5,
        },
        "a number over a text": {
          "t": 2,
          "v": 5,
        },
        "a text over a formula": {
          "t": 1,
          "v": "text",
        },
        "a truth value": {
          "t": 3,
          "v": 1,
        },
        "a value and a format": {
          "style": {
            "bl": 1,
            "cl": {
              "rgb": "#FF0000",
            },
            "it": 1,
          },
          "t": 2,
          "v": 2,
        },
        "an empty cell filled": {
          "t": 1,
          "v": "new",
        },
        "another format after that": {
          "style": {
            "it": 1,
          },
          "t": 2,
          "v": 1,
        },
        "digits that are text": {
          "t": 1,
          "v": "0123",
        },
        "formatted text": {
          "runs": [
            {
              "ed": 1,
              "st": 0,
              "ts": {
                "bl": 1,
                "ff": "Arial",
                "fs": 9,
                "it": 0,
                "st": {
                  "s": 0,
                },
                "ul": {
                  "s": 0,
                },
              },
            },
            {
              "ed": 2,
              "st": 1,
              "ts": {
                "ff": "Arial",
                "fs": 9,
              },
            },
          ],
          "style": {
            "ff": "Arial",
            "fs": 9,
          },
          "t": 1,
          "text": "ab
      ",
          "v": "old",
        },
        "lines of text": {
          "runs": [
            {
              "ed": 3,
              "st": 0,
              "ts": {
                "ff": "Arial",
                "fs": 9,
              },
            },
          ],
          "style": {
            "ff": "Arial",
            "fs": 9,
          },
          "t": 1,
          "text": "a
      b
      ",
          "v": "old",
        },
        "nothing": {
          "custom": {
            "kept": 1,
          },
          "style": {
            "bl": 1,
            "cl": {
              "rgb": "#FF0000",
            },
          },
          "v": "file",
        },
        "the alignment of the column": {
          "t": 2,
          "v": 1,
        },
      }
    `)
  })

  it('take a few commands for the whole part, and nothing in Undo', () => {
    const many = Array.from({ length: ROWS - names.length }, (_, i): JournalEntry => ({
      row: names.length + i,
      column: 1,
      hasValue: true,
      value: `row ${i}`,
    }))
    const commands = overlay([...changes, ...many])

    expect(sheet().getRange(`B${ROWS}`).getValue()).toBe(`row ${many.length - 1}`)
    expect(commands.length).toBeLessThanOrEqual(4)
    expect(univer.__getInjector().get(IUndoRedoService).pitchTopUndoElement()).toBeNull()
  })

  it('take one command after a sort', () => {
    const sorted = Array.from({ length: 500 }, (_, row): JournalEntry => ({
      row,
      column: 1,
      hasValue: true,
      value: row,
    }))
    expect(overlay(sorted)).toEqual(['sheet.command.set-range-values'])
  })
})
