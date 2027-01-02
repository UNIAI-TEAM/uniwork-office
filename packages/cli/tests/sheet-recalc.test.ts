import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'
import { XlsxSidecarClient } from '../../../apps/sheets/src/main/xlsx-sidecar-client'
import { blankWorkbook, recalcReads, recalcWorkbook } from '../src/formats/xlsx'
import {
  calledFunctions,
  isPlainRange,
  readsAnotherWorkbook,
  usedNames,
  withoutErrorTraps,
} from '../src/formats/xlsx-recalc'
import { xlsxSidecarPath } from '../src/resources'
import { run, tempDir } from './helpers'

/** A workbook whose formulas carry no computed value, as a library writes them: an empty <v>. */
async function uncachedWorkbook(
  dir: string,
  opts: { date1904?: boolean; extra?: string } = {},
): Promise<string> {
  const zip = await JSZip.loadAsync(await blankWorkbook('Data'))
  const sheetPath = Object.keys(zip.files).find((name) =>
    /^xl\/worksheets\/sheet\d+\.xml$/.test(name),
  )!
  const sheet = await zip.file(sheetPath)!.async('string')
  const formula = (ref: string, f: string) => `<c r="${ref}"><f>${f}</f><v></v></c>`
  const rows =
    '<sheetData>' +
    '<row r="1"><c r="A1"><v>3</v></c><c r="B1"><v>4</v></c>' +
    formula('C1', 'A1*B1') +
    formula('D1', 'A1/0') +
    formula('E1', 'IF(A1&gt;10,"big","")') +
    formula('F1', 'IF(A1&gt;1,"many","few")') +
    formula('G1', 'IFERROR(C1/0,"caught")') +
    formula('H1', 'SUM(A1:B1)-7') +
    (opts.extra ? formula('I1', opts.extra) : '') +
    '</row></sheetData>'
  zip.file(sheetPath, sheet.replace(/<sheetData\s*\/>|<sheetData>[\s\S]*?<\/sheetData>/, rows))
  if (opts.date1904) {
    const workbook = await zip.file('xl/workbook.xml')!.async('string')
    zip.file(
      'xl/workbook.xml',
      /<workbookPr\b/.test(workbook)
        ? workbook.replace(/<workbookPr\b/, '<workbookPr date1904="1"')
        : workbook.replace(/(<workbook\b[^>]*>)/, '$1<workbookPr date1904="1"/>'),
    )
  }
  const path = join(dir, opts.date1904 ? 'dates.xlsx' : 'uncached.xlsx')
  writeFileSync(path, await zip.generateAsync({ type: 'nodebuffer' }))
  return path
}

async function cells(path: string): Promise<Record<string, string>> {
  const zip = await JSZip.loadAsync(readFileSync(path))
  const sheetPath = Object.keys(zip.files).find((name) =>
    /^xl\/worksheets\/sheet\d+\.xml$/.test(name),
  )!
  const xml = await zip.file(sheetPath)!.async('string')
  return Object.fromEntries(
    [...xml.matchAll(/<c r="([A-Z]+\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g)].map((m) => [m[1], m[0]]),
  )
}

describe.skipIf(!xlsxSidecarPath())('sheet recalc', () => {
  it('computes every formula a library left without a value, errors included', async () => {
    const dir = tempDir()
    const source = await uncachedWorkbook(dir)
    const out = join(dir, 'out.xlsx')
    const r = await run(['sheet', 'recalc', source, '--out', out, '--json'])
    expect(r.code).toBe(0)
    const detail = r.json().detail
    expect(detail).toMatchObject({
      formulas: 6,
      recalculated: 6,
      disagreed: [],
      errors: { '#DIV/0!': ['Data!D1'] },
    })
    const c = await cells(out)
    expect(c.C1).toMatch(/<f>A1\*B1<\/f><v>12<\/v>/)
    expect(c.D1).toMatch(/t="e"[^>]*>.*<v>#DIV\/0!<\/v>/)
    // the empty string is a result, cached as Excel caches it, not left uncomputed
    expect(c.E1).toMatch(/t="str"[^>]*>.*<v><\/v>/)
    expect(c.F1).toMatch(/t="str"[^>]*>.*<v>many<\/v>/)
    // a result of 0 is written too, though the engine reads the empty <v> as 0
    expect(c.H1).toMatch(/<v>0<\/v>/)
    // an error the formula itself catches is a computed result
    expect(c.G1).toMatch(/<v>caught<\/v>/)
    // the formulas themselves are untouched, and the source is left as it was
    expect(c.E1).toContain('<f>IF(A1&gt;10,"big","")</f>')
    expect((await cells(source)).C1).toContain('<v></v>')
  })

  it('reports nothing to write for a workbook whose values are current', async () => {
    const dir = tempDir()
    const once = join(dir, 'once.xlsx')
    await run(['sheet', 'recalc', await uncachedWorkbook(dir), '--out', once, '--json'])
    const r = await run(['sheet', 'recalc', once, '--out', join(dir, 'twice.xlsx'), '--json'])
    expect(r.json().detail).toMatchObject({ formulas: 6, recalculated: 0 })
  })

  // each would otherwise be cached as an ordinary value or a made-up error
  it.each([
    'NOSUCHFUNCTION(1)',
    'IFERROR(NOSUCHFUNCTION(1),"fallback")',
    'ISERROR(_xlfn.AGGREGATE(9,6,A1:B1))',
    'ISNUMBER(NOSUCHFUNCTION(1))',
    'IFERROR(konst*2,-1)',
    'ISNUMBER(konst)',
    'COUNT(konst)',
    '[1]Sheet1!A1',
  ])('writes nothing when the engine cannot compute %s', async (extra) => {
    const dir = tempDir()
    const source = await uncachedWorkbook(dir, { extra })
    const zip = await JSZip.loadAsync(readFileSync(source))
    const workbook = await zip.file('xl/workbook.xml')!.async('string')
    zip.file(
      'xl/workbook.xml',
      workbook.replace(
        '</sheets>',
        '</sheets><definedNames><definedName name="konst">5</definedName></definedNames>',
      ),
    )
    writeFileSync(source, await zip.generateAsync({ type: 'nodebuffer' }))
    const before = readFileSync(source)
    const out = join(dir, 'out.xlsx')
    const r = await run(['sheet', 'recalc', source, '--out', out, '--json'])
    expect(r.code).toBe(3)
    expect(r.json()).toMatchObject({ error: 'unsupported' })
    expect(r.stdout).toContain('Data!I1')
    expect(existsSync(out)).toBe(false)
    expect((await run(['sheet', 'recalc', source, '--json'])).code).toBe(3)
    expect(readFileSync(source).equals(before)).toBe(true)
  })

  it('does not take a function known to crash on no arguments for an unknown one', async () => {
    const dir = tempDir()
    const source = await uncachedWorkbook(dir, { extra: 'LARGE(A1:B1,1)+SMALL(A1:B1,1)' })
    const out = join(dir, 'out.xlsx')
    const r = await run(['sheet', 'recalc', source, '--out', out, '--json'])
    expect(r.code).toBe(0)
    expect((await cells(out)).I1).toContain('<v>7</v>')
  })

  it('writes nothing when a cached value it would keep disagrees with other results', async () => {
    const dir = tempDir()
    const source = await uncachedWorkbook(dir)
    const zip = await JSZip.loadAsync(readFileSync(source))
    const part = Object.keys(zip.files).find((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))!
    const xml = await zip.file(part)!.async('string')
    // D1 is A1/0: the file says 5, the engine says #DIV/0!
    zip.file(part, xml.replace('<f>A1/0</f><v></v>', '<f>A1/0</f><v>5</v>'))
    writeFileSync(source, await zip.generateAsync({ type: 'nodebuffer' }))
    const out = join(dir, 'out.xlsx')
    const r = await run(['sheet', 'recalc', source, '--out', out, '--json'])
    expect(r.code).toBe(3)
    expect(r.stdout).toContain('Data!D1')
    expect(existsSync(out)).toBe(false)
  })

  it('checks the formulas of a sheet written with a namespace prefix', async () => {
    const dir = tempDir()
    const source = await uncachedWorkbook(dir, { extra: 'NOSUCHFUNCTION(1)' })
    const zip = await JSZip.loadAsync(readFileSync(source))
    const part = Object.keys(zip.files).find((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))!
    const xml = await zip.file(part)!.async('string')
    zip.file(part, xml.replace(/<(\/?)(?=[A-Za-z])/g, '<$1x:').replace(/\sxmlns=/, ' xmlns:x='))
    writeFileSync(source, await zip.generateAsync({ type: 'nodebuffer' }))
    const r = await run(['sheet', 'recalc', source, '--out', join(dir, 'out.xlsx'), '--json'])
    expect(r.code).toBe(3)
    expect(r.stdout).toContain('Data!I1')
  })

  /** The workbook with its rows replaced, and defined names if given. */
  async function withRows(dir: string, rows: string, names = ''): Promise<string> {
    const zip = await JSZip.loadAsync(await blankWorkbook('Data'))
    const part = Object.keys(zip.files).find((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))!
    const xml = await zip.file(part)!.async('string')
    zip.file(
      part,
      xml.replace(
        /<sheetData\s*\/>|<sheetData>[\s\S]*?<\/sheetData>/,
        `<sheetData>${rows}</sheetData>`,
      ),
    )
    if (names) {
      const workbook = await zip.file('xl/workbook.xml')!.async('string')
      zip.file(
        'xl/workbook.xml',
        workbook.replace('</sheets>', `</sheets><definedNames>${names}</definedNames>`),
      )
    }
    const path = join(dir, 'rows.xlsx')
    writeFileSync(path, await zip.generateAsync({ type: 'nodebuffer' }))
    return path
  }

  it('computes a formula that uses a named range', async () => {
    const dir = tempDir()
    const source = await withRows(
      dir,
      '<row r="1"><c r="A1"><v>3</v></c><c r="B1"><v>4</v></c>' +
        '<c r="C1"><f>SUM(both)</f><v></v></c><c r="D1"><f>ISNUMBER(first)</f><v></v></c></row>',
      '<definedName name="both">Data!$A$1:$B$1</definedName><definedName name="first">Data!$A$1</definedName>',
    )
    const out = join(dir, 'out.xlsx')
    expect((await run(['sheet', 'recalc', source, '--out', out, '--json'])).code).toBe(0)
    const c = await cells(out)
    expect(c.C1).toContain('<v>7</v>')
    expect(c.D1).toMatch(/t="b"[^>]*>.*<v>1<\/v>/)
  })

  it('keeps the stored value of a formula that reads another workbook, and says so', async () => {
    const dir = tempDir()
    const source = await withRows(
      dir,
      '<row r="1"><c r="A1"><f>[1]Sheet1!A1</f><v>42</v></c><c r="B1"><f>A1+1</f><v></v></c></row>',
    )
    const out = join(dir, 'out.xlsx')
    const r = await run(['sheet', 'recalc', source, '--out', out, '--json'])
    expect(r.code).toBe(0)
    expect(r.json().detail.external).toEqual(['Data!A1'])
    expect(r.stdout).toContain('external_values_kept')
    const c = await cells(out)
    expect(c.A1).toContain('<v>42</v>')
    expect(c.B1).toContain('<v>43</v>')
  })

  it('gives random numbers and the formulas that read them values of one evaluation', async () => {
    const dir = tempDir()
    const rows = Array.from({ length: 200 }, (_unused, i) => i + 1)
    const source = await withRows(
      dir,
      rows
        .map(
          (n) =>
            `<row r="${n}"><c r="A${n}"><f>IF(RAND()&lt;0.5,0,1)</f><v></v></c><c r="B${n}"><f>A${n}+1</f><v></v></c></row>`,
        )
        .join(''),
    )
    const out = join(dir, 'out.xlsx')
    expect((await run(['sheet', 'recalc', source, '--out', out, '--json'])).code).toBe(0)
    const c = await cells(out)
    const value = (a1: string) => Number(/<v>(.*?)<\/v>/.exec(c[a1]!)![1])
    expect(rows.filter((n) => value(`B${n}`) !== value(`A${n}`) + 1)).toEqual([])
    expect(new Set(rows.map((n) => value(`A${n}`))).size).toBe(2)
  })

  it('writes nothing when random numbers lead only the written evaluation to a failure', async () => {
    const dir = tempDir()
    const source = await uncachedWorkbook(dir)
    const out = join(dir, 'out.xlsx')
    const evaluate = XlsxSidecarClient.prototype.recalcCells
    // the engine draws its own random numbers: put the failed draw into the written evaluation
    const spy = vi
      .spyOn(XlsxSidecarClient.prototype, 'recalcCells')
      .mockImplementation(async function (this: XlsxSidecarClient, input) {
        const result = (await evaluate.call(this, input)) as {
          stale?: { row: number; column: number; formatted: string; isError?: boolean }[]
        }
        if (input.reportStale) {
          const c1 = result.stale!.find((cell) => cell.row === 0 && cell.column === 2)!
          Object.assign(c1, { isError: true, formatted: '#NAME?' })
        }
        return result
      })
    try {
      const r = await run(['sheet', 'recalc', source, '--out', out, '--json'])
      expect(r.code).toBe(3)
      expect(r.stdout).toContain('Data!C1')
      expect(existsSync(out)).toBe(false)
    } finally {
      spy.mockRestore()
    }
  })

  it('leaves an output alone that appeared while it was calculating', async () => {
    const dir = tempDir()
    const source = await uncachedWorkbook(dir)
    const out = join(dir, 'out.xlsx')
    writeFileSync(out, 'another program')
    await expect(recalcWorkbook(source, out, { fresh: true })).rejects.toMatchObject({
      reason: 'output_exists',
      message: expect.stringContaining('output exists'),
    })
    expect(readFileSync(out, 'utf8')).toBe('another program')
  })

  it.each([
    ['changed', '<c r="A3"><v>6</v></c>'],
    ['missing', ''],
  ])('writes nothing when the result of an array formula is %s', async (_case, follower) => {
    const dir = tempDir()
    const source = await withRows(
      dir,
      '<row r="1"><c r="A1"><v>5</v></c></row>' +
        '<row r="2"><c r="A2"><f t="array" ref="A2:A3">A1*2</f><v>6</v></c></row>' +
        `<row r="3">${follower}</row>`,
    )
    const out = join(dir, 'out.xlsx')
    const r = await run(['sheet', 'recalc', source, '--out', out, '--json'])
    expect(r.code).toBe(3)
    expect(existsSync(out)).toBe(false)
  })

  it('takes the text of a shared formula for the cells that only point to it', async () => {
    const dir = tempDir()
    const source = await withRows(
      dir,
      '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B2" si="0">A1+1</f></c></row>' +
        '<row r="2"><c r="A2"><v>2</v></c><c r="B2"><f t="shared" si="0"/></c></row>',
    )
    const out = join(dir, 'out.xlsx')
    expect((await run(['sheet', 'recalc', source, '--out', out, '--json'])).code).toBe(0)
    const c = await cells(out)
    expect([c.B1, c.B2].map((cell) => /<v>(.*?)<\/v>/.exec(cell!)?.[1])).toEqual(['2', '3'])
  })

  it('reads formulas in opposite corners of the grid without reading the grid', async () => {
    const dir = tempDir()
    const source = await withRows(
      dir,
      '<row r="1"><c r="A1"><f>1+1</f><v></v></c></row>' +
        '<row r="1048576"><c r="XFD1048576"><f>2+2</f><v></v></c></row>',
    )
    const out = join(dir, 'out.xlsx')
    expect((await run(['sheet', 'recalc', source, '--out', out, '--json'])).code).toBe(0)
    expect((await cells(out)).XFD1048576).toContain('<v>4</v>')
  }, 30_000)

  it('refuses a 1904 date system workbook, which the engine does not implement', async () => {
    const dir = tempDir()
    const r = await run([
      'sheet',
      'recalc',
      await uncachedWorkbook(dir, { date1904: true }),
      '--out',
      join(dir, 'out.xlsx'),
      '--json',
    ])
    expect(r.code).toBe(3)
    expect(r.json()).toMatchObject({ error: 'unsupported' })
  })
})

describe('recalc formula text', () => {
  it('names the called functions, not what text, sheet names and column names spell', () => {
    expect(calledFunctions('_xlfn.IFNA(SUM(\'A (1)\'!A1,T[[#This Row],[x (y)]]),"f(")')).toEqual([
      '_xlfn.IFNA',
      'SUM',
    ])
  })

  it('finds the names a formula uses besides the functions it calls', () => {
    expect(usedNames('SUM(rate,Sheet1!A1)*my.name+LEN("text")+T[col]')).toEqual([
      'rate',
      'A1',
      'my.name',
      'T',
    ])
  })

  it('tells a plain range from a constant, a formula and another workbook', () => {
    expect(['Data!$A$1', "'My ''x'' sheet'!$A$1:$B$2"].map(isPlainRange)).toEqual([true, true])
    expect(
      ['5', '"x"', 'Data!$A$1*2', "'[1]Data'!$A$1", '#REF!', 'Data!$A$1,Data!$C$1'].map(
        isPlainRange,
      ),
    ).toEqual([false, false, false, false, false, false])
  })

  it('recognises a reference to another workbook', () => {
    expect(['[1]Sheet1!A1', "SUM('[2]My sheet'!A1:B2)"].map(readsAnotherWorkbook)).toEqual([
      true,
      true,
    ])
    expect(['T[1]', '"[1]Sheet1!A1"', 'Sheet1!A1'].map(readsAnotherWorkbook)).toEqual([
      false,
      false,
      false,
    ])
  })

  it('reads runs down a column, as many per request as fit', () => {
    const range = (startRow: number, endRow: number, column: number) => ({
      sheet: 'S',
      range: { startRow, endRow, startColumn: column, endColumn: column },
    })
    const at = (...a1: string[]) => a1.map((cell) => ({ sheet: 'S', a1: cell }))
    expect(recalcReads(at('B1', 'A2', 'A1', 'A5'), 10)).toEqual([
      [range(0, 1, 0), range(4, 4, 0), range(0, 0, 1)],
    ])
    expect(recalcReads(at('A1', 'A2', 'A3'), 2)).toEqual([[range(0, 1, 0)], [range(2, 2, 0)]])
  })

  it('opens every error trap and leaves text alone', () => {
    expect(withoutErrorTraps('IFERROR(_xlfn.IFNA(A1,"IFERROR(x)"),ISERR(B1))')).toBe(
      'CHOOSE(1,CHOOSE(1,A1,"IFERROR(x)"),CHOOSE(1,B1))',
    )
    expect(withoutErrorTraps('COUNT(A1)+ISNUMBER(B1)+DCOUNT(C1)')).toBe(
      'SUM(A1)+CHOOSE(1,B1)+DCOUNT(C1)',
    )
  })
})
