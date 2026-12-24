/** Platform and surface for labels. Reading a shortcut hint does not need a grid instance. */
import {
  currentShortcutPlatform,
  formatHint,
  type ShortcutPlatform,
  type ShortcutSurface,
} from '@genoffice/shortcuts'
import { sheetsShortcut } from '../shared/sheets-shortcuts'
import { platform as capabilityPlatform } from './capabilities'

export interface SheetsKeyTarget {
  readonly platform: ShortcutPlatform
  readonly surface: ShortcutSurface
}

export function shortcutSurface(): ShortcutSurface {
  return capabilityPlatform() === 'web' ? 'web' : 'desktop'
}

export function sheetsKeyTarget(): SheetsKeyTarget {
  return { platform: currentShortcutPlatform(), surface: shortcutSurface() }
}

/** Tooltip / menu text for a row on this platform and surface (`Ctrl+1`, `⌘1`). */
export function sheetsHint(id: string, target: SheetsKeyTarget = sheetsKeyTarget()): string {
  return formatHint(sheetsShortcut(id), target.platform, target.surface)
}
