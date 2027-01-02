/**
 * The grid's right-click items that withhold the selected cells from the AI, or show them again.
 *
 * The cell context menu belongs to Univer, not to this app, so they are
 * contributed through `IMenuManagerService.mergeMenu` — the sanctioned
 * extension point — rather than by replacing the menu. That keeps every
 * built-in item (insert rows, sort, clear formatting…) working untouched, and
 * it is why the label is a Univer locale key: Univer resolves `title` through
 * its own LocaleService at render, so the item follows a language switch for
 * free and is worded exactly like its neighbours.
 *
 * Each item does what it says and never the opposite: a selection gets "hide" or
 * "show", and both only while the file is not sure which cells are hidden. The
 * app says which (`itemsFor`), each time the menu opens. The commands only report
 * the selection — deciding what to do with it belongs to the app.
 */
import { CommandType, ICommandService, UniverInstanceType, toDisposable } from '@univerjs/core'
import {
  ContextMenuGroup,
  ContextMenuPosition,
  IMenuManagerService,
  MenuItemType,
  getMenuHiddenObservable,
  type IMenuButtonItem,
} from '@univerjs/ui'
import { combineLatest, defer, map, of } from 'rxjs'

import type { UniverRuntime } from './univer-state'
import { cap } from './capabilities'

export const HIDE_SELECTION_COMMAND_ID = 'genoffice.sheets.command.hide-selection-from-ai'
export const SHOW_SELECTION_COMMAND_ID = 'genoffice.sheets.command.show-selection-to-ai'

/** The rectangle a right-click acted on, in zero-based screen coordinates. */
export interface SelectionRequest {
  readonly sheetId: string
  readonly startRow: number
  readonly endRow: number
  readonly startColumn: number
  readonly endColumn: number
  readonly isSingleCell: boolean
}

/** Which of the items the menu has. */
export interface RedactItems {
  readonly hide: boolean
  readonly show: boolean
}

export function installRedactMenu(
  runtime: UniverRuntime,
  onRequest: (selection: SelectionRequest) => void,
  onShow: (selection: SelectionRequest) => void,
  itemsFor: (selection: SelectionRequest) => RedactItems,
) {
  if (!cap('ai')) return toDisposable(() => {})
  const injector = runtime.univer.__getInjector()
  const commandService = injector.get(ICommandService)

  /**
   * The selected cells. Null when the click landed outside the grid (a header,
   * the formula bar): there is nothing to withhold, and no target to guess.
   */
  const selected = (): SelectionRequest | null => {
    const worksheet = runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()
    const range = worksheet?.getActiveRange()?.getRange()
    if (!worksheet || !range) return null
    return {
      sheetId: worksheet.getSheetId(),
      startRow: range.startRow,
      endRow: range.endRow,
      startColumn: range.startColumn,
      endColumn: range.endColumn,
      isSingleCell: range.startRow === range.endRow && range.startColumn === range.endColumn,
    }
  }
  /**
   * Univer subscribes each time the menu opens, several times at once. Looking at
   * a whole column of a big sheet takes a while, so they share one answer.
   */
  let answer: RedactItems | null = null
  const without = (item: keyof RedactItems) =>
    defer(() => {
      if (!answer) {
        const selection = selected()
        answer = selection ? itemsFor(selection) : { hide: true, show: false }
        queueMicrotask(() => (answer = null))
      }
      return of(!answer[item])
    })

  const report = (id: string, tell: (selection: SelectionRequest) => void) => ({
    id,
    type: CommandType.COMMAND,
    handler: () => {
      if (!cap('ai')) return false
      const selection = selected()
      if (!selection) return false
      tell(selection)
      return true
    },
  })
  const commands = [
    commandService.registerCommand(report(HIDE_SELECTION_COMMAND_ID, onRequest)),
    commandService.registerCommand(report(SHOW_SELECTION_COMMAND_ID, onShow)),
  ]

  injector.get(IMenuManagerService).mergeMenu({
    [ContextMenuPosition.MAIN_AREA]: {
      [ContextMenuGroup.OTHERS]: {
        [HIDE_SELECTION_COMMAND_ID]: {
          order: 100,
          menuItemFactory: (accessor): IMenuButtonItem => ({
            id: HIDE_SELECTION_COMMAND_ID,
            type: MenuItemType.BUTTON,
            title: 'sheets-ui.rightClick.hideSelectionFromAi',
            hidden$: combineLatest([
              getMenuHiddenObservable(accessor, UniverInstanceType.UNIVER_SHEET),
              without('hide'),
            ]).pipe(map((reasons) => reasons.some(Boolean))),
          }),
        },
        [SHOW_SELECTION_COMMAND_ID]: {
          order: 101,
          menuItemFactory: (): IMenuButtonItem => ({
            id: SHOW_SELECTION_COMMAND_ID,
            type: MenuItemType.BUTTON,
            title: 'sheets-ui.rightClick.showSelectionToAi',
            hidden$: without('show'),
          }),
        },
      },
    },
  })

  return toDisposable(() => {
    commands.forEach((command) => command.dispose())
    // mergeMenu has no inverse, so the item outlives this disposable; the
    // command it invokes is disposed, which is enough to make it inert.
  })
}
