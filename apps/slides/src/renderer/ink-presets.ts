import { defaultInkPresets, type InkPreset } from '@genoffice/ui/ink-presets'
import { MAX_INK_WIDTH, type InkPenKind } from './ink'

export const DEFAULT_INK_PRESETS = defaultInkPresets()

const STORAGE_KEY = 'aislides.inkPresets'

export function loadInkPresets(): InkPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_INK_PRESETS
    const list = JSON.parse(raw) as unknown
    if (!Array.isArray(list) || list.length === 0) return DEFAULT_INK_PRESETS
    const ids = new Set<string>()
    const ok = list
      .filter(
        (p): p is InkPreset =>
          !!p &&
          typeof p === 'object' &&
          typeof (p as InkPreset).id === 'string' &&
          (p as InkPreset).id.length > 0 &&
          ['pen', 'highlighter', 'pencil'].includes((p as InkPreset).kind) &&
          /^[0-9A-Fa-f]{6}$/.test((p as InkPreset).color) &&
          typeof (p as InkPreset).width === 'number' &&
          Number.isFinite((p as InkPreset).width) &&
          (p as InkPreset).width > 0 &&
          (p as InkPreset).width <= MAX_INK_WIDTH,
      )
      .filter((p) => {
        if (ids.has(p.id)) return false
        ids.add(p.id)
        return true
      })
    return ok.length > 0 ? ok : DEFAULT_INK_PRESETS
  } catch {
    return DEFAULT_INK_PRESETS
  }
}

export function saveInkPresets(presets: InkPreset[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(presets))
  } catch {
    // quota / private mode: the gallery simply resets next launch
  }
}

/** the ink a pen added from the gallery starts with */
export const defaultInkColor = (kind: InkPenKind) => (kind === 'highlighter' ? 'FFFF00' : '000000')

let presetSeq = 0
export const newInkPreset = (kind: InkPenKind): InkPreset => ({
  id: `p${Date.now()}-${presetSeq++}`,
  kind,
  color: defaultInkColor(kind),
  width: kind === 'highlighter' ? 10 : 2,
})
