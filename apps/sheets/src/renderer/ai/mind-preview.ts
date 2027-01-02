/**
 * What a call of the sheet's tools would change, for the card the person agrees to: the tool runs
 * as it always does, up to the plan it would apply, and nothing is applied.
 */
import type { AgentToolCall, MindChange } from '@genoffice/agent-core'
import type { ChangePlan } from '@genoffice/xlsx-gateway/domain/workbook.types'

import type { TFunc } from '../i18n/locale'
import { formatWords, operationWords } from './card-words'
import { executeWorkbookTool, type SheetsSkillDeps } from './tools'

/** the cells a card lists before it only counts the rest */
const MAX_CELLS = 50

function cellText(cell: {
  readonly value: unknown
  readonly formula?: string | undefined
}): string {
  if (cell.formula) return cell.formula
  return cell.value === null ? '' : String(cell.value)
}

export function planChanges(
  plan: ChangePlan,
  sheetName: (sheetId: string) => string,
  t: TFunc,
  /** the workbook has more than one sheet: an address alone would not say which */
  manySheets = false,
): MindChange[] {
  const on = (what: string, sheetIds: readonly (string | undefined)[]): string => {
    const names = [...new Set(sheetIds)].flatMap((id) => (id === undefined ? [] : sheetName(id)))
    return manySheets && names.length > 0 ? `${what} · ${names.join(' → ')}` : what
  }
  const lines: MindChange[] = [
    ...plan.structuralChanges.map((change) => ({
      // the sheet it reads, where that is another one, then the sheet it writes
      where: on(t('aiChangeStructure'), [
        'sourceSheetId' in change.op ? change.op.sourceSheetId : undefined,
        'sheetId' in change.op ? change.op.sheetId : undefined,
        'targetSheetId' in change.op ? change.op.targetSheetId : undefined,
      ]),
      after: operationWords(change, t, sheetName),
    })),
    ...plan.formatChanges.map((c) => ({
      where: on(t('aiChangeFormat'), [c.sheetId]),
      after: formatWords(c.range, c.format, t),
    })),
  ]
  for (const change of plan.cellChanges.slice(0, MAX_CELLS)) {
    const before = cellText(change.before)
    lines.push({
      where: manySheets ? `${sheetName(change.sheetId)}!${change.address}` : change.address,
      // an empty cell has nothing to strike through
      ...(before ? { before } : {}),
      after: cellText(change.after) || t('aiCellEmpty'),
    })
  }
  const rest = plan.cellChanges.length - MAX_CELLS
  if (rest > 0) lines.push({ where: '…', after: t('aiMoreCells', { count: rest }) })
  for (const rename of plan.sheetRenames) {
    lines.push({ where: t('aiChangeSheet'), before: rename.before, after: rename.after })
  }
  for (const warning of plan.warnings) {
    // the one warning the gateway writes: broken references, by cell
    const cells = /^Formulas reference deleted targets and will break \(#REF!\): (.*)$/s.exec(
      warning,
    )?.[1]
    lines.push({ where: '⚠', after: cells ? t('cardRefWarning', { cells }) : warning })
  }
  return lines
}

/**
 * `deps` are the tools' own, but for `proposeOperations`, which only plans. A call that cannot be
 * planned throws with the tool's own reason; one this cannot show answers no lines.
 */
export async function previewCall(
  call: AgentToolCall,
  deps: SheetsSkillDeps,
  t: TFunc,
): Promise<MindChange[]> {
  if (call.name !== 'propose_operations') return []
  let planned: ChangePlan | undefined
  const execution = await executeWorkbookTool(call, {
    ...deps,
    proposeOperations: (operations, summary) => {
      const outcome = deps.proposeOperations(operations, summary)
      if (outcome.ok) planned = outcome.plan
      return outcome
    },
  })
  if (!planned) throw new Error(execution.output)
  const names = new Map(deps.getActiveSheetInfo().sheets.map((s) => [s.id, s.name]))
  const lines = planChanges(planned, (id) => names.get(id) ?? id, t, names.size > 1)
  // a batch of range writes lists no single cell: its own summary says what it does
  if (lines.length > 0) return lines
  const summary = call.input.summary
  return [{ where: t('aiChangeStructure'), after: String(summary) }]
}
