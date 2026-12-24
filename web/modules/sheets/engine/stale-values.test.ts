// UNI-1232 A2: which saves can change a value, and the worksheet rewrite that keeps stale cached
// values out of the file.
import { describe, expect, it } from 'vitest'
import type { WorkbookSaveRequest } from '../../../../apps/sheets/src/shared/desktop-api'
import {
  KEEP,
  engineCanReplaySave,
  formulaCells,
  formulaCellsWithValues,
  engineFormulas,
  rangedSingleCells,
  rewriteFormulaCachedValues,
  savedValuesMayChange,
  worksheetPartsByName,
} from './stale-values'

const save = (over: Record<string, unknown> = {}) =>
  ({
    edits: [],
    structuralOps: [],
    sheetOps: [],
    bulkConstantFills: [],
    pivotAdditions: [],
    pivotRefreshUpdates: [],
    pivotCacheRefreshPaths: [],
    definedNamesState: null,
    formulaValues: [],
    ...over,
  }) as unknown as WorkbookSaveRequest

describe('savedValuesMayChange', () => {
  it('is false for saves that cannot change a formula result', () => {
    expect(savedValuesMayChange(save())).toBe(false)
    // style-only edit
    expect(savedValuesMayChange(save({ edits: [{ writeValue: false }] }))).toBe(false)
    expect(
      savedValuesMayChange(
        save({
          structuralOps: [
            { kind: 'set-row-size' },
            { kind: 'set-col-style' },
            { kind: 'unmerge-cells' },
          ],
          sheetOps: [
            { kind: 'set-sheet-tab-color' },
            { kind: 'rename-sheet' },
            { kind: 'reorder-sheets' },
          ],
        }),
      ),
    ).toBe(false)
  })

  it('is true for edits, shifts, removals, fills, pivots and name changes', () => {
    expect(savedValuesMayChange(save({ edits: [{ writeValue: true }] }))).toBe(true)
    expect(savedValuesMayChange(save({ edits: [{ writeValue: false, formula: '=A1' }] }))).toBe(
      true,
    )
    for (const kind of [
      'insert-rows',
      'remove-cols',
      'move-rows',
      'merge-cells',
      'set-rows-hidden',
    ]) {
      expect(savedValuesMayChange(save({ structuralOps: [{ kind }] }))).toBe(true)
    }
    expect(savedValuesMayChange(save({ sheetOps: [{ kind: 'remove-sheet' }] }))).toBe(true)
    expect(savedValuesMayChange(save({ bulkConstantFills: [{}] }))).toBe(true)
    expect(savedValuesMayChange(save({ pivotAdditions: [{}] }))).toBe(true)
    expect(savedValuesMayChange(save({ definedNamesState: {} }))).toBe(true)
  })

  it('the engine replays plain edits only', () => {
    expect(engineCanReplaySave(save({ edits: [{ writeValue: true }] }))).toBe(true)
    expect(engineCanReplaySave(save({ sheetOps: [{ kind: 'set-sheet-tab-color' }] }))).toBe(true)
    expect(engineCanReplaySave(save({ structuralOps: [{ kind: 'insert-rows' }] }))).toBe(false)
    expect(engineCanReplaySave(save({ sheetOps: [{ kind: 'add-sheet' }] }))).toBe(false)
    expect(engineCanReplaySave(save({ pivotCacheRefreshPaths: ['x'] }))).toBe(false)
  })
})

describe('worksheetPartsByName', () => {
  it('maps sheet names (entities decoded) to their parts, whatever the attribute order', () => {
    const workbook =
      '<workbook><sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet r:id="rId5" sheetId="2" name="A &amp; B"/></sheets></workbook>'
    const rels =
      '<Relationships><Relationship Target="worksheets/sheet1.xml" Id="rId1" Type="t"/><Relationship Id="rId5" Type="t" Target="/xl/worksheets/s2.xml"/></Relationships>'
    expect(worksheetPartsByName(workbook, rels)).toEqual(
      new Map([
        ['Data', 'xl/worksheets/sheet1.xml'],
        ['A & B', 'xl/worksheets/s2.xml'],
      ]),
    )
  })
})

const sheet = (cells: string) =>
  `<worksheet><cols><col min="1" max="1"/></cols><sheetData><row r="1">${cells}</row></sheetData></worksheet>`

describe('formulaCells', () => {
  it('lists every formula cell, shared followers included, and nothing else', () => {
    const xml = sheet(
      '<c r="A1"><v>1</v></c><c r="B1"><f>A1*2</f><v>2</v></c><c r="C1" s="2"/>' +
        '<c r="AA1"><f t="shared" si="0"/><v>5</v></c><c r="D1" t="inlineStr"><is><t>f</t></is></c>',
    )
    expect(formulaCells(xml)).toEqual([
      { row: 0, column: 1 },
      { row: 0, column: 26 },
    ])
  })
})

describe('formulaCellsWithValues', () => {
  it('parses the cached value of every formula cell and lists no constant', () => {
    const xml = sheet(
      '<c r="A1"><v>1</v></c>' +
        '<c r="B1" t="e"><f>1/0</f><v>#N/A</v></c>' +
        '<c r="C1" t="b"><f>1=1</f><v>1</v></c>' +
        '<c r="D1" t="b"><f>1=2</f><v>0</v></c>' +
        '<c r="E1" t="str"><f>"a"&amp;"&amp;b"</f><v>a&amp;b</v></c>' +
        '<c r="F1"><f>A1</f><v>1</v></c>' +
        '<c r="G1" t="n"><f>A1/1000</f><v>1E-3</v></c>' +
        '<c r="H1"><f>A1+1</f></c>' +
        '<c r="I1"><f>A1+1</f><v></v></c>' +
        '<c r="AA1"><f t="shared" si="0"/><v>5</v></c>' +
        '<c r="AB1" t="inlineStr"><is><t>f</t></is></c>',
    )
    expect(formulaCellsWithValues(xml)).toEqual([
      { row: 0, column: 1, original: { error: '#N/A' } },
      { row: 0, column: 2, original: true },
      { row: 0, column: 3, original: false },
      { row: 0, column: 4, original: 'a&b' },
      { row: 0, column: 5, original: 1 },
      { row: 0, column: 6, original: 0.001 },
      { row: 0, column: 7 },
      { row: 0, column: 8 },
      { row: 0, column: 26, original: 5 },
    ])
  })
})

describe('rewriteFormulaCachedValues', () => {
  const xml = sheet(
    '<c r="A1" s="1"><v>1</v></c>' +
      '<c r="B1" s="3"><f>A1*2</f><v>2</v></c>' +
      '<c r="C1" t="str"><f>"x"&amp;A1</f><v>x1</v></c>' +
      '<c r="D1" t="e"><f>1/0</f><v>#DIV/0!</v></c>' +
      '<c r="E1"><f t="shared" si="0"/><v>9</v></c>',
  )

  it('removes every cached value (and its type) and keeps the formulas, constants and styles', () => {
    const out = rewriteFormulaCachedValues(xml)
    expect(out).toContain('<c r="A1" s="1"><v>1</v></c>')
    expect(out).toContain('<c r="B1" s="3"><f>A1*2</f></c>')
    expect(out).toContain('<c r="C1"><f>"x"&amp;A1</f></c>')
    expect(out).toContain('<c r="D1"><f>1/0</f></c>')
    expect(out).toContain('<c r="E1"><f t="shared" si="0"/></c>')
    expect(out).toContain('<cols><col min="1" max="1"/></cols>')
  })

  it('writes the given results with the right type, drops the cells it has none for', () => {
    const values = new Map<string, string | number | boolean | { error: string } | null>([
      ['0:1', 20],
      ['0:2', 'a<b'],
      ['0:3', { error: '#N/A' }],
    ])
    const out = rewriteFormulaCachedValues(xml, (row, column) => values.get(`${row}:${column}`))
    expect(out).toContain('<c r="B1" s="3"><f>A1*2</f><v>20</v></c>')
    expect(out).toContain('<c r="C1" t="str"><f>"x"&amp;A1</f><v>a&lt;b</v></c>')
    expect(out).toContain('<c r="D1" t="e"><f>1/0</f><v>#N/A</v></c>')
    expect(out).toContain('<c r="E1"><f t="shared" si="0"/></c>')
    const bool = rewriteFormulaCachedValues(sheet('<c r="A1"><f>1=1</f><v>0</v></c>'), () => true)
    expect(bool).toContain('<c r="A1" t="b"><f>1=1</f><v>1</v></c>')
  })

  it('returns the very same string when nothing changes', () => {
    const clean = sheet('<c r="A1"><v>1</v></c><c r="B1"><f>A1*2</f></c>')
    expect(rewriteFormulaCachedValues(clean)).toBe(clean)
    const same = sheet('<c r="B1"><f>A1*2</f><v>2</v></c>')
    expect(rewriteFormulaCachedValues(same, () => 2)).toBe(same)
  })

  it('leaves a KEEP cell byte-identical (attribute order included) and rewrites the others', () => {
    const cell = `<c r="I2" s="3" t="e"><f>VLOOKUP(A2,'Q1'!$A$2:$G$7,7,FALSE)</f><v>#N/A</v></c>`
    const kept = sheet(`${cell}<c r="J2"><f>A2*2</f><v>10</v></c>`)
    const out = rewriteFormulaCachedValues(kept, (_row, column) => (column === 8 ? KEEP : 11))
    expect(out).toContain(cell)
    expect(out).toContain('<c r="J2"><f>A2*2</f><v>11</v></c>')
    expect(rewriteFormulaCachedValues(kept, () => KEEP)).toBe(kept)
    expect(rewriteFormulaCachedValues(xml, () => KEEP)).toBe(xml)
  })
})

describe('rangedSingleCells', () => {
  it.each([
    ['COUNTIF(A3,3)', 'COUNTIF(A3:A3,3)'],
    ['=countif( $A$3 ,B1)', '=countif( $A$3:$A$3 ,B1)'],
    ["IFERROR(SUMIF('It''s, (x)'!A3,C1,D$4),0)", "IFERROR(SUMIF('It''s, (x)'!A3:A3,C1,D$4:D$4),0)"],
    ['COUNTIFS(Data!A3,B1,C3,D1)', 'COUNTIFS(Data!A3:A3,B1,C3:C3,D1)'],
    ['SUMIFS(A1,B1,C1)', 'SUMIFS(A1:A1,B1:B1,C1)'],
    ['_xlfn.XLOOKUP(A1,B1,C1,D1)', '_xlfn.XLOOKUP(A1,B1:B1,C1:C1,D1)'],
    ['INDEX(A3,MATCH(A1,INDEX(B3,1),0))', 'INDEX(A3:A3,MATCH(A1,INDEX(B3:B3,1),0))'],
    ['VLOOKUP("a,)(A1",A3,1,FALSE)', 'VLOOKUP("a,)(A1",A3:A3,1,FALSE)'],
    ['MATCH({1,2},T[[#Data],[a,b]],A1)', 'MATCH({1,2},T[[#Data],[a,b]],A1)'],
  ])('%s', (formula, ranged) => expect(rangedSingleCells(formula)).toBe(ranged))

  it.each([
    'COUNTIF(A3:A3,3)',
    'COUNTIF(A:A,A1)',
    'SUM(A1,B1)',
    'COUNTIF(OFFSET(A1,0,0),B1)',
    'INDEX((A1,B1),1)',
    '"COUNTIF(A3,3)"',
    'LARGE(Data!A1:A9,B1)',
  ])('leaves %s alone', (formula) => expect(rangedSingleCells(formula)).toBe(formula))
})

describe('engineFormulas', () => {
  it('moves a shared formula to each follower; an array formula has no text to give', () => {
    const xml =
      '<c r="B1"><f t="shared" ref="B1:B2" si="0">COUNTIF(A1,"x")</f></c>' +
      '<c r="B2"><f t="shared" si="0"/></c>' +
      '<c r="C1"><f t="array" ref="C1">SUM(COUNTIF(A1,"x"))</f></c>' +
      '<c r="D1"><f t="shared" ref="D1:D2" si="1">A1*2</f></c><c r="D2"><f t="shared" si="1"/></c>'
    const translate = (formula: string, rows: number) => formula.replace('A1', `A${1 + rows}`)
    expect(engineFormulas(xml, new Set(), translate)).toEqual([
      { row: 0, column: 1, input: '=COUNTIF(A1:A1,"x")' },
      { row: 1, column: 1, input: '=COUNTIF(A2:A2,"x")' },
      { row: 0, column: 2, input: null },
    ])
  })
})
