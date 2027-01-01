import {
  SHORTCUT_TABLES,
  findShortcut,
  fromElectronInput,
  matchChord,
  matchShortcut,
  toElectronAccelerator,
  type ElectronInputLike,
  type ShortcutAction,
  type ShortcutPlatform,
  type ShortcutScope,
} from '@genoffice/shortcuts'

import type { TabKind } from '../shared/tabs-api'

/**
 * The shell's keyboard bindings, read from `@genoffice/shortcuts`: the
 * accelerators of the menus the shell builds itself (Home, PDF, Markdown, HTML)
 * and the keys it takes straight from the key event (close tab, region
 * cycling, DevTools). No chord is written down here, so a change to a table
 * row changes the menu and the key handler together.
 */

/** `win` for Windows and Linux, `mac` for macOS */
export function shortcutPlatform(platform: NodeJS.Platform = process.platform): ShortcutPlatform {
  return platform === 'darwin' ? 'mac' : 'win'
}

/** The menu accelerator of a table row on a platform; undefined when the row
 * has no chord there or its chord cannot be a menu accelerator. */
export function menuAccelerator(
  scope: ShortcutScope,
  id: string,
  platform: ShortcutPlatform = shortcutPlatform(),
): string | undefined {
  const action = findShortcut(scope, id)
  return (action && toElectronAccelerator(action, platform)) ?? undefined
}

export type FileMenuKind = 'home' | 'pdf' | 'markdown' | 'html'
export type FileMenuItem = 'new' | 'open' | 'save' | 'saveAs' | 'print' | 'close'
export type FileMenuAccelerators = Partial<Record<FileMenuItem, string>>

type RowRef = readonly [ShortcutScope, string]

const NEW_ROW: RowRef = ['common', 'common-01']
const OPEN_ROW: RowRef = ['common', 'common-03']
const CLOSE_ROW: RowRef = ['common', 'common-07']

/** The table row behind each File menu item of a shell-built menu. Back to Home
 * has no row: Ctrl+Shift+H collides with Word and Excel Mac, so it is menu-only. */
const FILE_MENU_ROWS: Readonly<Record<FileMenuKind, Partial<Record<FileMenuItem, RowRef>>>> = {
  home: { new: NEW_ROW, open: OPEN_ROW, close: CLOSE_ROW },
  pdf: {
    new: NEW_ROW,
    open: OPEN_ROW,
    save: ['pdf', 'pdf-01'],
    saveAs: ['pdf', 'pdf-02'],
    print: ['pdf', 'pdf-07'],
    close: CLOSE_ROW,
  },
  markdown: {
    new: NEW_ROW,
    open: ['markdown', 'markdown-001'],
    save: ['markdown', 'markdown-002'],
    saveAs: ['markdown', 'markdown-003'],
    print: ['markdown', 'markdown-004'],
    close: CLOSE_ROW,
  },
  html: {
    new: NEW_ROW,
    open: ['html', 'html-001'],
    save: ['html', 'html-002'],
    saveAs: ['html', 'html-003'],
    print: ['html', 'html-004'],
    close: CLOSE_ROW,
  },
}

/** The File menu accelerators of a shell-built menu, from the tables. */
export function fileMenuAccelerators(
  kind: FileMenuKind,
  platform: ShortcutPlatform = shortcutPlatform(),
): FileMenuAccelerators {
  const result: FileMenuAccelerators = {}
  for (const [item, ref] of Object.entries(FILE_MENU_ROWS[kind]) as [FileMenuItem, RowRef][]) {
    const accelerator = menuAccelerator(ref[0], ref[1], platform)
    if (accelerator) result[item] = accelerator
  }
  return result
}

/** Undo / Redo accelerators of the Edit menu (Redo is Ctrl+Y on Windows). */
export function editMenuAccelerators(platform: ShortcutPlatform = shortcutPlatform()): {
  undo?: string
  redo?: string
} {
  const undo = menuAccelerator('shell', 'shell-04', platform)
  const redo = menuAccelerator('shell', 'shell-05', platform)
  return { ...(undo ? { undo } : {}), ...(redo ? { redo } : {}) }
}

export type InterfaceScaleItem = 'zoomIn' | 'zoomOut' | 'zoomReset'

const SCALE_ROWS: Readonly<Record<InterfaceScaleItem, string>> = {
  zoomIn: 'common-16',
  zoomOut: 'common-17',
  zoomReset: 'common-18',
}

const SHEET_SCALE_ROWS: Readonly<Record<InterfaceScaleItem, string>> = {
  zoomIn: 'shell-03-in',
  zoomOut: 'shell-03-out',
  zoomReset: 'shell-03-reset',
}

/** Home uses its page zoom keys; Sheets only takes the dedicated macOS menu chords. */
export function interfaceScaleAccelerators(
  platform: ShortcutPlatform = shortcutPlatform(),
  kind: TabKind = 'home',
): Partial<Record<InterfaceScaleItem, string>> {
  const result: Partial<Record<InterfaceScaleItem, string>> = {}
  if (kind !== 'home' && kind !== 'sheets') return result
  const rows = kind === 'home' ? SCALE_ROWS : SHEET_SCALE_ROWS
  for (const [item, id] of Object.entries(rows) as [InterfaceScaleItem, string][]) {
    const accelerator = menuAccelerator(kind === 'home' ? 'common' : 'shell', id, platform)
    if (accelerator) result[item] = accelerator
  }
  return result
}

/**
 * The alias chords of the interface-scale rows (Ctrl+Shift+=, the keypad keys and their Cmd twins)
 * as menu accelerators. A menu item has one accelerator, so the aliases ride on hidden items. A
 * chord the accelerator helper rejects (see `acceleratorSkipReason`) is left out.
 */
export function interfaceScaleAliasAccelerators(
  platform: ShortcutPlatform = shortcutPlatform(),
): Partial<Record<InterfaceScaleItem, readonly string[]>> {
  const result: Partial<Record<InterfaceScaleItem, readonly string[]>> = {}
  for (const [item, id] of Object.entries(SCALE_ROWS) as [InterfaceScaleItem, string][]) {
    const action = findShortcut('common', id)
    if (!action) continue
    const primary = toElectronAccelerator(action, platform)
    const aliases = action[platform]
      .slice(1)
      .map((chord) => toElectronAccelerator({ ...action, [platform]: [chord] }, platform))
      .filter((accelerator): accelerator is string => !!accelerator && accelerator !== primary)
    if (aliases.length > 0) result[item] = aliases
  }
  return result
}

/** The View menu items the shell adds to the menus it builds itself: Full screen
 * (F11 / Ctrl+Cmd+F) and, in a development build, Developer tools. */
export function fullScreenAccelerator(
  platform: ShortcutPlatform = shortcutPlatform(),
): string | undefined {
  return menuAccelerator('common', 'common-20', platform)
}

export function devToolsAccelerator(
  platform: ShortcutPlatform = shortcutPlatform(),
): string | undefined {
  return menuAccelerator('common', 'common-21', platform)
}

/** A key the shell acts on before any page sees it. */
export type ShellKeyCommand =
  | { readonly command: 'close-tab' }
  | { readonly command: 'cycle-region'; readonly backwards: boolean }
  | { readonly command: 'adjacent-tab'; readonly step: 1 | -1 }
  | { readonly command: 'toggle-devtools' }

/** The `before-input-event` input plus its type. */
export interface ShellKeyInput extends ElectronInputLike {
  readonly type: string
}

export interface ShellKeyContext {
  readonly platform: ShortcutPlatform
  /** developer tools are offered in this build (never in a packaged one) */
  readonly devTools: boolean
  readonly activeKind: TabKind
}

function row(scope: ShortcutScope, id: string): ShortcutAction {
  const action = findShortcut(scope, id)
  if (!action) throw new Error(`shortcut row ${scope}/${id} is missing`)
  return action
}

/** True when the active module's own table binds the chord (F12 is Save As in
 * Docs, Sheets, HTML and Markdown), so the shell must leave it to the module. */
function moduleOwnsChord(kind: TabKind, chord: string, platform: ShortcutPlatform): boolean {
  // Home and a UniWork page have no module table of their own
  if (kind === 'home' || kind === 'note') return false
  return SHORTCUT_TABLES[kind].some(
    (action) => action.context === undefined && action[platform].includes(chord),
  )
}

const MODIFIER_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'AltGraph',
  'CapsLock',
  'NumLock',
])

/**
 * UNI-3062: a key down that may put something into a document. Not a lone modifier and not the
 * chords that close a tab or the app; any other key counts, one of a composition too.
 */
export function isWorkKey(input: ShellKeyInput, platform: ShortcutPlatform): boolean {
  if (input.type !== 'keyDown' || MODIFIER_KEYS.has(input.key)) return false
  const key = input.key.toLowerCase()
  if (input.alt && key === 'f4') return false
  const primary = platform === 'mac' ? input.meta : input.control
  // AltGr arrives as Ctrl+Alt and types a letter: it counts
  return !(primary && !input.alt && !input.shift && ['w', 'q', 'f4'].includes(key))
}

/**
 * Which shell command, if any, a key event is. Composition (Telex, VNI, IME),
 * auto-repeat of a no-repeat row and an AltGr-style Ctrl+Alt never match.
 * Developer tools only answer the chords beyond the menu's own accelerator
 * (F12): the menu item handles Ctrl+Shift+I, so the key is not taken twice.
 */
export function matchShellKey(input: ShellKeyInput, ctx: ShellKeyContext): ShellKeyCommand | null {
  if (input.type !== 'keyDown') return null
  const event = fromElectronInput(input)
  const { platform } = ctx

  if (matchShortcut(event, [row('common', 'common-07')], platform, 'desktop')) {
    return { command: 'close-tab' }
  }
  if (matchShortcut(event, [row('common', 'common-09')], platform, 'desktop')) {
    return { command: 'cycle-region', backwards: event.shiftKey }
  }
  for (const [id, step] of [
    ['shell-22', 1],
    ['shell-23', -1],
  ] as const) {
    const tab = row('shell', id)
    // Ctrl+Shift+Tab is PowerPoint's pane switch, so Slides keeps it
    if (matchShortcut(event, [tab], platform, 'desktop')) {
      return tab[platform].some((chord) => moduleOwnsChord(ctx.activeKind, chord, platform))
        ? null
        : { command: 'adjacent-tab', step }
    }
  }
  if (ctx.devTools) {
    const devTools = row('common', 'common-21')
    if (devTools.guard.noRepeat && event.repeat) return null
    for (const chord of devTools[platform].slice(1)) {
      if (matchChord(chord, event, platform, devTools.match)) {
        return moduleOwnsChord(ctx.activeKind, chord, platform)
          ? null
          : { command: 'toggle-devtools' }
      }
    }
  }
  return null
}
