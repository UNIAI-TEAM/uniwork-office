/**
 * The way out of a file that is not sure which cells are hidden from the model.
 *
 * "Show to Mind again" on any cells takes them out of the places the file points
 * at; when none is left, the places are known. It is a step of the undo history,
 * in plain data, so that it goes over a save with the other steps.
 */
import { CommandType, ICommandService, IUndoRedoService, type IDisposable } from '@univerjs/core'

import type { RedactionMarks } from './redaction-marks'
import type { UniverRuntime } from './univer-state'

const PLACES_MUTATION_ID = 'genoffice.sheets.mutation.redaction-places'

type Places = Parameters<RedactionMarks['setPlaces']>[0]
type Change = NonNullable<ReturnType<RedactionMarks['showPlaces']>>

let open: { readonly marks: RedactionMarks; readonly changed: () => void } | null = null

export function installRedactionPlaces(
  runtime: UniverRuntime,
  marks: RedactionMarks,
  changed: () => void,
): IDisposable {
  open = { marks, changed }
  return runtime.univer
    .__getInjector()
    .get(ICommandService)
    .registerCommand({
      id: PLACES_MUTATION_ID,
      type: CommandType.MUTATION,
      handler: (_accessor, params?: { readonly places: Places }) => {
        marks.setPlaces(params?.places ?? null)
        changed()
        return true
      },
    })
}

export function pushPlacesUndo(runtime: UniverRuntime, { before, after }: Change): void {
  const unitID = runtime.univerAPI.getActiveWorkbook()?.getId()
  if (!unitID) return
  const step = (places: Places) => [{ id: PLACES_MUTATION_ID, params: { places } }]
  runtime.univer
    .__getInjector()
    .get(IUndoRedoService)
    .pushUndoRedo({ unitID, undoMutations: step(before), redoMutations: step(after) })
}

/**
 * Before the sheets of another file come into the open workbook. Its marks do not
 * come with them: when they cannot be told, this workbook is not sure either.
 */
export async function takeOverPlaces(sessionId: string): Promise<void> {
  const { status } = await window.desktopApi.readWorkbookRedactions({ sessionId })
  if (!open || (status !== 'places-unknown' && status !== 'unreadable')) return
  if (open.marks.placesUnknown === null) open.marks.setPlaces([])
  open.changed()
}
