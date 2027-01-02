/**
 * Rows, columns and sheets stay where they are until it is known what is hidden.
 *
 * The marks name cells of the file. While they are not read, a save leaves them
 * as they are there, so one that also moves rows, columns or sheets is refused
 * (`RedactionMarks.blocksSave`), and its recovery copy with it. This refuses the
 * change itself, before anything of it is done: typing and saving go on.
 *
 * Every way in is a grid command or its mutations: menus, keys, the ribbon, a
 * dragged tab or row, a paste that makes the sheet longer, undo and redo, Mind
 * and MCP. What does several things in one go asks first (`moveRefusal`,
 * `moveRefusalAfterWait`), so that it does not stop half way.
 */
import { ICommandService, IUndoRedoService } from '@univerjs/core'

import { t } from './i18n/locale'
import type { RedactionMarks } from './redaction-marks'
import { journalSuppression, type UniverRuntime } from './univer-state'
import { vetoUniverCommand } from './very-hidden-sheets'

const MOVING_MUTATION =
  /^sheet\.mutation\.(insert-row|remove-rows|insert-col|remove-col|move-rows|move-columns|insert-sheet|remove-sheet|set-worksheet-name|set-worksheet-order)$/
/** The commands that do more than such a mutation, or ask something before it. */
const MOVING_COMMAND =
  /^sheet\.command\.(((insert|remove)-(row|col)|insert-multi-(rows|cols)|insert-range-move)(-.+)?|append-row|move-(rows|cols)|(insert|remove|copy)-sheet(-confirm)?|set-worksheet-(name|order))$/

let open: { readonly marks: RedactionMarks; readonly tell: (message: string) => void } | null = null

/** Why rows, columns and sheets may not change now, told to the person too; null when they may. */
export function moveRefusal(): string | null {
  if (!open || open.marks.known) return null
  const message = t(open.marks.loading ? 'redactMoveLoading' : 'redactMoveUnread')
  // reads them again after a failure, so that trying again can work
  void open.marks.ready()
  open.tell(message)
  return message
}

/** The same once the marks are read, or not within the limit. */
export async function moveRefusalAfterWait(): Promise<string | null> {
  await open?.marks.ready()
  return moveRefusal()
}

/** Before every other listener: some answer a command with steps of their own. */
export function installMoveGate(
  runtime: UniverRuntime,
  marks: RedactionMarks,
  tell: (message: string) => void,
): void {
  open = { marks, tell }
  const injector = runtime.univer.__getInjector()
  const commands = injector.get(ICommandService)
  const history = injector.get(IUndoRedoService)
  const moves = (id: string): boolean => {
    if (id === 'univer.command.undo' || id === 'univer.command.redo') {
      const undo = id === 'univer.command.undo'
      const step = undo ? history.pitchTopUndoElement() : history.pitchTopRedoElement()
      const mutations = undo ? step?.undoMutations : step?.redoMutations
      return mutations?.some((mutation) => MOVING_MUTATION.test(mutation.id)) === true
    }
    return MOVING_MUTATION.test(id) || MOVING_COMMAND.test(id)
  }
  // The tab bar lets go of its clicks before it asks for the order, and takes them
  // up again with the next change it hears of: a refusal is none. A name typed on
  // a tab is in the page already, and no drawing takes it back.
  const redrawTabs = (): void => {
    const workbook = runtime.univerAPI.getActiveWorkbook()
    if (!workbook) return
    for (const tab of document.querySelectorAll('[data-u-comp=slide-tab-item]')) {
      const name = workbook.getSheetBySheetId(tab.getAttribute('data-id') ?? '')?.getSheetName()
      const shown = tab.querySelector('span')
      if (name !== undefined && shown && shown.textContent !== name) shown.textContent = name
    }
    const sheet = { unitId: workbook.getId(), subUnitId: workbook.getActiveSheet().getSheetId() }
    void commands.executeCommand('sheet.operation.set-worksheet-active', sheet)
  }
  commands.beforeCommandExecuted((command) => {
    if (marks.known || journalSuppression.active || !moves(command.id)) return
    moveRefusal()
    if (/set-worksheet-(name|order)$/.test(command.id)) queueMicrotask(redrawTabs)
    vetoUniverCommand(commands, command, 'the hidden cells are not known')
  })
}
