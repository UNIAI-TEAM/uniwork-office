import { describe, expect, it } from 'vitest'
import { expandToPrimitiveOps, parseWorkbookCommandBatch } from '../src/domain/workbook-dsl'
import { InMemoryWorkbookAdapter } from '../src/domain/in-memory-workbook'

const command = {
  dslVersion: 1,
  transactionId: 'move-test',
  baseRevision: 0,
  summary: 'Move revenue',
  operations: [{ op: 'move_range', sheetId: 's1', source: 'A1:B2', target: 'D4' }],
}

describe('move_range contract', () => {
  it('registers one relocation operation without expanding a source clear', () => {
    const batch = parseWorkbookCommandBatch(command)
    expect(expandToPrimitiveOps(batch.operations)).toEqual(command.operations)
  })

  it('does not approximate live relocation in the snapshot-only demo adapter', () => {
    const adapter = new InMemoryWorkbookAdapter({
      revision: 0,
      sheets: [
        {
          id: 's1',
          name: 'Revenue',
          cells: { A1: { value: 12.5 }, C1: { value: 25, formula: '=A1*2' } },
        },
      ],
    } as never)
    const before = adapter.getSnapshot()
    expect(() => adapter.plan(command)).toThrow(/live reference\/undo engine/)
    expect(adapter.getSnapshot()).toEqual(before)
  })
})
