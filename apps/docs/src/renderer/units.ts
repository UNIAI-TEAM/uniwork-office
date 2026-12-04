/** Word's Preferences ▸ General ▸ "Show measurements in units of": one
 * preference every length field (ruler, margins, indents, sizes) follows.
 * Storage stays in twips; only presentation changes. Font size, line and
 * paragraph spacing stay in points, as in Word.
 *
 * The preference is app-wide (Settings ▸ General, held by the shell, see
 * @genoffice/ui/measurement); this module keeps the editor's copy of it and
 * re-exports the shared conversions. */
import {
  defaultMeasurementUnit,
  isMeasurementUnit,
  isMeasurementUnitState,
  type MeasurementUnit,
  type MeasurementUnitState,
  type MeasurementUnitSource,
  observeMeasurementUnit,
} from '@genoffice/ui/measurement'

export {
  MEASUREMENT_UNITS,
  UNIT_STEP,
  UNIT_SUFFIX,
  defaultMeasurementUnit,
  formatLength,
  fromUnit,
  isMeasurementUnit,
  parseLength,
  pxToTwips,
  toUnit,
  twipsPerUnit,
  twipsToPx,
} from '@genoffice/ui/measurement'
export type { MeasurementUnit } from '@genoffice/ui/measurement'

/** where Docs kept its own unit before the setting became app-wide (migrated once) */
export const MEASUREMENT_UNIT_KEY = 'aidocs.measurementUnit'
const CHANGE_EVENT = 'aidocs:measurement-unit'

/** the shell's answer once it arrives; null standalone or before it answers */
let appWide: MeasurementUnitState | null = null
let appWideSetter: ((unit: MeasurementUnit | null) => void) | null = null

export function storedMeasurementUnit(): MeasurementUnit | null {
  try {
    const raw = globalThis.localStorage?.getItem(MEASUREMENT_UNIT_KEY)
    return isMeasurementUnit(raw) ? raw : null
  } catch {
    return null
  }
}

export function measurementUnit(): MeasurementUnit {
  return (
    appWide?.unit ??
    storedMeasurementUnit() ??
    defaultMeasurementUnit(globalThis.navigator?.language ?? 'en-US')
  )
}

const notify = (): void => {
  globalThis.dispatchEvent?.(new Event(CHANGE_EVENT))
}

/** pick the unit (null = follow the system region); app-wide when the shell is there */
export function setMeasurementUnit(unit: MeasurementUnit | null): void {
  if (appWideSetter) {
    // the shell writes it and broadcasts the result back to every editor
    appWideSetter(unit)
    return
  }
  try {
    if (unit) globalThis.localStorage?.setItem(MEASUREMENT_UNIT_KEY, unit)
    else globalThis.localStorage?.removeItem(MEASUREMENT_UNIT_KEY)
  } catch {
    /* storage unavailable: the choice just doesn't persist */
  }
  notify()
}

export function subscribeMeasurementUnit(listener: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, listener)
  window.addEventListener('storage', listener)
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener)
    window.removeEventListener('storage', listener)
  }
}

interface AppWideMeasurementSource extends MeasurementUnitSource {
  set(unit: MeasurementUnit | null, onlyIfUnset?: boolean): Promise<unknown>
}

function forgetLegacyUnit(): void {
  try {
    globalThis.localStorage?.removeItem(MEASUREMENT_UNIT_KEY)
  } catch {
    /* storage unavailable */
  }
}

export function connectAppWideMeasurementUnit(source: AppWideMeasurementSource): () => void {
  let revision = 0
  const apply = (state: MeasurementUnitState) => {
    appWide = state
    forgetLegacyUnit()
    notify()
  }
  const off = observeMeasurementUnit(source, (state, initial) => {
    const seen = ++revision
    appWideSetter = (unit) => {
      void source.set(unit).catch(() => undefined)
    }
    const legacy = initial && !state.explicit && storedMeasurementUnit()
    if (!legacy) return apply(state)
    // Main checks the persisted key atomically, including an explicit Automatic choice.
    void source
      .set(legacy, true)
      .then((result) => {
        if (seen === revision && isMeasurementUnitState(result)) apply(result)
      })
      .catch(() => undefined)
  })
  return () => {
    ++revision
    off()
    appWideSetter = null
    appWide = null
  }
}
