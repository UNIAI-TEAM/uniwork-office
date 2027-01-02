/**
 * Turning what the main process read out of `xl/gxRedactions.json` into the
 * index the read tools ask about a cell (see `./redact`).
 *
 * ## The one decision here
 *
 * A part that exists but cannot be read must not become an empty index. An
 * empty index answers "no cell is withheld" to every read the model makes, so a
 * damaged part read as "nothing hidden" hands over exactly the values the
 * reader chose to hide — a failure that is silent, total, and in the worst
 * direction. So:
 *
 * - `absent` (the common case) and `ok` both resolve to an index built from the
 *   part, and the renderer's message bar stays quiet.
 * - `unreadable` resolves to [`WITHHELD_UNKNOWN`], an index that withholds
 *   every cell with a neutral label, plus the reason for the user. The model
 *   then sees placeholders instead of data, which is a recoverable complaint;
 *   seeing the data would not be.
 *
 * The reason is kept out of the label on purpose: a label reaches the model, so
 * it must not report the workbook's internals back to it.
 */
import { formatAddress } from '@genoffice/xlsx-gateway/domain/cell-address'
import type { SheetRedactionState } from '@genoffice/xlsx-gateway/gateway/xlsx-redaction'

import {
  buildRedactionIndex,
  NO_REDACTIONS,
  UNKNOWN_REDACTION_LABEL,
  type RedactionIndex,
  type SheetRefLike,
  type CellMark,
} from './redact'
import type { WorkbookRedactionsResult } from '../../shared/desktop-api'
import { t, type TFunc } from '../i18n/locale'

export { UNKNOWN_REDACTION_LABEL }

/**
 * Withhold everything, because nothing is known.
 *
 * `isEmpty` is false on purpose: it is what the readers and the write guard ask
 * first, and a truthful "this workbook withholds something" is what keeps them
 * from treating the session as unprotected.
 */
/** one mark over the whole grid: the callers that count or intersect marks withhold everything too */
const WHOLE_SHEET_MARK: CellMark = {
  startRow: 0,
  endRow: Number.MAX_SAFE_INTEGER,
  startColumn: 0,
  endColumn: Number.MAX_SAFE_INTEGER,
  label: UNKNOWN_REDACTION_LABEL,
}

export const WITHHELD_UNKNOWN: RedactionIndex = {
  isEmpty: false,
  sheetIds: [],
  labelAt: () => UNKNOWN_REDACTION_LABEL,
  labelsFor: () => [UNKNOWN_REDACTION_LABEL],
  marksFor: () => [WHOLE_SHEET_MARK],
}

/** The same, and everything that reads or writes says why (`redactPlacesUnknownForMind`). */
export const PLACES_UNKNOWN: RedactionIndex = {
  ...WITHHELD_UNKNOWN,
  closed: true,
  whyClosed: () => t('redactPlacesUnknownForMind'),
}

/** What the open path installs for a session. */
export interface RedactionSession {
  readonly index: RedactionIndex
  /** the reason to show the user, or null when the part was read or absent */
  readonly error: string | null
  /**
   * Something the user should know, or null when nothing happened. Either the
   * marks came from the defined-name mirror because the package part is gone:
   * saving here puts the part back, so the reader is told rather than left
   * guessing why. Or the file is not sure which cells are withheld, and the
   * notice says which ones it points at.
   */
  readonly notice: string | null
}

/** More would not fit in the notice. */
const PLACES_NAMED = 2

/** What the person is told while the places are not known; `states` by sheet name. */
export function placesNotice(states: readonly SheetRedactionState[], t: TFunc): string {
  const places = states.flatMap(({ sheetName, marks }) =>
    marks.map((mark) => `${sheetName}!${markLabel(mark)}`),
  )
  if (places.length === 0) return t('redactPlacesUnknownNowhere')
  const more = places.length - PLACES_NAMED
  return t('redactPlacesUnknown', {
    cells: places.slice(0, PLACES_NAMED).join(', ') + (more > 0 ? ` (+${more})` : ''),
  })
}

function markLabel(mark: SheetRedactionState['marks'][number]): string {
  const first = formatAddress(mark.startRow, mark.startColumn)
  const last = formatAddress(mark.endRow, mark.endColumn)
  return first === last ? first : `${first}:${last}`
}

/**
 * Resolve one open's redaction state into the index the readers share.
 *
 * The whole batch is checked before it is used, so a refusal never leaves a
 * half-applied index behind: a session gets either its real marks or nothing at
 * all to reveal.
 *
 * `t` is the app's translate function: the notice is product text, so it cannot
 * be built here from an English literal.
 */
export function redactionSessionFor(
  result: WorkbookRedactionsResult,
  sheets: readonly SheetRefLike[],
  t: TFunc,
): RedactionSession {
  if (result.status === 'unreadable') {
    return { index: WITHHELD_UNKNOWN, error: result.error, notice: null }
  }
  if (result.status === 'places-unknown') {
    return { index: PLACES_UNKNOWN, error: null, notice: placesNotice(result.states, t) }
  }
  if (result.status === 'absent') return { index: NO_REDACTIONS, error: null, notice: null }
  return {
    index: buildRedactionIndex(result.states, sheets),
    error: null,
    notice: result.source === 'mirror' ? t('redactRecoveredFromNames') : null,
  }
}
