import { describe, expect, it } from 'vitest'
import { buildDocx } from './helpers/build-docx'
import {
  builtInTableStyle,
  parseDocx,
  effectiveCellBorders,
  effectiveCellFill,
  generateTableModelXml,
  styledCell,
  type TableStyleDisplay,
} from '../src/index'

const LOOK = {
  firstRow: true,
  lastRow: true,
  firstColumn: false,
  lastColumn: false,
  bandedRows: true,
  bandedColumns: false,
}
const DISPLAY: TableStyleDisplay = {
  firstRow: { fill: '156082', bold: true, color: 'FFFFFF' },
  lastRow: { bold: true, borders: { top: { style: 'double', szEighths: 4, color: '156082' } } },
  band1Fill: 'C1E4F5',
}

describe('styledCell', () => {
  it('gives a vertically merged cell reaching the last row the Total Row format', () => {
    // rows 1..3 of a 4-row table, starting on a band row
    const merged = styledCell(DISPLAY, LOOK, {
      row: 1,
      rowSpan: 3,
      rows: 4,
      col: 0,
      span: 1,
      cols: 2,
    })
    expect(merged.bold).toBe(true)
    expect(merged.borders?.top?.style).toBe('double')
    const single = styledCell(DISPLAY, LOOK, { row: 1, rows: 4, col: 0, span: 1, cols: 2 })
    expect(single.bold).toBe(false)
    expect(single.fill).toBe('C1E4F5')
  })

  it('lets the first row beat the bands', () => {
    const header = styledCell(DISPLAY, LOOK, { row: 0, rows: 4, col: 1, span: 1, cols: 2 })
    expect(header).toMatchObject({ fill: '156082', bold: true, color: 'FFFFFF' })
  })

  it('shades every other column when Banded Columns is on, under the row bands', () => {
    const display: TableStyleDisplay = { band1Vert: { fill: 'F2F2F2' }, band1Fill: 'C1E4F5' }
    const look = {
      ...LOOK,
      firstRow: false,
      lastRow: false,
      bandedRows: false,
      bandedColumns: true,
    }
    const fills = (of: typeof look, colBandSize?: number) =>
      [0, 1, 2, 3].map(
        (col) =>
          styledCell(display, of, { row: 1, rows: 3, col, span: 1, cols: 4, colBandSize }).fill,
      )
    expect(fills(look)).toEqual(['F2F2F2', null, 'F2F2F2', null])
    expect(fills(look, 2)).toEqual(['F2F2F2', 'F2F2F2', null, null])
    // with a first column of its own, the bands start after it
    expect(fills({ ...look, firstColumn: true })).toEqual([null, 'F2F2F2', null, 'F2F2F2'])
    expect(fills({ ...look, bandedColumns: false })).toEqual([null, null, null, null])
    const both = { ...look, bandedRows: true }
    expect(styledCell(display, both, { row: 0, rows: 3, col: 0, span: 1, cols: 4 }).fill).toBe(
      'C1E4F5',
    )
  })

  it("reads the column bands of Word's own Plain Table 1", async () => {
    const table =
      '<w:tbl><w:tblPr><w:tblStyle w:val="PlainTable1"/><w:tblW w:w="0" w:type="auto"/>' +
      '<w:tblLook w:firstRow="0" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="0"/>' +
      '</w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>' +
      '<w:tr><w:tc><w:p/></w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl>'
    const parsed = await parseDocx(
      await buildDocx({
        bodyXml: table,
        extraStylesXml: builtInTableStyle('PlainTable1')!.xml,
      }),
    )
    const cells = parsed.blocks.find((block) => block.table)!.table!.rows[0]!
    expect(cells.map((cell) => cell.styleFill ?? null)).toEqual(['F2F2F2', null])
  })

  it("takes no cell margins from a column band, which would be saved as the cell's own", async () => {
    const style =
      '<w:style w:type="table" w:styleId="Banded"><w:name w:val="Banded"/>' +
      '<w:tblStylePr w:type="band1Vert"><w:tcPr><w:tcMar><w:left w:w="400" w:type="dxa"/></w:tcMar>' +
      '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/></w:tcPr></w:tblStylePr></w:style>'
    const table =
      '<w:tbl><w:tblPr><w:tblStyle w:val="Banded"/><w:tblW w:w="0" w:type="auto"/>' +
      '<w:tblLook w:firstRow="0" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="0"/>' +
      '</w:tblPr><w:tblGrid><w:gridCol w:w="3000"/></w:tblGrid>' +
      '<w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>'
    const parsed = await parseDocx(await buildDocx({ bodyXml: table, extraStylesXml: style }))
    const cell = parsed.blocks.find((block) => block.table)!.table!.rows[0]![0]!
    expect(cell.styleFill).toBe('F2F2F2')
    expect(cell.cellMarTwips).toBeUndefined()
  })

  it('gives nothing without a style', () => {
    expect(styledCell(undefined, LOOK, { row: 0, rows: 1, col: 0, span: 1, cols: 1 })).toEqual({
      fill: null,
      borders: null,
      bold: false,
      color: null,
      cellMarTwips: null,
    })
  })
})

describe("a cell's own formatting over its style", () => {
  it('draws its own fill and lines over the style layer', () => {
    const line = { style: 'single', szEighths: 4, color: '000000' }
    const red = { style: 'single', szEighths: 18, color: 'FF0000' }
    expect(effectiveCellFill({ styleFill: 'C1E4F5' })).toBe('C1E4F5')
    expect(effectiveCellFill({ fill: 'FFFF00', styleFill: 'C1E4F5' })).toBe('FFFF00')
    expect(
      effectiveCellBorders({ borders: { top: red }, styleBorders: { top: line, bottom: line } }),
    ).toEqual({ top: red, bottom: line })
  })

  it("saves an emptied set of lines by dropping the cell's w:tcBorders", () => {
    const template =
      '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/></w:tblGrid>' +
      '<w:tr><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/><w:tcBorders><w:top w:val="single" w:sz="18" w:space="0" w:color="FF0000"/></w:tcBorders></w:tcPr>' +
      '<w:p/></w:tc></w:tr></w:tbl>'
    const rawTcPr =
      '<w:tcPr><w:tcW w:w="3000" w:type="dxa"/><w:tcBorders><w:top w:val="single" w:sz="18" w:space="0" w:color="FF0000"/></w:tcBorders></w:tcPr>'
    const kept = generateTableModelXml({ rows: [[{ paras: ['a'], rawTcPr }]] }, template)
    expect(kept).toContain('<w:tcBorders>')
    const cleared = generateTableModelXml(
      { rows: [[{ paras: ['a'], rawTcPr, borders: {} }]] },
      template,
    )
    expect(cleared).not.toContain('w:tcBorders')
  })
})
