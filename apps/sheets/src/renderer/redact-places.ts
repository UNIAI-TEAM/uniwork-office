/**
 * The way out of a file that is not sure which cells are hidden from the model.
 *
 * "Show to Mind again" on any cells takes them out of the places the file points
 * at; when none is left, the places are known. It is a step of the undo history,
 * in plain data, so that it goes over a save with the other steps.
 */
import { CommandType, ICommandService, IUndoRedoService, type IDisposable } from '@univerjs/core'

import type { WorkbookFile } from '../shared/desktop-api'
import { t } from './i18n/locale'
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

type Source = Pick<WorkbookFile, 'sessionId' | 'name'>

/**
 * The files among `sources` whose hidden cells nobody can point at. Asked before
 * the first sheet comes in: it throws when one of them may not come.
 */
export async function unsureSources(sources: readonly Source[]): Promise<ReadonlySet<Source>> {
  const unsure = new Set<Source>()
  for (const source of sources) {
    const { sessionId } = source
    const { status } = await window.desktopApi.readWorkbookRedactions({ sessionId })
    if (status === 'places-unknown' || status === 'unreadable') unsure.add(source)
  }
  if (unsure.size > 0) await open?.marks.ready()
  for (const source of unsure) keepsLabels(source)
  return unsure
}

/**
 * Before the sheets of an unsure file come into the open workbook. Its marks do
 * not come with them, so this workbook is not sure either.
 */
export function takeOverPlaces(source: Source): void {
  if (!open) return
  keepsLabels(source)
  if (open.marks.placesUnknown === null) open.marks.setPlaces([])
  open.changed()
}

/** A workbook that is not sure saves no label: one that has some does not take the doubt in. */
function keepsLabels({ name }: Source): void {
  if (!open || open.marks.placesUnknown !== null) return
  if (!open.marks.known) throw new Error(t('redactMoveUnread'))
  if (open.marks.labels().length > 0) throw new Error(t('redactMergeLosesLabels', { file: name }))
}
