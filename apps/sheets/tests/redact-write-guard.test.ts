/**
 * The write guard: a model batch may not land on a cell the reader withheld.
 *
 * A mark is a label over a real value, so two failures are possible and only
 * one is guarded here — the model **writing over** the value. (Leaking it is
 * the read path's job, covered in redact-read.test.ts.) The overwrite is the
 * quiet one: the file still opens, it just no longer says what the reader
 * wrote, and nothing on screen mentions it.
 *
 * So the tests below pin three things: the ops that must be refused, the ops
 * that must stay allowed (an over-broad guard makes the feature unusable), and
 * the message — which has to name the cell and the label, or the model cannot
 * tell the user what it hit.
 */
import { describe, expect, it, vi } from 'vitest'

import { buildRedactionIndex, NO_REDACTIONS, type RedactionIndex } from '../src/renderer/ai/redact'
import { redactGuardForOps, redactGuardForWorkbook } from '../src/renderer/ai/redact-guard'
import { executeWorkbookTool, type SheetsSkillDeps } from '../src/renderer/ai/tools'

const SHEETS = [
  { id: 'sh1', name: 'Customers' },
  { id: 'sh2', name: 'Orders' },
]

/// B2 on Customers — the phone number the reader does not want written over.
const INDEX: RedactionIndex = buildRedactionIndex(
  [
    {
      sheetName: 'Customers',
      marks: [{ startRow: 1, endRow: 1, startColumn: 1, endColumn: 1, label: 'client phone' }],
    },
  ],
  SHEETS,
)

const sheetName = (sheetId: string): string | undefined =>
  SHEETS.find((sheet) => sheet.id === sheetId)?.name

const sheetId = (name: string): string | undefined => SHEETS.find((s) => s.name === name)?.id

function guard(ops: unknown[], index: RedactionIndex = INDEX) {
  return redactGuardForOps(ops, index, sheetName, sheetId)
}

describe('a write that reaches a withheld cell is refused', () => {
  it('names the cell and the label, so the model can tell the user what it hit', () => {
    const refusal = guard([{ op: 'set_cell', sheetId: 'sh1', address: 'B2', value: 'x' }])
    expect(refusal).not.toBeNull()
    expect(refusal?.label).toBe('client phone')
    expect(refusal?.where).toBe('Customers!B2')
    // The label reaches the model in the same {{…}} form every other app uses.
    expect(refusal?.reason).toContain('{{client phone}}')
    expect(refusal?.reason).toContain('Customers!B2')
  })

  it('refuses every op that can change a cell', () => {
    const ops: Record<string, unknown>[] = [
      { op: 'set_cell', sheetId: 'sh1', address: 'B2', value: 'x' },
      { op: 'set_formula', sheetId: 'sh1', address: 'B2', formula: '=1+1' },
      { op: 'clear_cell', sheetId: 'sh1', address: 'B2' },
      {
        op: 'set_range',
        sheetId: 'sh1',
        start: 'A1',
        values: [
          ['a', 'b'],
          ['c', 'd'],
        ],
      },
      { op: 'clear_range', sheetId: 'sh1', range: 'B1:B5' },
      { op: 'fill_range', sheetId: 'sh1', source: 'A1', target: 'B1:B5' },
      { op: 'copy_range', sheetId: 'sh1', source: 'A1', target: 'B2' },
      { op: 'convert_to_values', sheetId: 'sh1', range: 'B2' },
      { op: 'sort_range', sheetId: 'sh1', range: 'A1:B5', byColumn: 'A', order: 'asc' },
      { op: 'find_replace', sheetId: 'sh1', range: 'B1:B5', find: 'a', replace: 'b' },
      { op: 'merge_cells', sheetId: 'sh1', range: 'B1:B5' },
      { op: 'add_table', sheetId: 'sh1', range: 'A1:B5' },
      { op: 'add_image', sheetId: 'sh1', path: 'x', anchorCell: 'B2', placement: 'inCell' },
    ]
    for (const op of ops) {
      expect(guard([op]), `${op.op} should be refused`).not.toBeNull()
    }
  })

  it('refuses a batch when any op in it reaches the mark, and says which', () => {
    // propose_operations is all-or-nothing, so a refusal must name the op that
    // caused it rather than the first one in the batch.
    const refusal = guard([
      { op: 'set_cell', sheetId: 'sh1', address: 'A1', value: 'fine' },
      { op: 'sort_range', sheetId: 'sh1', range: 'A1:B5', byColumn: 'A', order: 'asc' },
    ])
    expect(refusal?.reason).toContain('sort_range')
  })

  it('refuses a delete that would take the withheld cell with it', () => {
    // The mark does not travel with the cell, so whatever shifts into its
    // place would be read as the withheld one — and the real value is gone.
    expect(guard([{ op: 'delete_rows', sheetId: 'sh1', row: 2, count: 1 }])).not.toBeNull()
    expect(guard([{ op: 'delete_cols', sheetId: 'sh1', column: 'B', count: 1 }])).not.toBeNull()
  })

  it('refuses dropping or duplicating a sheet that carries marks', () => {
    // Duplicating copies the withheld values into a sheet with no marks at
    // all, which publishes them.
    expect(guard([{ op: 'delete_sheet', sheetId: 'sh1' }])).not.toBeNull()
    expect(guard([{ op: 'duplicate_sheet', sheetId: 'sh1' }])).not.toBeNull()
  })

  it('refuses an insert that would slide a marked cell out from under its mark', () => {
    expect(guard([{ op: 'insert_rows', sheetId: 'sh1', row: 2, count: 1 }])).not.toBeNull()
    expect(guard([{ op: 'insert_rows', sheetId: 'sh1', row: 1, count: 3 }])).not.toBeNull()
    expect(guard([{ op: 'insert_cols', sheetId: 'sh1', column: 'B', count: 1 }])).not.toBeNull()
  })
})

describe('what stays allowed', () => {
  it('leaves a workbook that withholds nothing completely alone', () => {
    const ops = [
      { op: 'set_cell', sheetId: 'sh1', address: 'B2', value: 'x' },
      { op: 'sort_range', sheetId: 'sh1', range: 'A1:B5', byColumn: 'A', order: 'asc' },
      { op: 'delete_sheet', sheetId: 'sh1' },
    ]
    for (const op of ops) {
      expect(guard([op], NO_REDACTIONS), `${op.op} should be allowed`).toBeNull()
    }
  })

  it('refuses reading a withheld cell through a copy, a move or a fill source', () => {
    expect(guard([{ op: 'copy_range', sheetId: 'sh2', source: 'A1:B3', target: 'D1' }])).toBeNull()
    expect(
      guard([
        { op: 'copy_range', sheetId: 'sh2', sourceSheetId: 'sh1', source: 'A1:B3', target: 'D1' },
      ]),
    ).not.toBeNull()
    expect(guard([{ op: 'move_range', sheetId: 'sh1', source: 'B2', target: 'D9' }])).not.toBeNull()
    expect(
      guard([{ op: 'fill_range', sheetId: 'sh1', source: 'B2', target: 'C1:C9' }]),
    ).not.toBeNull()
    expect(guard([{ op: 'move_range', sheetId: 'sh1', source: 'A5', target: 'B2' }])).not.toBeNull()
  })

  it('refuses a formula that references a withheld cell, by name across sheets too', () => {
    const refused = guard([{ op: 'set_formula', sheetId: 'sh1', address: 'D1', formula: '=B2*2' }])
    expect(refused?.reason).toMatch(/reads a cell withheld/)
    expect(
      guard([{ op: 'set_formula', sheetId: 'sh1', address: 'D1', formula: '=SUM(A1:C3)' }]),
    ).not.toBeNull()
    expect(
      guard([{ op: 'set_formula', sheetId: 'sh1', address: 'D1', formula: '=SUM(B:B)' }]),
    ).not.toBeNull()
    expect(guard([{ op: 'set_cell', sheetId: 'sh1', address: 'D1', value: '=B2' }])).not.toBeNull()
    expect(
      guard([{ op: 'set_range', sheetId: 'sh1', start: 'D1', values: [['x', '=$B$2']] }]),
    ).not.toBeNull()
    expect(
      guard([{ op: 'set_formula', sheetId: 'sh2', address: 'A1', formula: "='Customers'!B2" }]),
    ).not.toBeNull()
    expect(
      guard([{ op: 'set_formula', sheetId: 'sh2', address: 'A1', formula: '=Customers!B2' }]),
    ).not.toBeNull()
    // a reference beside the mark, a literal that looks like one, and the other sheet's B2
    expect(
      guard([{ op: 'set_formula', sheetId: 'sh1', address: 'D1', formula: '=C2+1' }]),
    ).toBeNull()
    expect(
      guard([{ op: 'set_formula', sheetId: 'sh1', address: 'D1', formula: '="B2"' }]),
    ).toBeNull()
    expect(guard([{ op: 'set_formula', sheetId: 'sh2', address: 'A1', formula: '=B2' }])).toBeNull()
  })

  it('allows a write beside the mark, and on another sheet', () => {
    expect(guard([{ op: 'set_cell', sheetId: 'sh1', address: 'B3', value: 'x' }])).toBeNull()
    expect(guard([{ op: 'set_cell', sheetId: 'sh1', address: 'C2', value: 'x' }])).toBeNull()
    expect(guard([{ op: 'set_cell', sheetId: 'sh2', address: 'B2', value: 'x' }])).toBeNull()
  })

  it('allows formatting, notes and other metadata that leave the value alone', () => {
    // Refusing these would make the feature unusable for ordinary work: none
    // of them changes what the cell says.
    const ops: Record<string, unknown>[] = [
      { op: 'format_range', sheetId: 'sh1', range: 'B2', format: { bold: true } },
      { op: 'set_note', sheetId: 'sh1', address: 'B2', text: 'checked' },
      { op: 'set_hyperlink', sheetId: 'sh1', address: 'B2', url: 'https://example.com' },
      { op: 'set_filter', sheetId: 'sh1', range: 'A1:B5' },
      {
        op: 'set_data_validation',
        sheetId: 'sh1',
        range: 'B2',
        rule: { kind: 'list', values: ['a'] },
      },
    ]
    for (const op of ops) {
      expect(guard([op]), `${op.op} should be allowed`).toBeNull()
    }
  })

  it('refuses only the formatting that takes the sign of a withheld cell away', () => {
    const format = (range: string, patch: object) =>
      guard([{ op: 'format_range', sheetId: 'sh1', range, format: patch }])
    expect(format('A1:F90', { fillColor: '#FFFFFF' })).not.toBeNull()
    expect(format('B2', { fill: null, bold: true })).not.toBeNull()
    expect(format('B3:F90', { fillColor: '#FFFFFF' })).toBeNull()
    expect(format('A1:F90', { fontColor: '#000000' })).toBeNull()
  })

  it('allows a one-cell merge, which destroys nothing', () => {
    expect(guard([{ op: 'merge_cells', sheetId: 'sh1', range: 'B2:B2' }])).toBeNull()
  })

  it('allows an insert that only touches rows below the mark', () => {
    // The rule is positional, not "inserts are forbidden": an insert at or
    // above a mark slides the withheld value out from under it, while one
    // below leaves it exactly where it is.
    const lower = buildRedactionIndex(
      [
        {
          sheetName: 'Customers',
          marks: [{ startRow: 1, endRow: 1, startColumn: 1, endColumn: 1, label: 'x' }],
        },
      ],
      SHEETS,
    )
    expect(guard([{ op: 'insert_rows', sheetId: 'sh1', row: 9, count: 1 }], lower)).toBeNull()
    expect(guard([{ op: 'insert_cols', sheetId: 'sh1', column: 'D', count: 1 }], lower)).toBeNull()
    expect(guard([{ op: 'insert_rows', sheetId: 'sh1', row: 2, count: 1 }], lower)).not.toBeNull()
  })
})

describe('the later ops of a batch are checked against the places after the ones before', () => {
  const set = (address: string, sheet = 'sh1') => ({
    ...{ op: 'set_cell', sheetId: sheet, address, value: 'x' },
  })
  const row = { op: 'delete_rows', sheetId: 'sh1', row: 1, count: 1 }
  const column = { op: 'delete_cols', sheetId: 'sh1', column: 'A', count: 1 }

  it('deleted rows and columns take the hidden cell to another address', () => {
    for (const [ops, hidden] of [
      [[row], 'B1'],
      [[column], 'A2'],
      [[row, column], 'A1'],
    ] as const) {
      expect(guard([...ops, set(hidden)])?.where, hidden).toBe(`Customers!${hidden}`)
      expect(guard([...ops, set('B2')]), hidden).toBeNull()
      // another sheet stays as it is
      expect(guard([...ops, { ...set('A1', 'sh2') }])).toBeNull()
    }
  })

  it('a formula, a copy and a second delete are checked there too', () => {
    const formula = (text: string) => ({ ...set('D9', 'sh2'), op: 'set_formula', formula: text })
    expect(guard([row, formula('=Customers!B1')])).not.toBeNull()
    expect(guard([row, formula('=Customers!B2')])).toBeNull()
    const copy = { op: 'copy_range', sheetId: 'sh1', target: 'D9' }
    expect(guard([row, { ...copy, source: 'B1' }])).not.toBeNull()
    expect(guard([row, { ...copy, source: 'B2' }])).toBeNull()
    expect(guard([row, row])).not.toBeNull()
    expect(guard([{ ...row, row: 3 }, set('B1')])).toBeNull()
  })

  it('rows put into a hidden area make it longer', () => {
    const marks = [{ startRow: 0, endRow: 2, startColumn: 0, endColumn: 0, label: 'pay' }]
    const index = buildRedactionIndex([{ sheetName: 'Customers', marks }], SHEETS)
    const insert = { op: 'insert_rows', sheetId: 'sh1', row: 2, count: 2 }
    expect(guard([insert, set('A5')], index)).not.toBeNull()
    expect(guard([insert, set('A6')], index)).toBeNull()
    expect(guard([set('A5')], index)).toBeNull()
  })

  it('a renamed sheet is found by its new name', () => {
    const rename = { op: 'rename_sheet', sheetId: 'sh1', name: 'Clients' }
    const formula = { ...set('D9', 'sh2'), op: 'set_formula', formula: '=clients!B2' }
    expect(guard([rename, formula])).not.toBeNull()
    expect(guard([rename, { ...formula, formula: '=clients!B3' }])).toBeNull()
    // MCP: the name stands for the id until the rename has applied
    expect(guard([rename, set('B2', 'Clients')])).not.toBeNull()
    expect(guard([rename, { ...row, sheetId: 'Clients' }, set('B1', 'Clients')])).not.toBeNull()
    expect(guard([rename, { ...row, sheetId: 'Clients' }, set('B2', 'Clients')])).toBeNull()
  })

  it('a sheet that gets the id of another as its name does not stand for it', () => {
    const rename = { op: 'rename_sheet', sheetId: 'sh2', name: 'sh1' }
    const copy = { op: 'copy_range', sheetId: 'sh2', sourceSheetId: 'sh1', source: 'B2' }
    expect(guard([rename, set('B2')])?.where).toBe('Customers!B2')
    expect(guard([rename, { ...copy, target: 'D9' }])).not.toBeNull()
    // in a formula it is a name
    const formula = { ...set('D9'), op: 'set_formula', formula: '=sh1!B2' }
    expect(guard([rename, formula])).toBeNull()
  })
})

describe('propose_operations refuses the batch before anything is applied', () => {
  const info = {
    mode: 'demo' as const,
    sheetId: 'sh1',
    sheetName: 'Customers',
    revision: 0,
    knownAddresses: [],
    sheets: SHEETS,
  }
  const plan = {
    transactionId: 'agent-1',
    baseRevision: 0,
    cellChanges: [],
    sheetRenames: [],
    structuralChanges: [],
    formatChanges: [],
    warnings: [],
  }
  function deps(overrides: Partial<SheetsSkillDeps> = {}): SheetsSkillDeps {
    return {
      getActiveSheetInfo: () => info,
      readCells: () => ({}),
      readFormats: () => ({}),
      readSheetFeatures: () => 'Feature state of sheet Customers',
      findCells: () => ({ matches: [], truncated: false, incompleteSheets: [] }),
      selectRange: () => ({ ok: true, sheetName: 'Customers' }),
      tracePrecedents: () => ({ refs: [] }),
      traceDependents: () => ({ dependents: [], truncated: false, incompleteSheets: [] }),
      proposeOperations: () => ({ ok: true, plan }),
      redactions: () => INDEX,
      ...overrides,
    }
  }

  it('never reaches the plan when a withheld cell is in range', () => {
    const propose = vi.fn(() => ({ ok: true, plan }))
    const result = executeWorkbookTool(
      {
        id: 'call-1',
        name: 'propose_operations',
        input: {
          summary: 'update the phone column',
          operations: [{ op: 'set_cell', sheetId: 'sh1', address: 'B2', value: 'call them' }],
        },
      },
      deps({ proposeOperations: propose as never }),
    )
    expect(propose).not.toHaveBeenCalled()
    expect((result as { isError?: boolean }).isError).toBe(true)
    expect((result as { output: string }).output).toContain('{{client phone}}')
    expect((result as { output: string }).output).toContain('all-or-nothing')
  })

  it('refuses a formula that reads the withheld cell from another sheet', () => {
    for (const formula of ['=Customers!B2', "='customers'!B2"]) {
      const result = executeWorkbookTool(
        {
          id: 'call-sheet',
          name: 'propose_operations',
          input: {
            summary: 'look it up',
            operations: [{ op: 'set_formula', sheetId: 'sh2', address: 'A1', formula }],
          },
        },
        deps(),
      )
      expect((result as { isError?: boolean }).isError).toBe(true)
    }
  })

  it('applies normally when the batch stays off the withheld cell', () => {
    const result = executeWorkbookTool(
      {
        id: 'call-2',
        name: 'propose_operations',
        input: {
          summary: 'update the name column',
          operations: [{ op: 'set_cell', sheetId: 'sh1', address: 'A1', value: 'Acme' }],
        },
      },
      deps(),
    )
    expect((result as { isError?: boolean }).isError).toBeFalsy()
  })

  it('refuses a formula over a name through propose_operations', async () => {
    const propose = vi.fn(() => ({ ok: true, plan }))
    const send = (formula: string) =>
      executeWorkbookTool(
        {
          id: 'call-name',
          name: 'propose_operations',
          input: {
            summary: 'total',
            operations: [{ op: 'set_formula', sheetId: 'sh2', address: 'A1', formula }],
          },
        },
        deps({
          redactions: () => INDEX,
          definedNames: () => [
            { name: 'X', ref: 'Customers!$B$2' },
            { name: 'Alias', ref: '=X' },
            { name: 'Free', ref: 'Customers!$A$1' },
          ],
          proposeOperations: propose as never,
        }),
      )
    const refused = (await send('=SUM(Alias)')) as { output: string }
    expect(refused.output).toContain('Customers!B2')
    expect(propose).not.toHaveBeenCalled()
    await send('=Free')
    expect(propose).toHaveBeenCalled()
  })

  it('treats a session whose part could not be read as fully withheld', () => {
    // The load side installs the withhold-everything index on an unreadable
    // part; without it the guard would wave every write through on a workbook
    // whose marks are unknown.
    const propose = vi.fn(() => ({ ok: true, plan }))
    const result = executeWorkbookTool(
      {
        id: 'call-3',
        name: 'propose_operations',
        input: {
          summary: 'anything',
          operations: [{ op: 'set_cell', sheetId: 'sh1', address: 'A1', value: 'x' }],
        },
      },
      deps({
        redactions: () => ({
          isEmpty: false,
          sheetIds: [],
          labelAt: () => 'private',
          labelsFor: () => [],
          marksFor: () => [
            { startRow: 0, endRow: 1_048_575, startColumn: 0, endColumn: 16_383, label: 'private' },
          ],
        }),
        proposeOperations: propose as never,
      }),
    )
    expect(propose).not.toHaveBeenCalled()
    expect((result as { output: string }).output).toContain('{{private}}')
  })
})

describe('a withheld cell reached by another way', () => {
  const NAMES = [
    { name: 'X', ref: 'Customers!$B$2' },
    { name: 'Alias', ref: '=X' },
    { name: 'Free', ref: 'Customers!$A$1' },
    { name: 'Round', ref: 'Round' },
  ]
  const named = (ops: unknown[]) => redactGuardForWorkbook(ops, INDEX, SHEETS, NAMES)

  it('refuses a pivot over it, and allows one beside it', () => {
    const pivot = { op: 'add_pivot', sheetId: 'sh1', targetCell: 'H1', rowFields: ['a'] }
    expect(named([{ ...pivot, sourceRange: 'A1:C9' }])?.where).toBe('Customers!B2')
    expect(named([{ ...pivot, sourceRange: 'C1:D9' }])).toBeNull()
  })

  it.each(['=X', '=x+1', '=SUM(Alias)', '=Customers!X'])('follows a name in %s', (formula) => {
    expect(named([{ op: 'set_formula', sheetId: 'sh2', address: 'A1', formula }])?.where).toBe(
      'Customers!B2',
    )
  })

  it.each(['=Free', '=Round', '="X"', '=X1', '=X(1)', '=MyX'])('allows %s', (formula) => {
    expect(named([{ op: 'set_formula', sheetId: 'sh2', address: 'A1', formula }])).toBeNull()
  })

  it.each(['Customers!$B$2', '=Customers!$A$1:$C$5', '$B$2', 'Alias'])(
    'refuses a new name for it: %s',
    (ref) => {
      expect(named([{ op: 'add_defined_name', name: 'Y', ref }])?.where).toBe('Customers!B2')
    },
  )

  it('follows many names that share one in a moment', () => {
    const many = Array.from({ length: 24 }, (_, i) => ({
      name: `N_${i}`,
      ref:
        i === 23
          ? 'Free'
          : `N_${i + 1}+${Array(20)
              .fill(`N_${i + 1}`)
              .join('+')}`,
    }))
    const wide = Array.from({ length: 20 }, (_, i) => ({
      name: `W_${i}`,
      ref: Array.from({ length: 20 }, (_, k) => `W_${k}`).join('+') + '+Alias',
    }))
    const formula = `=${wide.map(({ name }) => name).join('+')}`
    const op = (text: string) => [
      { op: 'set_formula', sheetId: 'sh2', address: 'A1', formula: text },
    ]
    const started = performance.now()
    expect(redactGuardForWorkbook(op('=N_0'), INDEX, SHEETS, [...NAMES, ...many])).toBeNull()
    expect(redactGuardForWorkbook(op(formula), INDEX, SHEETS, [...NAMES, ...wide])?.where).toBe(
      'Customers!B2',
    )
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  it('sees the whole block a copy writes from a corner', () => {
    const copy = { op: 'copy_range', sheetId: 'sh1', source: 'F1:G3' }
    expect(named([{ ...copy, target: 'A1' }])?.where).toBe('Customers!B2')
    expect(named([{ ...copy, target: 'H1' }])).toBeNull()
  })

  it('follows a name after the batch has moved the hidden cell', () => {
    const row = { op: 'delete_rows', sheetId: 'sh1', row: 1, count: 1 }
    const read = (formula: string) =>
      named([row, { op: 'set_formula', sheetId: 'sh2', address: 'A1', formula }])
    expect(read('=Alias')).not.toBeNull()
    expect(read('=Customers!B1')).not.toBeNull()
    expect(read('=Customers!B2')).toBeNull()
  })

  it('allows a name for other cells', () => {
    expect(named([{ op: 'add_defined_name', name: 'Y', ref: 'Orders!$B$2' }])).toBeNull()
  })
})
