/** What Mind and the person are told while nobody knows which cells are hidden. */
import type { SheetRedactionState } from '@genoffice/xlsx-gateway/gateway/xlsx-redaction'
import { describe, expect, it } from 'vitest'
import { redactGuardForOps } from '../src/renderer/ai/redact-guard'
import { PLACES_UNKNOWN, placesNotice, redactionSessionFor } from '../src/renderer/ai/redact-load'
import type { SheetsSkillDeps } from '../src/renderer/ai/tools'
import { createWorkbookSkill } from '../src/renderer/ai/workbook-skill'
import { t } from '../src/renderer/i18n/locale'
import type { WorkbookRedactionsResult } from '../src/shared/desktop-api'

const mark = (startRow: number, endRow: number) => ({
  ...{ startRow, endRow, startColumn: 0, endColumn: 0 },
  label: 'phone',
})
const DATA: SheetRedactionState[] = [{ sheetName: 'Data', marks: [mark(3, 4)] }]
const why = t('redactPlacesUnknownForMind')

describe('a workbook whose hidden cells nobody can point at', () => {
  // any other question to the workbook throws: no tool may get that far
  const deps = new Proxy({} as SheetsSkillDeps, {
    get: (_target, key) => {
      if (key === 'redactions') return () => PLACES_UNKNOWN
      if (key === 'getActiveSheetInfo') return () => ({ mode: 'none', sheets: [] })
      if (key === 'isUniworkBound' || key === 'redactionsReady') return undefined
      throw new Error(`asked for ${String(key)}`)
    },
  })
  const skill = createWorkbookSkill(deps)
  const names = skill.tools
    .map((tool) => tool.name)
    .filter((name) => !['get_workbook_context', 'load_guide', 'ask_clarification'].includes(name))

  it.each(names)('%s gives the one sentence', async (name) => {
    const input = { range: 'A1:B2', addresses: ['A1'], operations: [{ op: 'set_cell' }] }
    const result = await skill.executeTool!({ id: '1', name, input } as never)
    expect(result).toMatchObject({ isError: true, mutated: false, output: why })
  })

  it('the context says it before any tool is asked', () => {
    expect(skill.buildContext!()).toContain(why)
  })

  it('no write gets through, a format or a new sheet neither', () => {
    for (const op of [
      { op: 'add_sheet', name: 'X' },
      { op: 'format_range', sheetId: 's' },
    ])
      expect(redactGuardForOps([op], PLACES_UNKNOWN)?.reason).toBe(why)
  })
})

describe('what the person is told', () => {
  it('names the cells the file points at, two at most', () => {
    expect(placesNotice(DATA, t)).toContain('Data!A4:A5')
    const many = [{ sheetName: 'Data', marks: [mark(3, 4), mark(6, 6), mark(8, 8), mark(9, 9)] }]
    expect(placesNotice(many, t)).toContain('Data!A4:A5, Data!A7 (+2)')
  })

  it('names them where the old marks are and again where the person selects them', () => {
    const notice = placesNotice(DATA, t)
    expect(notice.split('Data!A4:A5')).toHaveLength(3)
    expect(notice).not.toContain('{cells}')
  })

  it('is a notice and not an error, also when the file points at nothing', () => {
    const told = (states: SheetRedactionState[]) =>
      redactionSessionFor({ status: 'places-unknown', states } as WorkbookRedactionsResult, [], t)
    expect(told(DATA)).toEqual({
      index: PLACES_UNKNOWN,
      error: null,
      notice: placesNotice(DATA, t),
    })
    expect(told([]).notice).toBe(t('redactPlacesUnknownNowhere'))
  })
})
