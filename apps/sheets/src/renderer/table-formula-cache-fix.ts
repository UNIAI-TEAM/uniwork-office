/**
 * Univer keeps the parsed form of a formula by its text, and a name like
 * `Sales[Qty]` is parsed into the range the table had at that moment. When a
 * table changes, the engine parses the formulas that name it again for the
 * next calculation only and leaves the old entry in place, so every later
 * calculation reads the old range again: after Resize Table a sum shows and
 * saves the total of the old rows. A formula calculated before its table was
 * known stays an error in the same way.
 *
 * Drop all entries whenever a table is set or removed. Those that name the
 * table cannot be picked out: a key over 64 characters is kept as a hash, and
 * the unit id at the start of each key is longer than that here.
 */
import { ICommandService } from '@univerjs/core'
import {
  IFunctionService,
  RemoveSuperTableMutation,
  SetSuperTableMutation,
} from '@univerjs/engine-formula'

import type { UniverRuntime } from './univer-state'

export function installTableFormulaCacheFix(runtime: Pick<UniverRuntime, 'univer'>): {
  dispose(): void
} {
  const injector = runtime.univer.__getInjector()
  const functions = injector.get(IFunctionService)
  return injector.get(ICommandService).onCommandExecuted((command) => {
    if (command.id === SetSuperTableMutation.id || command.id === RemoveSuperTableMutation.id) {
      // every key contains the empty text
      functions.deleteFormulaAstCacheKey('')
    }
  })
}
