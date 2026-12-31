import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { blankWorkbook } from '../src/formats/xlsx'
import { calledFunctions, withoutErrorTraps } from '../src/formats/xlsx-recalc'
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

  it('opens every error trap and leaves text alone', () => {
    expect(withoutErrorTraps('IFERROR(_xlfn.IFNA(A1,"IFERROR(x)"),ISERR(B1))')).toBe(
      'CHOOSE(1,CHOOSE(1,A1,"IFERROR(x)"),CHOOSE(1,B1))',
    )
  })
})
