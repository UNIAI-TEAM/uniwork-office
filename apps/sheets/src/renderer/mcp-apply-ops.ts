import type { CellState } from '@genoffice/xlsx-gateway/domain/workbook.types'
import type { WorkbookOperation } from '@genoffice/xlsx-gateway/domain/workbook-dsl'
import { awaitFormulaValues, formulaTargetsFromOps, rememberFormulaValue } from './formula-values'
import { planFromOps } from './op-executor'
import { t } from './i18n/locale'
import type { ActiveWorkbook } from './univer-state'

/** Called once the steps before it have applied. */
type Step = () => readonly WorkbookOperation[]

interface McpApplyDeps {
  /** The workbook on the grid, or null while there is none to write to. */
  workbook(): ActiveWorkbook | null
  /** Asks later whether another workbook was opened since now. */
  workbookLeft(): () => boolean
  redactionsReady(): Promise<void>
  /** Why the ops may not run: nothing hidden is overwritten, moved or read into another cell. */
  refusal(ops: readonly WorkbookOperation[]): string | null
  /** Applies the steps one after the other, as one undo step. */
  run(steps: readonly Step[], left: () => boolean): Promise<{ ok: boolean; reason?: string }>
  readCells(addresses: string[], sheetId: string): Record<string, CellState>
}

/**
 * An MCP write belongs to the workbook it was asked for: another one is neither
 * changed nor read. `batch` is all of it as it was checked for shape: a sheet that
 * a step is yet to add goes by its name there, so each step is asked about again.
 */
export async function applyMcpOps(
  deps: McpApplyDeps,
  steps: readonly Step[],
  dryRun: boolean,
  batch: readonly WorkbookOperation[],
): Promise<unknown> {
  const left = deps.workbookLeft()
  if (!deps.workbook()) return { ok: false, reason: t('appNoWorkbookOpen') }
  await deps.redactionsReady()
  // taken again: a save may have opened the same workbook anew
  const workbook = deps.workbook()
  if (left() || !workbook) {
    return { ok: false, reason: 'Another workbook was opened meanwhile. Nothing was changed.' }
  }
  const reason = deps.refusal(batch)
  if (reason !== null) return { ok: false, reason }
  if (dryRun) {
    try {
      const plan = planFromOps(steps[0]!(), workbook, 'mcp')
      return {
        ok: true,
        dryRun: true,
        structuralChanges: plan.structuralChanges.map((change) => change.label),
        formatChanges: plan.formatChanges.map((change) => change.label),
        cellChanges: plan.cellChanges
          .slice(0, 100)
          .map((change) => ({ address: change.address, after: change.after.value })),
        cellChangeCount: plan.cellChanges.length,
        sheetRenames: plan.sheetRenames.map((rename) => `${rename.before} -> ${rename.after}`),
      }
    } catch (error: unknown) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  }
  const ops: WorkbookOperation[] = []
  const guarded = steps.map((step): Step => () => {
    const next = step()
    const refused = deps.refusal(next)
    if (refused !== null) throw new Error(refused)
    ops.push(...next)
    return next
  })
  const outcome = await deps.run(guarded, left)
  if (!outcome.ok) return outcome
  // A formula's text lands synchronously but its result is computed
  // asynchronously, so an immediate read of the cells this batch targeted
  // would show null and an agent could read that as a failed edit. Report
  // the computed values with the result (see formula-values.ts).
  const targets = formulaTargetsFromOps(ops)
  if (targets.length === 0) return outcome
  const values = await awaitFormulaValues(targets, (addresses, sheetId) =>
    left() ? {} : deps.readCells([...addresses], sheetId),
  )
  if (left()) {
    return {
      ok: false,
      reason:
        'Another workbook was opened meanwhile. The change went to the one before it; its results were not read.',
    }
  }
  // Remember which cells settled so the next save can write a real cached
  // <v> for them (the overlay skips the very cells a batch just wrote); the
  // value itself is read live at save time, see formula-values.ts.
  for (const cell of values) {
    rememberFormulaValue(cell.sheetId, cell.address, { formula: cell.formula ?? '' })
  }
  return { ...outcome, formulaValues: values }
}
