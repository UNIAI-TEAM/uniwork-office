import { describe, expect, it } from 'vitest'
import { InMemoryWorkbookAdapter } from '@genoffice/xlsx-gateway/domain/in-memory-workbook'
import { workbookCommandBatchSchema } from '@genoffice/xlsx-gateway/domain/workbook-dsl'
import { planPrompt } from '../src/ai/deterministic-planner'
import { buildLazyChangePlan } from '../src/renderer/lazy-plan'

const target = { revision: 2, sheetId: 'ledger' }
const snapshot = {
  revision: 2,
  sheets: [{ id: 'ledger', name: 'Ledger', cells: { XFD1048576: { value: 'before' } } }],
}

describe('deterministic spreadsheet instructions', () => {
  it.each([
    ['42', 42],
    ['-12.5', -12.5],
    ['0', 0],
    ['true', true],
    ['FALSE', false],
    ['null', null],
    ['normal text', 'normal text'],
    ['9007199254740992', 9007199254740992],
    ['9007199254740993', '9007199254740993'],
    ['-9007199254740993', '-9007199254740993'],
  ])('preserves the scalar %s through both preview paths', (input, value) => {
    const batch = planPrompt(`set xfd1048576 to ${input}`, target)
    const book = new InMemoryWorkbookAdapter(snapshot)
    const live = buildLazyChangePlan(
      workbookCommandBatchSchema.parse(batch),
      () => ({ value: 'before' }),
      () => 'Ledger',
    )
    const preview = book.plan(batch)
    expect(preview.cellChanges).toEqual(live.cellChanges)
    expect(preview.cellChanges[0]?.after.value).toBe(value)
    book.apply(preview)
    expect(book.getSnapshot().sheets[0]?.cells.XFD1048576?.value ?? null).toBe(value)
  })

  it.each(['set XFE1 to 1', 'formula A1048577 = SUM(A1:A2)'])(
    'keeps out-of-grid targets out of both previews: %s',
    (input) => {
      const batch = planPrompt(input, target)
      const book = new InMemoryWorkbookAdapter(snapshot)
      expect(() => book.plan(batch)).toThrow(/outside the worksheet grid/)
      expect(workbookCommandBatchSchema.safeParse(batch).success).toBe(false)
      expect(book.getSnapshot()).toEqual(snapshot)
    },
  )
})
