/// Univer glue for the sheet-tab context menu. Every structural change goes
/// through the stock sheet commands so the mutation listener in App journals
/// it (insert/remove/order/hidden/tab-color) exactly like the ribbon paths.
import { IConfirmService } from '@univerjs/core'

import { t } from './i18n/locale'
import { finalOrder, planReorder, type SheetTabEntry } from './sheet-tab-menu'
import { showToast } from './toast-bus'
import type { LazyWorkbookState, UniverRuntime } from './univer-state'

const INSERT_SHEET = 'sheet.command.insert-sheet'
const REMOVE_SHEET = 'sheet.command.remove-sheet'
const COPY_SHEET = 'sheet.command.copy-sheet'
const RENAME_SHEET = 'sheet.operation.rename-sheet'
const SET_ORDER = 'sheet.command.set-worksheet-order'
const SET_TAB_COLOR = 'sheet.command.set-tab-color'
const HIDE_SHEET = 'sheet.command.set-worksheet-hidden'
const SHOW_SHEET = 'sheet.command.set-worksheet-show'
const ACTIVATE_SHEET = 'sheet.operation.set-worksheet-active'

export interface SheetTabInfo extends SheetTabEntry {
  readonly tabColor: string | null
}

export interface SheetTabActions {
  listSheets(): SheetTabInfo[]
  activeSheetId(): string | null
  activate(id: string): Promise<void>
  /// Excel inserts in front of the active sheet and activates the new one.
  insertBefore(id: string): Promise<void>
  /// Resolves true only when the user confirmed and the sheets were removed.
  remove(ids: readonly string[]): Promise<boolean>
  rename(id: string): void
  moveOrCopy(ids: readonly string[], beforeId: string | null, copy: boolean): Promise<void>
  setTabColor(ids: readonly string[], hex: string | null): Promise<void>
  hide(ids: readonly string[]): Promise<void>
  show(ids: readonly string[]): Promise<void>
  notify(message: string): void
}

export function createSheetTabActions(deps: {
  readonly univerRef: { readonly current: UniverRuntime | null }
  readonly lazyWorkbookRef: { readonly current: LazyWorkbookState | null }
  /** Asks later whether another workbook was opened since now. */
  readonly workbookLeft: () => () => boolean
  readonly notify: (message: string) => void
}): SheetTabActions {
  const workbook = () => deps.univerRef.current?.univerAPI.getActiveWorkbook() ?? null
  const run = async (id: string, params: object): Promise<boolean> => {
    const runtime = deps.univerRef.current
    if (!runtime) return false
    try {
      return Boolean(await runtime.univerAPI.executeCommand(id, params))
    } catch {
      return false
    }
  }
  const orderIds = (): string[] =>
    workbook()
      ?.getSheets()
      .map((s) => s.getSheetId()) ?? []

  // The ids that are handed in are of the sheets that were listed last, for the menu.
  let listed: {
    left: () => boolean
    unitId: string | null
    ids: Set<string>
    /** the sheets that were not in the file yet */
    added: ReadonlySet<string>
  } | null = null
  /**
   * The workbook that was listed, for all a choice does to it: asked again before every
   * command, since another one can be opened between two of them.
   */
  const asListed = () => {
    const then = listed
    let told = false
    const left = (): boolean => {
      if (!then?.left()) return false
      if (!told) {
        told = true
        deps.notify(t('appOtherWorkbookNow'))
        showToast(t('appOtherWorkbookNow'), 'error')
      }
      return true
    }
    /**
     * Gives the ids of `from` as they are now. File ids are alike in every workbook, so
     * nothing is done in one that was opened since; after a save of the same one, in a
     * grid of its own, a sheet that was added has another id. A name does not tell which it
     * is, so it is found only when there is no doubt: it was the only one added, and one
     * sheet is there now that was not. One of the file keeps its id: when that is gone, so
     * is the sheet.
     */
    const now = (from: readonly string[]): string[] => {
      if (left()) return []
      const wb = workbook()
      const sheets = wb?.getSheets() ?? []
      const saved = wb?.getId() !== then?.unitId
      const since = sheets.filter((one) => !then?.ids.has(one.getSheetId()))
      const certain = saved && then?.added.size === 1 && since.length === 1
      return from.flatMap((id) => {
        const sheet =
          sheets.find((one) => one.getSheetId() === id) ??
          (certain && then.added.has(id) ? since[0] : undefined)
        return sheet ? [sheet.getSheetId()] : []
      })
    }
    return {
      left,
      now,
      /** The command on one of the sheets, or nothing when it is not there any more. */
      on: async (command: string, id: string, params: object = {}): Promise<boolean> => {
        const [subUnitId] = now([id])
        const unitId = workbook()?.getId()
        return subUnitId && unitId ? run(command, { unitId, subUnitId, ...params }) : false
      },
      /** A sheet that came out of a command is not one that a save put there. */
      add: (id: string) => void then?.ids.add(id),
    }
  }

  const activate = async (id: string): Promise<void> => {
    const unitId = workbook()?.getId()
    if (unitId) await run(ACTIVATE_SHEET, { unitId, subUnitId: id })
  }

  const reorder = async (
    chosen: ReturnType<typeof asListed>,
    from: readonly string[],
    before: string | null,
  ): Promise<void> => {
    const ids = new Set(chosen.now(from))
    if (ids.size === 0) return
    const beforeId = (before !== null && chosen.now([before])[0]) || null
    const order = orderIds()
    for (const step of planReorder(order, finalOrder(order, ids, beforeId), ids)) {
      await chosen.on(SET_ORDER, step.id, { order: step.to })
    }
  }

  return {
    listSheets() {
      const file = deps.lazyWorkbookRef.current?.file
      const sheets = workbook()?.getSheets() ?? []
      listed = {
        left: deps.workbookLeft(),
        unitId: workbook()?.getId() ?? null,
        ids: new Set(sheets.map((sheet) => sheet.getSheetId())),
        added: new Set(
          sheets
            .filter((sheet) => !file?.sheets.some(({ id }) => id === sheet.getSheetId()))
            .map((sheet) => sheet.getSheetId()),
        ),
      }
      return sheets.map((sheet) => {
        const id = sheet.getSheetId()
        return {
          id,
          name: sheet.getSheetName(),
          hidden: sheet.isSheetHidden(),
          veryHidden: file?.sheets.find((s) => s.id === id)?.veryHidden === true,
          tabColor: sheet.getTabColor() || null,
        }
      })
    },
    activeSheetId() {
      // Univer throws while a workbook is between snapshots (no active sheet).
      try {
        return workbook()?.getActiveSheet().getSheetId() ?? null
      } catch {
        return null
      }
    },
    activate,
    async insertBefore(id) {
      const chosen = asListed()
      const [at] = chosen.now([id])
      const wb = workbook()
      if (!wb || at === undefined) return
      const before = new Set(orderIds())
      const index = Math.max(0, orderIds().indexOf(at))
      if (!(await run(INSERT_SHEET, { unitId: wb.getId(), index })) || chosen.left()) return
      const added = orderIds().find((sheetId) => !before.has(sheetId))
      if (added) await activate(added)
    },
    async remove(ids) {
      const runtime = deps.univerRef.current
      if (!runtime || ids.length === 0) return false
      const chosen = asListed()
      const confirmed = await runtime.univer
        .__getInjector()
        .get(IConfirmService)
        .confirm({
          id: 'genoffice.sheet-tab.delete',
          title: { title: t('dlgSheetDeleteTitle') },
          children: { title: t('dlgSheetDeleteBody', { count: ids.length }) },
          cancelText: t('dlgCancel'),
          confirmText: t('dlgSheetDeleteConfirm'),
        })
      if (!confirmed) return false
      let removed = false
      for (const id of ids) {
        if (chosen.left()) break
        // Mind and a save can put another sheet in its place under the question: what is
        // deleted has the very id that was asked about
        if (!orderIds().includes(id)) continue
        removed = (await chosen.on(REMOVE_SHEET, id)) || removed
      }
      return removed
    },
    rename(id) {
      void asListed().on(RENAME_SHEET, id)
    },
    async moveOrCopy(ids, beforeId, copy) {
      const chosen = asListed()
      if (!copy) return reorder(chosen, ids, beforeId)
      const clones: string[] = []
      for (const id of ids) {
        const before = new Set(orderIds())
        await chosen.on(COPY_SHEET, id)
        if (chosen.left()) return
        const clone = orderIds().find((sheetId) => !before.has(sheetId))
        if (!clone) continue
        chosen.add(clone)
        clones.push(clone)
      }
      if (clones.length === 0) return
      await reorder(chosen, clones, beforeId)
      await chosen.on(ACTIVATE_SHEET, clones[clones.length - 1]!)
    },
    async setTabColor(ids, hex) {
      const chosen = asListed()
      for (const id of ids) await chosen.on(SET_TAB_COLOR, id, { value: hex ?? '' })
    },
    async hide(ids) {
      const chosen = asListed()
      for (const id of ids) await chosen.on(HIDE_SHEET, id)
    },
    async show(ids) {
      const chosen = asListed()
      for (const id of ids) await chosen.on(SHOW_SHEET, id)
    },
    notify: deps.notify,
  }
}
