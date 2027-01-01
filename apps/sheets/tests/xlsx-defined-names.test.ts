import { describe, expect, it } from 'vitest'

import {
  applyDefinedNamesState,
  DefinedNameError,
  isAllowedDefinedName,
} from '@genoffice/xlsx-gateway/gateway/xlsx-defined-names'

const WORKBOOK =
  '<workbook><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets>' +
  '<definedNames>' +
  '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Data!$A$1:$C$4</definedName>' +
  '<definedName name="OldName">Data!$B$2</definedName>' +
  '<definedName name="Unparseable">EXOTIC(1)</definedName>' +
  '</definedNames><calcPr/></workbook>'

describe('isAllowedDefinedName', () => {
  it('refuses every name that the save would refuse', () => {
    for (const name of ['C', 'r', 'A1', 'R1C1', 'true', 'two words', '_xlnm.Print_Area']) {
      expect(isAllowedDefinedName(name), name).toBe(false)
      const state = { names: [{ name, formula: 'Data!$A$1' }], preserveNames: [] }
      expect(() => applyDefinedNamesState(WORKBOOK, state), name).toThrow(DefinedNameError)
    }
    for (const name of ['Rate', '_x', 'Doanh_thu']) expect(isAllowedDefinedName(name)).toBe(true)
  })
})

describe('applyDefinedNamesState', () => {
  it('rewrites modeled names, preserving built-ins and preserve-listed ones', () => {
    const xml = applyDefinedNamesState(WORKBOOK, {
      names: [
        { name: 'Revenue', formula: 'Data!$B$2:$B$9' },
        { name: 'LocalTotal', formula: 'Data!$C$1', sheetIndex: 0 },
      ],
      preserveNames: [{ name: 'Unparseable' }],
    })
    expect(xml).toContain('name="_xlnm._FilterDatabase"')
    expect(xml).toContain('<definedName name="Unparseable">EXOTIC(1)</definedName>')
    expect(xml).not.toContain('OldName')
    expect(xml).toContain('<definedName name="Revenue">Data!$B$2:$B$9</definedName>')
    expect(xml).toContain('<definedName name="LocalTotal" localSheetId="0">Data!$C$1</definedName>')
  })

  it('removes the section when nothing remains', () => {
    const bare =
      '<workbook><sheets><sheet name="D"/></sheets>' +
      '<definedNames><definedName name="Gone">D!$A$1</definedName></definedNames></workbook>'
    expect(applyDefinedNamesState(bare, { names: [], preserveNames: [] })).toBe(
      '<workbook><sheets><sheet name="D"/></sheets></workbook>',
    )
  })

  it('fills a self-closing <definedNames/> rather than appending after it', () => {
    const exported =
      '<workbook><sheets><sheet name="D" sheetId="1" r:id="rId1"/></sheets>' +
      '<definedNames/><calcPr/></workbook>'
    const xml = applyDefinedNamesState(exported, {
      names: [{ name: 'N', formula: 'D!$A$1' }],
      preserveNames: [],
    })
    expect(xml.match(/<definedNames\b/g)).toHaveLength(1)
    expect(xml).toBe(
      '<workbook><sheets><sheet name="D" sheetId="1" r:id="rId1"/></sheets>' +
        '<definedNames><definedName name="N">D!$A$1</definedName></definedNames>' +
        '<calcPr/></workbook>',
    )
  })

  it('creates the section after sheets when absent, stripping a leading =', () => {
    const bare = '<workbook><sheets><sheet name="D"/></sheets><calcPr/></workbook>'
    expect(
      applyDefinedNamesState(bare, {
        names: [{ name: 'N', formula: '=D!$A$1' }],
        preserveNames: [],
      }),
    ).toBe(
      '<workbook><sheets><sheet name="D"/></sheets>' +
        '<definedNames><definedName name="N">D!$A$1</definedName></definedNames>' +
        '<calcPr/></workbook>',
    )
  })

  it('escapes XML in formulas', () => {
    const xml = applyDefinedNamesState(WORKBOOK, {
      names: [{ name: 'Cmp', formula: 'IF(A1<5,"a & b","c")' }],
      preserveNames: [],
    })
    expect(xml).toContain('<definedName name="Cmp">IF(A1&lt;5,"a &amp; b","c")</definedName>')
  })

  it('accepts Unicode names the way Excel does', () => {
    // Create from Selection derives names from localized headers (like the
    // CJK header below); rejecting them here would fail the whole workbook save.
    const xml = applyDefinedNamesState(WORKBOOK, {
      names: [
        { name: '销售额', formula: 'Data!$B$2:$B$9' },
        { name: 'Umsätze_2024', formula: 'Data!$C$2:$C$9' },
        { name: '_売上', formula: 'Data!$D$2:$D$9' },
      ],
      preserveNames: [],
    })
    expect(xml).toContain('<definedName name="销售额">Data!$B$2:$B$9</definedName>')
    expect(xml).toContain('<definedName name="Umsätze_2024">Data!$C$2:$C$9</definedName>')
    expect(xml).toContain('<definedName name="_売上">Data!$D$2:$D$9</definedName>')
  })

  it('keeps a name of the file that it would refuse to add', () => {
    const file = WORKBOOK.replace('name="OldName"', 'name="C"').replace('Unparseable', 'Gone')
    const names = [
      { name: 'C', formula: 'Data!$B$2' },
      { name: 'Rate', formula: 'Data!$B$1' },
    ]
    const xml = applyDefinedNamesState(file, { names, preserveNames: [] })
    expect(xml.match(/<definedName name="C">Data!\$B\$2<\/definedName>/g)).toHaveLength(1)
    expect(xml).toContain('<definedName name="Rate">Data!$B$1</definedName>')
    // The same name for one sheet, or for the workbook, is another name.
    const oneSheet = [{ name: 'C', formula: 'Data!$B$1', sheetIndex: 0 }]
    expect(() => applyDefinedNamesState(file, { names: oneSheet, preserveNames: [] })).toThrow(
      DefinedNameError,
    )
    const scoped = file.replace('name="C"', 'name="C" localSheetId="0"')
    const both = [...names, ...oneSheet]
    expect(() => applyDefinedNamesState(scoped, { names: both, preserveNames: [] })).toThrow(
      DefinedNameError,
    )
    expect(applyDefinedNamesState(scoped, { names: oneSheet, preserveNames: [] })).toContain(
      '<definedName name="C" localSheetId="0">Data!$B$1</definedName>',
    )
    // Built-in names are not a way around the reserved prefix.
    const builtIn = [{ name: '_xlnm._FilterDatabase', formula: 'Data!$A$1' }]
    expect(() => applyDefinedNamesState(file, { names: builtIn, preserveNames: [] })).toThrow(
      DefinedNameError,
    )
  })

  it('fails closed on invalid, reserved, duplicate, or conflicting names', () => {
    const save = (name: string) => () =>
      applyDefinedNamesState(WORKBOOK, {
        names: [{ name, formula: 'Data!$A$1' }],
        preserveNames: [],
      })
    expect(save('has space')).toThrow(DefinedNameError)
    expect(save('A1')).toThrow(DefinedNameError)
    expect(save('R1C1')).toThrow(DefinedNameError)
    // Excel reserves the lone letters R and C (either case): they are the
    // R1C1 shorthand for the current row and column
    for (const letter of ['R', 'r', 'C', 'c']) {
      expect(save(letter)).toThrow(DefinedNameError)
    }
    expect(() => save('Rate')()).not.toThrow()
    expect(save('true')).toThrow(DefinedNameError)
    expect(save('_xlnm.Custom')).toThrow(DefinedNameError)
    expect(() =>
      applyDefinedNamesState(WORKBOOK, {
        names: [
          { name: 'Twice', formula: 'Data!$A$1' },
          { name: 'Twice', formula: 'Data!$A$2' },
        ],
        preserveNames: [],
      }),
    ).toThrow(/defined twice/)
    expect(() =>
      applyDefinedNamesState(WORKBOOK, {
        names: [{ name: 'Unparseable', formula: 'Data!$A$1' }],
        preserveNames: [{ name: 'Unparseable' }],
      }),
    ).toThrow(/duplicate/)
  })

  it('allows the same name in different scopes', () => {
    const xml = applyDefinedNamesState(WORKBOOK, {
      names: [
        { name: 'Total', formula: 'Data!$A$1' },
        { name: 'Total', formula: 'Data!$B$1', sheetIndex: 0 },
      ],
      preserveNames: [],
    })
    expect(xml).toContain('<definedName name="Total">Data!$A$1</definedName>')
    expect(xml).toContain('<definedName name="Total" localSheetId="0">Data!$B$1</definedName>')
  })
})
