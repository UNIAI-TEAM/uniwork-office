/**
 * While a change is being made (undo-batch.ts) the person may look at the workbook and nothing
 * else. This is the one check, and it names what may run: a command it does not name is refused,
 * said on screen, and never kept for later.
 *
 * Two doors lead to it. Ribbon, menu and dialog commands come through `refusedWhileChanging`. What
 * the grid sends itself (shortcuts, context menu, drags, paste, the cell editor and the formula
 * bar) comes through Univer's command service, which `installLookOnlyGate` stands in front of.
 */
import { CommandType, ICommandService } from '@univerjs/core'

import { t } from './i18n/locale'
import { changeRunning, changeStarting, insideBatch } from './undo-batch'
import { journalSuppression, type UniverRuntime } from './univer-state'
import { vetoUniverCommand } from './very-hidden-sheets'

/** What only looks. Nothing here may write a cell, a format, a size, a sheet or an object. */
export const LOOK_ONLY: ReadonlySet<string> = new Set([
  // ribbon and menus
  'scroll-to-active',
  'zoom-in',
  'zoom-out',
  'zoom-reset',
  'zoom-to-selection',
  'copy',
  'visual:copy',
  'find',
  'replace',
  'error-checking',
  'trace-precedents',
  'trace-dependents',
  'remove-arrows',
  'workbook-statistics',
  'export-pdf',
  'cf-open',
  'dv-open',
  'dv-dropdown-open',
  'comments-pane-toggle',
  'note-pictures-pane-toggle',
  'watch-window',
  'external-links-panel',
  'chart-select-data',
  'chart-format-pane',

  // the grid: select
  'sheet.operation.set-selections',
  'sheet.operation.set-activate-cell-edit',
  'sheet.command.move-selection',
  'sheet.command.move-selection-enter-tab',
  'sheet.command.expand-selection',
  'sheet.command.select-all',
  'sheet.command.select-range',
  'sheet.command.set-worksheet-activate',
  'sheet.operation.set-worksheet-active',
  'genoffice.command.move-selection-excel-jump',
  'genoffice.command.expand-selection-excel-jump',
  'genoffice.command.activate-adjacent-sheet',
  'genoffice.command.select-sheet-home',
  'genoffice.command.select-sheet-end',
  'genoffice.command.select-row-home',
  'genoffice.command.select-whole-column',
  'genoffice.command.select-whole-row',
  'genoffice.command.extend-selection-sheet-home',
  'genoffice.command.extend-selection-sheet-end',
  'genoffice.command.extend-selection-row-home',
  'drawing.operation.set-drawing-selected',
  'sheet.operation.clear-drawing-transformer',
  'sheet.operation.close-image-crop',
  // scroll and zoom
  'sheet.command.scroll-view',
  'sheet.command.scroll-view-reset',
  'sheet.command.scroll-to-cell',
  'sheet.command.set-scroll-relative',
  'sheet.operation.set-scroll',
  'sheet.operation.scroll-to-cell',
  'sheet.operation.scroll-to-range',
  'sheet.command.change-zoom-ratio',
  'sheet.command.set-zoom-ratio',
  'sheet.operation.set-zoom-ratio',
  // find and copy
  'ui.operation.open-find-dialog',
  'ui.operation.open-replace-dialog',
  'ui.operation.go-to-next-match',
  'ui.operation.go-to-previous-match',
  'ui.operation.focus-selection',
  'univer.command.copy',
  'sheet.command.copy',
  'sheet.command.copy-formula-only',
  // panes, menus and lists
  'base-ui.operation.toggle-shortcut-panel',
  'sidebar.operation.defined-name',
  'sheet.operation.open.conditional.formatting.panel',
  'data-validation.operation.open-validation-panel',
  'data-validation.operation.close-validation-panel',
  'data-validation.operation.toggle-validation-panel',
  'sheet.operation.show-data-validation-dropdown',
  'sheet.operation.hide-data-validation-dropdown',
  'sheet.operation.open.numfmt.panel',
  'sheet.operation.close.numfmt.panel',
  'sheet.operation.open-filter-panel',
  'sheet.operation.open-table-filter-panel',
  'sheet.operation.close-filter-panel',
  'sheets.paste-special.open',
  // these hand a ribbon command on, which is checked when it gets there
  'genoffice.ctx.shell-command',
  'genoffice.command.run-app-command',
  'genoffice.command.released-shortcut',

  // what the grid draws for itself: the formula bar's text of the selected cell, the size of the
  // headers, the rows still to be measured
  'doc.command-replace-snapshot',
  'doc.command-cover-content',
  'doc.operation.set-selections',
  'doc.operation.set-zoom-ratio',
  'doc.command.set-zoom-ratio',
  'sheet.command.set-row-header-width',
  'sheet.command.set-col-header-height',
  'sheet.operation.mark-dirty-row-auto-height',
  'sheet.operation.cancel-mark-dirty-row-auto-height',
])

/** The same with an argument; `error:` only shows its text. */
const LOOK_ONLY_WITH_ARGUMENT = /^(zoom|page-row|page-col|error):/

const CELL_EDITOR_OPERATION = 'sheet.operation.set-cell-edit-visible'
const ESC = 27

export function looksOnly(id: string, params?: unknown): boolean {
  if (LOOK_ONLY.has(id) || LOOK_ONLY_WITH_ARGUMENT.test(id)) return true
  // Esc leaves the cell as it was. Closing it otherwise writes the entry: refused, it stays open.
  const editor = params as { visible?: boolean; keycode?: number } | undefined
  return id === CELL_EDITOR_OPERATION && editor?.visible === false && editor.keycode === ESC
}

/** set while an action that had begun before the change goes on writing */
let begun = false

/**
 * The next write of an action of several steps that was let in before the change began (a Goal
 * Seek's guesses, a merge of workbooks): refused half way it would leave the workbook torn. The
 * Mind merges attached workbooks by the same steps.
 */
export function asBegun<T>(write: () => T): T {
  const outer = begun
  begun = true
  try {
    return write()
  } finally {
    begun = outer
  }
}

const closed = (): boolean => changeRunning() && !changeStarting() && !insideBatch() && !begun

/** Whether the person's `command` may not run now; then `say` has shown why. */
export function refusedWhileChanging(command: string, say: (line: string) => void): boolean {
  if (!closed() || looksOnly(command)) return false
  say(t('appChangeRunning'))
  return true
}

/**
 * Must be installed before any other listener: those act on a command as soon as they see it.
 * Univer's own `BeforeCommandExecute` event leaves out undo and redo, so this is a listener of the
 * command service.
 *
 * Told apart from the person's here: what the batch writes (`insideBatch`), what loads the sheet
 * (`journalSuppression`), and mutations. A mutation is how a command that was let in does its work,
 * or the formula engine's result; the grid's menus, keys and drags never send one by itself.
 */
export function installLookOnlyGate(
  runtime: UniverRuntime,
  say: (line: string) => void,
): { dispose(): void } {
  const commands = runtime.univer.__getInjector().get(ICommandService)
  return commands.beforeCommandExecuted((command) => {
    if (command.type === CommandType.MUTATION || journalSuppression.active || !closed()) return
    if (looksOnly(command.id, command.params)) return
    say(t('appChangeRunning'))
    vetoUniverCommand(commands, command, 'another change is being made')
  })
}
