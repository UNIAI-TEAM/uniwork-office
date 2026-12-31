import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import {
  applyCellEditsToXlsx,
  assertOnlyTouchedEntriesChanged,
} from '@genoffice/xlsx-gateway/gateway/xlsx-gateway'
import {
  applyFilterState,
  applyTableFilterState,
  FilterEditError,
} from '@genoffice/xlsx-gateway/gateway/xlsx-filter'
import { buildStructureFixture } from './fixture-builder'

const AREA = { startRow: 0, endRow: 9, startColumn: 0, endColumn: 3 }

const worksheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c></row>
    <row r="2"><c r="A2"><v>1</v></c></row>
    <row r="3" hidden="1"><c r="A3"><v>2</v></c></row>
    <row r="5" ht="20" customHeight="1"><c r="A5"><v>4</v></c></row>
  </sheetData>
</worksheet>`

describe('applyFilterState', () => {
  it('writes a values filter with hidden rows and creates missing row elements', () => {
    const xml = applyFilterState(worksheet, {
      sheetName: 'Data',
      filter: {
        range: AREA,
        columns: [{ colId: 0, values: ['1', '4'], blank: true }],
      },
      hiddenRows: [2, 3],
      visibilityRange: AREA,
    })
    expect(xml).toContain(
      '<autoFilter ref="A1:D10"><filterColumn colId="0">' +
        '<filters blank="1"><filter val="1"/><filter val="4"/></filters>' +
        '</filterColumn></autoFilter>',
    )
    // Row 3 (index 2) stays hidden, row 4 (index 3) has no element yet and is
    // created hidden, row 5 keeps its height and gets unhidden semantics.
    expect(xml).toContain('<row r="3" hidden="1">')
    expect(xml).toContain('<row r="4" hidden="1"/>')
    expect(xml).toContain('<row r="5" ht="20" customHeight="1">')
    // Header row is never touched.
    expect(xml).toContain('<row r="1">')
  })

  // Adding them one by one took a minute for 20,000 rows.
  it('hides the blank rows of a table that is much longer than its data', () => {
    const area = { ...AREA, endRow: 199_999 }
    const xml = applyFilterState(worksheet, {
      sheetName: 'Data',
      filter: { range: area, columns: [{ colId: 0, values: ['1'] }] },
      hiddenRows: Array.from({ length: 199_998 }, (_, index) => index + 2),
      visibilityRange: area,
    })
    const rows = [...xml.matchAll(/<row r="(\d+)"([^>]*)>/g)]
    expect(rows).toHaveLength(200_000)
    expect(rows.every(([, row], index) => Number(row) === index + 1)).toBe(true)
    expect(rows.filter(([, , attributes]) => attributes!.includes('hidden="1"'))).toHaveLength(
      199_998,
    )
  })

  it('unhides previously hidden rows that the filter no longer excludes', () => {
    const xml = applyFilterState(worksheet, {
      sheetName: 'Data',
      filter: { range: AREA, columns: [] },
      hiddenRows: [],
      visibilityRange: AREA,
    })
    expect(xml).toContain('<row r="3"><c r="A3">')
    expect(xml).toContain('<autoFilter ref="A1:D10"/>')
  })

  it('replaces an existing autoFilter in place and can remove it', () => {
    const withFilter = `<worksheet><sheetData><row r="2" hidden="1"><c r="A2"><v>1</v></c></row></sheetData><autoFilter ref="A1:B5"><filterColumn colId="1"><filters><filter val="x"/></filters></filterColumn></autoFilter><mergeCells count="1"><mergeCell ref="C1:D1"/></mergeCells></worksheet>`
    const replaced = applyFilterState(withFilter, {
      sheetName: 'Data',
      filter: { range: { startRow: 0, endRow: 4, startColumn: 0, endColumn: 1 }, columns: [] },
      hiddenRows: [],
      visibilityRange: { startRow: 0, endRow: 4, startColumn: 0, endColumn: 1 },
    })
    expect(replaced).toContain('<autoFilter ref="A1:B5"/><mergeCells')
    expect(replaced).not.toContain('filterColumn')
    expect(replaced).toContain('<row r="2"><c r="A2">')

    const removed = applyFilterState(withFilter, {
      sheetName: 'Data',
      filter: null,
      hiddenRows: [],
      visibilityRange: { startRow: 0, endRow: 4, startColumn: 0, endColumn: 1 },
    })
    expect(removed).not.toContain('autoFilter')
    expect(removed).toContain('<row r="2"><c r="A2">')
  })

  describe('criteria the grid cannot show', () => {
    const january =
      '<filterColumn colId="0"><filters><dateGroupItem year="2026" month="1" dateTimeGrouping="month"/></filters></filterColumn>'
    const region = (value: string) =>
      `<filterColumn colId="1"><filters><filter val="${value}"/></filters></filterColumn>`
    const top = '<filterColumn colId="2"><top10 val="5"/></filterColumn>'
    const autoFilter = `<autoFilter ref="B2:D10">${january}${region('North')}${top}</autoFilter>`
    const range = { startRow: 1, endRow: 9, startColumn: 1, endColumn: 3 }
    const south = { range, columns: [{ colId: 1, values: ['South'] }] }
    const kept = `<autoFilter ref="B2:D10">${january}${region('South')}${top}</autoFilter>`
    const state = { sheetName: 'Data', hiddenRows: [], visibilityRange: range }
    const sheet = `<worksheet><sheetData/>${autoFilter}</worksheet>`
    const table = `<table ref="B2:D10" headerRowCount="1">${autoFilter}</table>`
    const route = { area: range, headerRowCount: 1, totalsRowCount: 0 }

    it('stay when another column of the filter changes', () => {
      expect(applyFilterState(sheet, { ...state, filter: south })).toContain(kept)
      expect(applyTableFilterState(table, route, south)).toContain(kept)
    })

    it('stay however the file spells the attributes', () => {
      const spelled = (xml: string) =>
        xml.replaceAll(/colId="(\d)"/g, "colId = '$1'").replace('ref="B2:D10">', "ref = 'B2:D10'>")
      for (const xml of [
        applyFilterState(spelled(sheet), { ...state, filter: south }),
        applyTableFilterState(`<table>${spelled(autoFilter)}</table>`, route, south),
      ]) {
        expect(xml).toContain('dateGroupItem')
        expect(xml).toContain('top10')
        expect(xml).not.toContain('North')
      }
    })

    it('do not stop the save over an unusual or broken old range', () => {
      const saved = (ref: string) =>
        applyFilterState(sheet.replace('B2:D10', ref), { ...state, filter: south })
      expect(saved('B2&#58;D10')).toContain(kept)
      expect(saved('#REF!')).toContain(region('South'))
    })

    it('go with a column the filter no longer covers', () => {
      const narrow = { ...range, endColumn: 2 }
      const filter = { ...south, range: narrow }
      const narrowRoute = { ...route, area: narrow }
      for (const xml of [
        applyFilterState(sheet, { ...state, filter }),
        applyTableFilterState(table, narrowRoute, filter),
      ]) {
        expect(xml).toContain('dateGroupItem')
        expect(xml).not.toContain('top10')
      }
    })

    it('give way to a new filter on their own column', () => {
      const filter = { range, columns: [{ colId: 0, values: ['1/5/2026'] }] }
      const saved = applyTableFilterState(table, route, filter)
      expect(saved).not.toContain('dateGroupItem')
      expect(saved).toContain(`<filter val="1/5/2026"/></filters></filterColumn>${top}`)
      expect(saved).not.toContain('North')
    })

    it('go with Clear Filter and do not move to a filter elsewhere', () => {
      expect(applyTableFilterState(table, route, { range, columns: [] })).not.toContain(
        'filterColumn',
      )
      const moved = { ...south, range: { ...range, startColumn: 2 } }
      expect(applyFilterState(sheet, { ...state, filter: moved })).not.toContain('dateGroupItem')
    })
  })

  it('serializes custom criteria and rejects unknown operators', () => {
    const xml = applyFilterState(worksheet, {
      sheetName: 'Data',
      filter: {
        range: AREA,
        columns: [
          {
            colId: 2,
            customs: {
              and: true,
              filters: [
                { val: 5, operator: 'greaterThan' },
                { val: '*end', operator: 'equal' },
              ],
            },
          },
        ],
      },
      hiddenRows: [],
      visibilityRange: AREA,
    })
    expect(xml).toContain(
      '<filterColumn colId="2"><customFilters and="1">' +
        '<customFilter operator="greaterThan" val="5"/><customFilter val="*end"/>' +
        '</customFilters></filterColumn>',
    )
    expect(() =>
      applyFilterState(worksheet, {
        sheetName: 'Data',
        filter: {
          range: AREA,
          columns: [{ colId: 0, customs: { filters: [{ val: 1, operator: 'aboveAverage' }] } }],
        },
        hiddenRows: [],
        visibilityRange: AREA,
      }),
    ).toThrow(FilterEditError)
  })

  it('escapes filter values', () => {
    const xml = applyFilterState(worksheet, {
      sheetName: 'Data',
      filter: {
        range: AREA,
        columns: [{ colId: 0, values: ['a<b>&"\''] }],
      },
      hiddenRows: [],
      visibilityRange: AREA,
    })
    expect(xml).toContain('<filter val="a&lt;b&gt;&amp;&quot;&apos;"/>')
  })
})

describe('filter save integration', () => {
  it('writes the autoFilter through the preservation pipeline', async () => {
    const mutation = await applyCellEditsToXlsx(
      await buildStructureFixture(),
      [],
      [],
      [],
      undefined,
      [
        {
          sheetName: 'Data',
          filter: {
            range: { startRow: 0, endRow: 9, startColumn: 0, endColumn: 3 },
            columns: [{ colId: 0, values: ['1', '10'] }],
          },
          hiddenRows: [1, 3],
          visibilityRange: { startRow: 0, endRow: 9, startColumn: 0, endColumn: 3 },
        },
      ],
    )
    expect(() => assertOnlyTouchedEntriesChanged(mutation)).not.toThrow()
    expect(mutation.touchedEntries).toContain('xl/worksheets/sheet1.xml')
    const zip = await JSZip.loadAsync(mutation.buffer)
    const sheet = await zip.file('xl/worksheets/sheet1.xml')?.async('text')
    expect(sheet).toContain('<autoFilter ref="A1:D10"><filterColumn colId="0">')
    expect(sheet).toContain('<row r="2" hidden="1">')
    expect(sheet).toContain('<row r="4" hidden="1">')
    expect(sheet).toContain('<row r="10"><c r="A10">')
  })
})
