/**
 * The grid's right-click item that withholds the selected cells from the AI.
 *
 * The cell context menu belongs to Univer, not to this app, so the item is
 * contributed through `IMenuManagerService.mergeMenu` — the sanctioned
 * extension point — rather than by replacing the menu. That keeps every
 * built-in item (insert rows, sort, clear formatting…) working untouched, and
 * it is why the label is a Univer locale key: Univer resolves `title` through
 * its own LocaleService at render, so the item follows a language switch for
 * free and is worded exactly like its neighbours.
 *
 * The gesture is one item doing both jobs, as in slides: marking a fresh
 * selection asks what it stands for, and a selection that is already withheld
 * offers to stop withholding it. The command only reports the selection —
 * deciding what to do with it belongs to the app, which owns the dialog.
 *
 * A second item is there only while the file is not sure which cells are hidden:
 * then any selection can be shown again, and hiding must stay possible too.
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
import { defer, of } from 'rxjs'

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

export function installRedactMenu(
  runtime: UniverRuntime,
  onRequest: (selection: SelectionRequest) => void,
  onShow: (selection: SelectionRequest) => void = () => {},
  placesUnknown: () => boolean = () => false,
) {
  if (!cap('ai')) return toDisposable(() => {})
  const injector = runtime.univer.__getInjector()
  const commandService = injector.get(ICommandService)

  const report = (id: string, tell: (selection: SelectionRequest) => void) => ({
    id,
    type: CommandType.COMMAND,
    handler: () => {
      if (!cap('ai')) return false
      const workbook = runtime.univerAPI.getActiveWorkbook()
      const worksheet = workbook?.getActiveSheet()
      // No active range means the click landed outside the grid (a header, the
      // formula bar); there is nothing to withhold, so the item does nothing
      // rather than guessing a target.
      const range = worksheet?.getActiveRange()?.getRange()
      if (!worksheet || !range) return false
      tell({
        sheetId: worksheet.getSheetId(),
        startRow: range.startRow,
        endRow: range.endRow,
        startColumn: range.startColumn,
        endColumn: range.endColumn,
        isSingleCell: range.startRow === range.endRow && range.startColumn === range.endColumn,
      })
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
            hidden$: getMenuHiddenObservable(accessor, UniverInstanceType.UNIVER_SHEET),
          }),
        },
        [SHOW_SELECTION_COMMAND_ID]: {
          order: 101,
          menuItemFactory: (): IMenuButtonItem => ({
            id: SHOW_SELECTION_COMMAND_ID,
            type: MenuItemType.BUTTON,
            title: 'sheets-ui.rightClick.showSelectionToAi',
            // asked each time the menu opens
            hidden$: defer(() => of(!placesUnknown())),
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
