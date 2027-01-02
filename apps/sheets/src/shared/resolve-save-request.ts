import type { CellEdit, SheetStructuralOps } from '@genoffice/xlsx-gateway/gateway/xlsx-gateway'
import type { StreamingSaveRequest } from '@genoffice/xlsx-gateway/gateway/xlsx-package-io'
import type { SheetRedactionState } from '@genoffice/xlsx-gateway/gateway/xlsx-redaction'
import {
  renameSheetInFormula,
  SheetEditError,
  type SheetEditPlan,
} from '@genoffice/xlsx-gateway/gateway/xlsx-sheets'
import type { WorkbookSaveRequest } from './desktop-api'
import { renameLinkSheet } from './link-sheet'

/** Translate renderer ids against the snapshot, including sheets created by this request. */
export function resolveSaveRequest(
  sheetNames: ReadonlyMap<string, string>,
  request: WorkbookSaveRequest,
) {
  // Sheet ops resolve first: added sheets have Univer ids the session map
  // doesn't know, so cell edits into them resolve through the op's name.
  const addedSheetNames = new Map<string, string>()
  const duplicateSources = new Map<string, string>()
  const renames: { sheetName: string; newName: string }[] = []
  const removals: string[] = []
  const hiddenChanges: { sheetName: string; hidden: boolean }[] = []
  const tabColorStates: { sheetName: string; color: string | null }[] = []
  const resolveSheetName = (sheetId: string): string => {
    const sheetName = addedSheetNames.get(sheetId) ?? sheetNames.get(sheetId)
    if (!sheetName) throw new Error(`Unknown worksheet ${sheetId}.`)
    return sheetName
  }
  let orderChanged = false
  for (const op of request.sheetOps) {
    if (op.kind === 'add-sheet') {
      addedSheetNames.set(op.sheetId, op.name)
      continue
    }
    if (op.kind === 'duplicate-sheet') {
      const sourceName = sheetNames.get(op.sourceSheetId)
      if (!sourceName) throw new Error(`Unknown duplicate source ${op.sourceSheetId}.`)
      addedSheetNames.set(op.sheetId, op.name)
      duplicateSources.set(op.sheetId, sourceName)
      continue
    }
    if (op.kind === 'reorder-sheets') {
      orderChanged = true
      continue
    }
    const sheetName = resolveSheetName(op.sheetId)
    if (op.kind === 'rename-sheet') renames.push({ sheetName, newName: op.newName })
    else if (op.kind === 'set-sheet-hidden') hiddenChanges.push({ sheetName, hidden: op.hidden })
    else if (op.kind === 'set-sheet-tab-color') tabColorStates.push({ sheetName, color: op.color })
    else removals.push(sheetName)
  }
  let sheetPlan: SheetEditPlan | undefined
  // Tab colors patch worksheet parts directly; every other operation needs a sheet plan.
  if (request.sheetOps.length > tabColorStates.length) {
    const renameByOriginal = new Map(renames.map((rename) => [rename.sheetName, rename.newName]))
    sheetPlan = {
      renames,
      additions: [...addedSheetNames].map(([sheetId, name]) => ({
        name,
        sourceSheetName: duplicateSources.get(sheetId),
      })),
      removals,
      hiddenChanges,
      orderChanged,
      order: request.sheetOrder.map((sheetId) => {
        const original = resolveSheetName(sheetId)
        return addedSheetNames.has(sheetId)
          ? original
          : (renameByOriginal.get(original) ?? original)
      }),
    }
  }

  // The writer renames every reference from the file's sheet names to the new
  // ones after these edits land. The renderer already speaks the new names, so
  // a name that moved to another sheet would be renamed twice: hand the writer
  // the file's name instead. Validations and sparklines on another sheet live
  // in x14 parts the writer does not rename, so they keep the new name.
  const originalByLive = new Map(
    renames.map((rename) => [rename.newName.toLowerCase(), rename.sheetName]),
  )
  // A new sheet has no other name to hand over, so the writer would point its
  // references at the renamed sheet. Refuse, as the writer does for its cells.
  const added = new Set([...addedSheetNames.values()].map((name) => name.toLowerCase()))
  const originalName = (name: string): string | undefined => {
    const live = name.toLowerCase()
    const taken = renames.find(({ sheetName }) => sheetName.toLowerCase() === live)
    if (taken && added.has(live)) {
      throw new SheetEditError(
        `Sheet "${taken.sheetName}" is renamed while a new sheet takes its old name in the same save — ` +
          'save with the new sheet under another name first, then rename it.',
      )
    }
    return originalByLive.get(live)
  }
  const originalReference = (reference: string): string =>
    originalByLive.size === 0 ? reference : renameSheetInFormula(reference, originalName)
  const originalSeries = <
    T extends { valuesRef?: string | undefined; categoriesRef?: string | undefined },
  >(
    series: T,
  ): T => ({
    ...series,
    ...(series.valuesRef === undefined ? {} : { valuesRef: originalReference(series.valuesRef) }),
    ...(series.categoriesRef === undefined
      ? {}
      : { categoriesRef: originalReference(series.categoriesRef) }),
  })

  const edits: CellEdit[] = request.edits.map((edit) => ({
    sheetName: resolveSheetName(edit.sheetId),
    row: edit.row,
    column: edit.column,
    writeValue: edit.writeValue,
    cell: {
      value: edit.value,
      formula: edit.formula === undefined ? undefined : originalReference(edit.formula),
    },
    style: edit.style,
    rich: edit.rich,
    styleReset: edit.styleReset,
  }))
  const bulkConstantFills = (request.bulkConstantFills ?? []).map(({ sheetId, ...fill }) => ({
    sheetName: resolveSheetName(sheetId),
    ...fill,
  }))
  const opsBySheet = new Map<string, SheetStructuralOps['ops'][number][]>()
  for (const op of request.structuralOps) {
    const sheetName = resolveSheetName(op.sheetId)
    const sheetOps = opsBySheet.get(sheetName) ?? []
    if ('range' in op) {
      sheetOps.push({ kind: op.kind, range: op.range })
    } else if ('size' in op) {
      sheetOps.push({
        kind: op.kind,
        start: op.start,
        end: op.end,
        size: op.size,
        ...(op.fitted ? { fitted: true } : {}),
      })
    } else if ('level' in op) {
      sheetOps.push({
        kind: op.kind,
        start: op.start,
        end: op.end,
        level: op.level,
        ...(op.collapsed === undefined ? {} : { collapsed: op.collapsed }),
      })
    } else if ('summaryBelow' in op) {
      sheetOps.push({
        kind: op.kind,
        summaryBelow: op.summaryBelow,
        summaryRight: op.summaryRight,
      })
    } else if ('hidden' in op) {
      sheetOps.push({ kind: op.kind, start: op.start, end: op.end, hidden: op.hidden })
    } else if ('style' in op) {
      sheetOps.push({ kind: op.kind, start: op.start, end: op.end, style: op.style })
    } else if ('before' in op) {
      sheetOps.push({
        kind: op.kind,
        index: op.index,
        count: op.count,
        before: op.before,
        ...(op.undo ? { undo: op.undo } : {}),
      })
    } else {
      sheetOps.push({
        kind: op.kind,
        index: op.index,
        count: op.count,
        ...(op.undo ? { undo: op.undo } : {}),
      })
    }
    opsBySheet.set(sheetName, sheetOps)
  }
  const structuralOps: SheetStructuralOps[] = [...opsBySheet].map(([sheetName, ops]) => ({
    sheetName,
    ops,
  }))
  const linksBySheet = new Map<string, { row: number; column: number; target: string | null }[]>()
  for (const link of request.hyperlinkEdits) {
    const sheetName = resolveSheetName(link.sheetId)
    const sheetLinks = linksBySheet.get(sheetName) ?? []
    sheetLinks.push({
      row: link.row,
      column: link.column,
      target: link.target === null ? null : renameLinkSheet(link.target, originalName),
    })
    linksBySheet.set(sheetName, sheetLinks)
  }
  const formulaValuesBySheet = new Map<
    string,
    { row: number; column: number; value: string | number | boolean | null | { error: string } }[]
  >()
  for (const cell of request.formulaValues) {
    const sheetName = resolveSheetName(cell.sheetId)
    const list = formulaValuesBySheet.get(sheetName) ?? []
    list.push({ row: cell.row, column: cell.column, value: cell.value })
    formulaValuesBySheet.set(sheetName, list)
  }
  const redactions = request.redactionStates ?? null
  const redactionStates =
    redactions !== null && 'placesUnknown' in redactions
      ? { placesUnknown: marksOf(redactions.placesUnknown) }
      : redactions && marksOf(redactions)
  const slicerState =
    (request.slicerState ?? null) === null
      ? null
      : {
          slicers: request.slicerState!.slicers.map(({ sheetId, ...slicer }) => ({
            sheetName: resolveSheetName(sheetId),
            ...slicer,
          })),
          removals: [...request.slicerState!.removals],
        }
  return {
    edits,
    args: {
      structuralOps,
      chartEdits: request.chartEdits.map((edit) => ({
        ...edit,
        ...(edit.series === undefined ? {} : { series: edit.series.map(originalSeries) }),
        ...(edit.seriesSet === undefined ? {} : { seriesSet: edit.seriesSet.map(originalSeries) }),
      })),
      sheetPlan,
      filterStates: request.filterStates.map((state) => ({
        sheetName: resolveSheetName(state.sheetId),
        filter: state.filter,
        hiddenRows: state.hiddenRows,
        ...(state.hiddenRowMask ? { hiddenRowMask: state.hiddenRowMask } : {}),
        visibilityRange: state.visibilityRange,
      })),
      hyperlinkEdits: [...linksBySheet].map(([sheetName, links]) => ({ sheetName, edits: links })),
      cfStates: request.cfStates.map((state) => ({
        sheetName: resolveSheetName(state.sheetId),
        rules: state.rules.map((rule) =>
          rule.rule.subType === 'formula' && typeof rule.rule.value === 'string'
            ? { ...rule, rule: { ...rule.rule, value: originalReference(rule.rule.value) } }
            : rule,
        ),
      })),
      dvStates: request.dvStates.map((state) => ({
        sheetName: resolveSheetName(state.sheetId),
        rules: state.rules,
      })),
      sheetProtections: request.sheetProtections.map(({ sheetId, ...state }) => ({
        sheetName: resolveSheetName(sheetId),
        ...state,
      })),
      definedNamesState: request.definedNamesState,
      visualAdditions: request.visualAdditions.map((addition) => ({
        sheetName: resolveSheetName(addition.sheetId),
        anchor: addition.anchor,
        chart: addition.chart && {
          ...addition.chart,
          series: addition.chart.series.map(originalSeries),
        },
        shape: addition.shape,
        image: addition.image,
      })),
      pageSetupStates: request.pageSetupStates.map(({ sheetId, ...state }) => ({
        sheetName: resolveSheetName(sheetId),
        ...state,
      })),
      noteStates: request.noteStates.map(({ sheetId, notes }) => ({
        sheetName: resolveSheetName(sheetId),
        notes,
      })),
      tableAdditions: request.tableAdditions.map((table) => ({
        sheetName: resolveSheetName(table.sheetId),
        area: table.area,
        name: table.name,
        columnNames: table.columnNames,
        style: table.style,
        bandedRows: table.bandedRows,
        options: {
          headerRow: table.headerRow,
          totalsRow: table.totalsRow,
          firstColumn: table.firstColumn,
          lastColumn: table.lastColumn,
          bandedColumns: table.bandedColumns,
          filterButton: table.filterButton,
        },
      })),
      tableEdits: (request.tableEdits ?? []).map(({ sheetId, ...edit }) => ({
        ...edit,
        sheetName: resolveSheetName(sheetId),
      })),
      cellImageAdditions: (request.cellImageAdditions ?? []).map(({ sheetId, ...addition }) => ({
        sheetName: resolveSheetName(sheetId),
        ...addition,
      })),
      cellImageRemovals: (request.cellImageRemovals ?? []).map(({ sheetId, row, column }) => ({
        sheetName: resolveSheetName(sheetId),
        row,
        column,
      })),
      pivotAdditions: request.pivotAdditions.map((pivot) => ({
        sheetName: resolveSheetName(pivot.sheetId),
        sourceSheetName: resolveSheetName(pivot.sourceSheetId),
        sourceArea: pivot.sourceArea,
        location: pivot.location,
        name: pivot.name,
        fieldNames: pivot.fieldNames,
        rowFieldIndices: pivot.rowFieldIndices,
        columnFieldIndex: pivot.columnFieldIndex,
        pageFieldIndices: pivot.pageFieldIndices,
        pageLevelItems: pivot.pageLevelItems,
        pageItems: pivot.pageItems,
        axisMembers: pivot.axisMembers,
        rowItems: pivot.rowItems,
        rowLevelItems: pivot.rowLevelItems,
        rowLines: pivot.rowLines,
        columnItems: pivot.columnItems,
        columnFieldIndices: pivot.columnFieldIndices,
        colLevelItems: pivot.colLevelItems,
        colLines: pivot.colLines,
        groupings: pivot.groupings,
        filters: pivot.filters,
        rowHiddenItems: pivot.rowHiddenItems,
        colHiddenItems: pivot.colHiddenItems,
        values: pivot.values,
      })),
      pivotCacheRefreshPaths: request.pivotCacheRefreshPaths,
      pivotRefreshUpdates: request.pivotRefreshUpdates.map((update) => ({
        cachePath: update.cachePath,
        sheetName: resolveSheetName(update.sheetId),
        newOutputRef: update.newOutputRef,
        ...(update.relayout === undefined
          ? {}
          : {
              relayout: (({ sheetId: _sheetId, sourceSheetId, ...rest }) => ({
                ...rest,
                sourceSheetName: resolveSheetName(sourceSheetId),
              }))(update.relayout),
            }),
      })),
      visualEdits: request.visualEdits,
      sparklineAdditions: request.sparklineAdditions.map(({ sheetId, ...group }) => ({
        sheetName: resolveSheetName(sheetId),
        ...group,
      })),
      formulaValues: [...formulaValuesBySheet].map(([sheetName, cells]) => ({ sheetName, cells })),
      themeState: request.themeState,
      workbookProtectionState: request.workbookProtectionState,
      protectedRangeStates: request.protectedRangeStates.map((state) => ({
        sheetName: resolveSheetName(state.sheetId),
        ranges: state.ranges,
      })),
      bulkConstantFills,
      tabColorStates,
      redactionStates,
      slicerState,
      externalLinkOps: request.externalLinkOps ?? null,
    } satisfies Omit<StreamingSaveRequest, 'client' | 'sourcePath' | 'targetPath' | 'edits'>,
  }
}

function marksOf(states: readonly SheetRedactionState[]): SheetRedactionState[] {
  return states.map((state) => ({
    sheetName: state.sheetName,
    ...(state.added ? { added: true } : {}),
    marks: state.marks.map((mark) => ({
      startRow: mark.startRow,
      endRow: mark.endRow,
      startColumn: mark.startColumn,
      endColumn: mark.endColumn,
      label: mark.label,
      ...('previousFill' in mark ? { previousFill: mark.previousFill ?? null } : {}),
    })),
  }))
}
