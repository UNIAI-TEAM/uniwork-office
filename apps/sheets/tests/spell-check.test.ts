/**
 * Pure halves of the F7 / Review ▸ Spelling engine: string-cell collection
 * over the whole workbook (skip formulas / letterless / withheld cells,
 * sheet order, row-major), tokenising, the white-list, replacement casing
 * and word boundaries, rich-text run preservation, and the synchronous run
 * against a scripted frame engine, plus the localStorage
 * preference/dictionary round-trip.
 */
import { describe, expect, it } from 'vitest'
import {
  collectWorkbookTextCells,
  indexOfWordOf,
  isWhiteListed,
  replaceInRichDoc,
  replaceSuggestion,
  runSheetSpellCheck,
  SPELL_PROBE_WORD,
  spellEngineHasDictionary,
  tokenizeCellText,
  type SpellCellRef,
  type SpellEngine,
  type SpellSnapshot,
} from '../src/renderer/spell-check'
import {
  createEditJournal,
  recordSetRangeValues,
  recordSheetDuplicate,
  recordStructuralOp,
  writing,
} from '../src/renderer/edit-journal'
import { cellHoldsFileFormula } from '../src/renderer/formula-view'
import { SharedFormulaLookup } from '../src/renderer/shared-formula-index'
import type { LazyWorkbookState } from '../src/renderer/univer-state'
import {
  loadLearnedWords,
  saveLearnedWords,
  spellcheckEnabled,
  storeSpellcheckEnabled,
} from '../src/renderer/spellcheck-pref'

const cell = (row: number, column: number, v: unknown, f?: unknown) => ({ v, f })
const sheet = (cellData: Record<string, Record<string, ReturnType<typeof cell>>>) => ({
  sheets: { 'sheet-1': { name: 'Data', cellData } },
})

describe('collectWorkbookTextCells', () => {
  it('skips the cached string of a shared-formula follower', () => {
    const { cells } = collectWorkbookTextCells(
      { sheets: { s: { cellData: { 0: { 0: { v: 'teh', si: 'shared-1' }, 1: { v: 'teh' } } } } } },
      [{ sheetId: 's', sheetName: 'Invoices' }],
    )
    expect(cells.map((cell) => cell.address)).toEqual(['B1'])
  })

  it('skips formulas a large workbook keeps out of the grid', () => {
    const editJournal = createEditJournal()
    // file: formula in A1, shared formula in A2:A3; A4 is plain text
    const state = {
      editJournal,
      formulaText: new Map([['s', new Map([['0:0', '=IF(TRUE,"teh")']])]]),
      formulaTextTruncated: new Set<string>(),
      sharedFormulaGroups: new Map([
        [
          's',
          new SharedFormulaLookup([
            {
              si: 0,
              row: 1,
              column: 0,
              formula: '=IF(TRUE,"teh")',
              range: { startRow: 1, startColumn: 0, endRow: 2, endColumn: 0 },
            },
          ]),
        ],
      ]),
    } as unknown as LazyWorkbookState
    const checked = (rows: readonly number[]) =>
      collectWorkbookTextCells(
        {
          sheets: {
            s: { cellData: Object.fromEntries(rows.map((r) => [r, { 0: { v: 'teh' } }])) },
          },
        },
        [{ sheetId: 's', sheetName: 'Data' }],
        (sheetId, row, column) => cellHoldsFileFormula(state, sheetId, row, column),
      ).cells.map((cell) => cell.address)

    expect(checked([0, 1, 2, 3])).toEqual(['A4'])

    // bold keeps the formula, typing over it does not
    recordSetRangeValues(editJournal, 's', { 0: { 0: { s: { bl: 1 } } } })
    recordSetRangeValues(editJournal, 's', { 1: { 0: { v: 'teh', f: null } } })
    expect(checked([0, 1, 2, 3])).toEqual(['A2', 'A4'])

    // two rows inserted on top move every formula down
    recordStructuralOp(editJournal, 's', { kind: 'insert-rows', index: 0, count: 2 })
    expect(checked([0, 1, 2, 4, 5])).toEqual(['A1', 'A2', 'A6'])

    // an index that overflowed cannot prove a cell clean
    state.formulaTextTruncated.add('s')
    expect(checked([2, 4, 5])).toEqual([])
  })

  it('knows the formulas a copied sheet still streams from its source', () => {
    const editJournal = createEditJournal()
    const state = {
      editJournal,
      streamAliases: new Map([
        ['copy', 's'],
        ['copy-of-copy', 'copy'],
      ]),
      formulaText: new Map([['s', new Map([['0:0', '=IF(TRUE,"teh")']])]]),
      formulaTextTruncated: new Set<string>(),
      sharedFormulaGroups: new Map(),
    } as unknown as LazyWorkbookState
    expect(cellHoldsFileFormula(state, 'copy', 0, 0)).toBe(true)
    expect(cellHoldsFileFormula(state, 'copy-of-copy', 0, 0)).toBe(true)
    expect(cellHoldsFileFormula(state, 'copy', 1, 0)).toBe(false)

    // an area only the first copy has scrolled to
    state.formulaText.set('copy', new Map([['7:0', '=IF(TRUE,"teh")']]))
    expect(cellHoldsFileFormula(state, 'copy-of-copy', 7, 0)).toBe(true)
    expect(cellHoldsFileFormula(state, 's', 7, 0)).toBe(false)

    // the copy's own row changes and edits count, not the source's
    recordStructuralOp(editJournal, 'copy', { kind: 'insert-rows', index: 0, count: 1 })
    expect(cellHoldsFileFormula(state, 'copy', 0, 0)).toBe(false)
    expect(cellHoldsFileFormula(state, 'copy', 1, 0)).toBe(true)
    recordSetRangeValues(editJournal, 'copy', { 1: { 0: { v: 'teh', f: null } } })
    expect(cellHoldsFileFormula(state, 'copy', 1, 0)).toBe(false)

    state.formulaTextTruncated.add('s')
    expect(cellHoldsFileFormula(state, 'copy', 5, 0)).toBe(true)
  })

  it('knows a formula the journal holds for a cell the grid shows as text', () => {
    const editJournal = createEditJournal()
    const state = {
      editJournal,
      formulaText: new Map(),
      formulaTextTruncated: new Set<string>(),
      sharedFormulaGroups: new Map(),
    } as unknown as LazyWorkbookState
    recordSetRangeValues(editJournal, 's', { 0: { 0: { v: 'teh' }, 1: { v: 'teh' } } })
    const cells = writing(editJournal).cells.get('s')!
    cells.set('0:0', { ...cells.get('0:0')!, heldFormula: '="teh"' })
    expect(cellHoldsFileFormula(state, 's', 0, 0)).toBe(true)
    expect(cellHoldsFileFormula(state, 's', 0, 1)).toBe(false)
  })

  it('knows the formulas of a sheet copied from a fully loaded workbook', () => {
    const editJournal = createEditJournal()
    const state = {
      editJournal,
      // nothing is left to stream, so the copy has no alias
      streamAliases: new Map(),
      formulaText: new Map([['s', new Map([['0:0', '="teh "&DOLLAR(B1)']])]]),
      formulaTextTruncated: new Set<string>(),
      sharedFormulaGroups: new Map(),
    } as unknown as LazyWorkbookState
    recordSheetDuplicate(editJournal, 'copy', 'Data (2)', 's')
    recordSheetDuplicate(editJournal, 'copy-of-copy', 'Data (3)', 'copy')
    expect(cellHoldsFileFormula(state, 'copy', 0, 0)).toBe(true)
    expect(cellHoldsFileFormula(state, 'copy-of-copy', 0, 0)).toBe(true)
    expect(cellHoldsFileFormula(state, 'copy', 1, 0)).toBe(false)
  })

  it('keeps plain string cells only: no formulas, numbers, empties or letterless text', () => {
    const { cells } = collectWorkbookTextCells(
      sheet({
        0: { 0: cell(0, 0, 'Helo world'), 1: cell(0, 1, 'jumsp', '=SUM(1)'), 2: cell(0, 2, 42) },
        1: { 0: cell(1, 0, '   '), 1: cell(1, 1, '123-456'), 2: cell(1, 2, 'recieved') },
      }),
      [{ sheetId: 'sheet-1', sheetName: 'Data' }],
    )
    expect(cells.map((entry) => entry.address)).toEqual(['A1', 'C2'])
    expect(cells[0]?.text).toBe('Helo world')
  })

  it('walks sheets in the given order, rows before columns in numeric order', () => {
    const snapshot: SpellSnapshot = {
      sheets: {
        'sheet-1': {
          name: 'One',
          cellData: { 10: { 2: cell(10, 2, 'ten') }, 2: { 1: cell(2, 1, 'two') } },
        },
        'sheet-2': { name: 'Two', cellData: { 0: { 0: cell(0, 0, 'also here') } } },
      },
    }
    const { cells } = collectWorkbookTextCells(snapshot, [
      { sheetId: 'sheet-2', sheetName: 'Two' },
      { sheetId: 'sheet-1', sheetName: 'One' },
    ])
    expect(cells.map((entry) => `${entry.sheetName}!${entry.address}`)).toEqual([
      'Two!A1',
      'One!B3',
      'One!C11',
    ])
  })

  it('never collects a withheld cell', () => {
    const { cells } = collectWorkbookTextCells(
      sheet({ 0: { 0: cell(0, 0, 'secret name'), 1: cell(0, 1, 'visible') } }),
      [{ sheetId: 'sheet-1', sheetName: 'Data' }],
      (sheetId, row, column) => sheetId === 'sheet-1' && row === 0 && column === 0,
    )
    expect(cells.map((entry) => entry.address)).toEqual(['B1'])
  })

  it('caps cells and reports truncation', () => {
    const many: SpellSnapshot = {
      sheets: {
        'sheet-1': {
          name: 'Data',
          cellData: Object.fromEntries(
            Array.from({ length: 5 }, (_, row) => [
              String(row),
              { 0: cell(row, 0, `text ${row}`) },
            ]),
          ),
        },
      },
    }
    const { cells, truncated } = collectWorkbookTextCells(
      many,
      [{ sheetId: 'sheet-1', sheetName: 'Data' }],
      undefined,
      3,
    )
    expect(cells).toHaveLength(3)
    expect(truncated).toBe(true)
  })

  it('returns nothing for a sheet without cell data', () => {
    expect(
      collectWorkbookTextCells({ sheets: {} }, [{ sheetId: 'missing', sheetName: 'X' }]).cells,
    ).toEqual([])
  })
})

describe('tokenizeCellText', () => {
  it('splits on non-letters, keeps the first-seen casing and order without repeats', () => {
    expect(tokenizeCellText('The the THE qick, qick! brown')).toEqual(['The', 'qick', 'brown'])
  })

  it('keeps apostrophes and dashes inside a word, drops single letters and digits', () => {
    expect(tokenizeCellText("don't A1 42 co-op x")).toEqual(["don't", 'co-op'])
  })

  it('caps word length: a 65-letter run is a code fragment, not a word', () => {
    expect(tokenizeCellText('a'.repeat(65))).toEqual([])
  })
})

describe('white-list and replacement', () => {
  it('matches white-list entries case-insensitively', () => {
    expect(isWhiteListed('Qick', new Set(['qick']), new Set())).toBe(true)
    expect(isWhiteListed('qick', new Set(['QICK']), new Set())).toBe(true)
    expect(isWhiteListed('qick', new Set(), new Set(['Qick']))).toBe(true)
    expect(isWhiteListed('qick', new Set(), new Set())).toBe(false)
  })

  it('replaces the flagged occurrence and follows obvious casing', () => {
    expect(replaceSuggestion('the qick fox', 'qick', 'quick')).toBe('the quick fox')
    expect(replaceSuggestion('the Qick fox', 'Qick', 'quick')).toBe('the Quick fox')
    expect(replaceSuggestion('the QICK fox', 'QICK', 'quick')).toBe('the QUICK fox')
  })

  it('replaces only a standalone occurrence, never a substring of a longer word', () => {
    expect(indexOfWordOf('the cat toy', 'cat')).toBe(4)
    expect(indexOfWordOf('concatenate cats', 'cat')).toBe(-1)
    expect(replaceSuggestion('the cat toy', 'cat', 'dog')).toBe('the dog toy')
    expect(replaceSuggestion('concatenate cats', 'cat', 'dog')).toBe('concatenate cats')
  })
})

describe('replaceInRichDoc', () => {
  it('keeps document metadata and shifts paragraphs and hyperlinks after correction', () => {
    const original = {
      id: 'rich-cell',
      documentStyle: { marginTop: 0 },
      body: {
        dataStream: 'qick fox\r\nLink\r\n',
        paragraphs: [{ startIndex: 8, paragraphStyle: { spaceAbove: 2 } }, { startIndex: 14 }],
        customRanges: [{ startIndex: 10, endIndex: 14, rangeId: 'link-1' }],
      },
    }
    const corrected = replaceInRichDoc(original, 'qick', 'quick')
    expect(corrected).toEqual({
      ...original,
      body: {
        ...original.body,
        dataStream: 'quick fox\r\nLink\r\n',
        textRuns: [],
        paragraphs: [{ startIndex: 9, paragraphStyle: { spaceAbove: 2 } }, { startIndex: 15 }],
        customRanges: [{ startIndex: 11, endIndex: 15, rangeId: 'link-1' }],
      },
    })
    expect(original.body.dataStream).toBe('qick fox\r\nLink\r\n')
  })
  it('rewrites the dataStream and shifts the runs after the replacement', () => {
    const doc = replaceInRichDoc(
      {
        body: {
          dataStream: 'the qick fox',
          textRuns: [
            { st: 0, ed: 8, ts: { bold: true } },
            { st: 8, ed: 12 },
          ],
        },
      },
      'qick',
      'quick',
    )
    expect(doc?.body?.dataStream).toBe('the quick fox')
    expect(doc?.body?.textRuns).toEqual([
      { st: 0, ed: 9, ts: { bold: true } },
      { st: 9, ed: 13 },
    ])
  })

  it('re-splits runs that cross the replaced span so coverage stays contiguous', () => {
    // the word sits at 4..8; run A covers up to 6, run B starts at 6: the
    // replacement joins run B, run A is trimmed to the span's start
    const doc = replaceInRichDoc(
      {
        body: {
          dataStream: 'the qick fox',
          textRuns: [
            { st: 0, ed: 6 },
            { st: 6, ed: 12 },
          ],
        },
      },
      'qick',
      'quick',
    )
    expect(doc?.body?.dataStream).toBe('the quick fox')
    expect(doc?.body?.textRuns).toEqual([
      { st: 0, ed: 4 },
      { st: 4, ed: 13 },
    ])
  })

  it('drops a run that lived wholly inside the replaced word', () => {
    const doc = replaceInRichDoc(
      {
        body: {
          dataStream: 'the qick fox',
          textRuns: [
            { st: 0, ed: 4 },
            { st: 5, ed: 7 },
            { st: 8, ed: 12 },
          ],
        },
      },
      'qick',
      'q',
    )
    expect(doc?.body?.dataStream).toBe('the q fox')
    expect(doc?.body?.textRuns).toEqual([
      { st: 0, ed: 4 },
      { st: 5, ed: 9 },
    ])
  })

  it('shifts later runs left through a longer replacement', () => {
    const doc = replaceInRichDoc(
      {
        body: {
          dataStream: 'aa qick bb',
          textRuns: [
            { st: 0, ed: 3 },
            { st: 3, ed: 7 },
            { st: 7, ed: 10 },
          ],
        },
      },
      'qick',
      'quicker',
    )
    expect(doc?.body?.dataStream).toBe('aa quicker bb')
    expect(doc?.body?.textRuns).toEqual([
      { st: 0, ed: 3 },
      { st: 3, ed: 10 },
      { st: 10, ed: 13 },
    ])
  })

  it('returns null when the word does not occur standalone', () => {
    expect(replaceInRichDoc({ body: { dataStream: 'scatter' } }, 'cat', 'dog')).toBeNull()
    expect(replaceInRichDoc({ body: {} }, 'cat', 'dog')).toBeNull()
  })
})

describe('spellEngineHasDictionary', () => {
  it('is true only when the engine flags the known-bad probe word', () => {
    const flags = (word: string) => word === SPELL_PROBE_WORD
    expect(
      spellEngineHasDictionary({ isWordMisspelled: flags, getWordSuggestions: () => [] }),
    ).toBe(true)
    expect(
      spellEngineHasDictionary({ isWordMisspelled: () => false, getWordSuggestions: () => [] }),
    ).toBe(false)
  })

  it('treats a throwing engine as having no dictionary', () => {
    const engine: SpellEngine = {
      isWordMisspelled: () => {
        throw new Error('no frame')
      },
      getWordSuggestions: () => [],
    }
    expect(spellEngineHasDictionary(engine)).toBe(false)
  })
})

describe('runSheetSpellCheck', () => {
  const ref = (address: string, text: string, sheetId = 'sheet-1'): SpellCellRef => ({
    sheetId,
    sheetName: 'Data',
    address,
    row: 0,
    column: 0,
    text,
  })
  /** an engine whose dictionary flags exactly the words in `wrong` */
  const engineOf = (wrong: readonly string[], calls: string[] = []): SpellEngine => ({
    isWordMisspelled(word) {
      calls.push(word)
      return wrong.includes(word)
    },
    getWordSuggestions(word) {
      return [`fix-${word}`, `fix-${word}`, word, 'other']
    },
  })

  it('flags misspelled words per cell with as-written casing and capped suggestions', () => {
    const findings = runSheetSpellCheck(
      [ref('A1', 'the Qick fox'), ref('B1', 'all good')],
      engineOf(['Qick']),
      new Set(),
      new Set(),
    )
    expect(findings).toHaveLength(1)
    expect(findings[0]?.word).toBe('Qick')
    expect(findings[0]?.suggestions).toEqual(['fix-Qick', 'other'])
  })

  it('asks the engine with the spelling as written: a proper noun is not lower-cased', () => {
    const calls: string[] = []
    runSheetSpellCheck([ref('A1', 'to London')], engineOf(['london'], calls), new Set(), new Set())
    expect(calls).toEqual(['to', 'London'])
  })

  it('asks the engine once per distinct word, not once per cell', () => {
    const calls: string[] = []
    runSheetSpellCheck(
      [ref('A1', 'qick qick'), ref('B1', 'qick again')],
      engineOf(['qick'], calls),
      new Set(),
      new Set(),
    )
    expect(calls.filter((word) => word === 'qick')).toHaveLength(1)
  })

  it('drops white-listed words before the engine sees them', () => {
    const calls: string[] = []
    const findings = runSheetSpellCheck(
      [ref('A1', 'qick name')],
      engineOf(['qick', 'name'], calls),
      new Set(['name']),
      new Set(),
    )
    // 'name' is white-listed: only 'qick' reaches the engine
    expect(findings.map((finding) => finding.word)).toEqual(['qick'])
    expect(calls).toEqual(['qick'])
  })
})

describe('spellcheck preference and dictionary storage', () => {
  const storage = () => {
    const map = new Map<string, string>()
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
    }
  }

  it('defaults on and stores the off choice (docs spellcheck-pref shape)', () => {
    const s = storage()
    expect(spellcheckEnabled(s)).toBe(true)
    storeSpellcheckEnabled(false, s)
    expect(spellcheckEnabled(s)).toBe(false)
    storeSpellcheckEnabled(true, s)
    expect(spellcheckEnabled(s)).toBe(true)
  })

  it('round-trips learned words, dedupes, caps and survives corrupt JSON', () => {
    const s = storage()
    saveLearnedWords(['acme', 'acme'], s)
    expect(loadLearnedWords(s)).toEqual(['acme'])
    const many = Array.from({ length: 600 }, (_, index) => `w${index}`)
    saveLearnedWords(many, s)
    expect(loadLearnedWords(s)).toHaveLength(500)
    expect(loadLearnedWords(s)[0]).toBe('w100')
    s.setItem('aisheets.spell-dictionary', '{not json')
    expect(loadLearnedWords(s)).toEqual([])
    s.setItem('aisheets.spell-dictionary', '[1, null, "ok"]')
    expect(loadLearnedWords(s)).toEqual(['ok'])
  })
})
