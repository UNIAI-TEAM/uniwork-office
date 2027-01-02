/**
 * Pure key handling for slide shows (PowerPoint keyset): navigation keys, B / . and W / ,
 * blackout toggles, digits + Enter go-to. No React/DOM dependency so the mapping is unit-testable.
 *
 * Keys are matched with the @genoffice/shortcuts matcher (UNI-2011: exact modifiers, IME
 * guard, letters by the physical key on non-Latin layouts). Modifier chords come from the
 * slides table's `slideshow` rows, so they never shadow the editor's keys (Ctrl+H / Cmd+I
 * hide the pointer); the single keys PowerPoint prints without a modifier are rows too (slides-25..30).
 */
import {
  isComposingEvent,
  type ShortcutKeyEvent,
  type ShortcutPlatform,
  type ShortcutSurface,
} from '@genoffice/shortcuts'
import { isCommandKey } from '@genoffice/ui/command-key'
import { matchSlideShortcut } from '../shared/slides-shortcuts'

export type ShowScreen = 'none' | 'black' | 'white'

/** 'arrow' is PowerPoint's Automatic; 'visible' its Visible, which here shows the arrow the same way */
export type ShowPointer =
  'arrow' | 'visible' | 'hidden' | 'pen' | 'laser' | 'highlighter' | 'eraser'

/** Automatic hides the arrow once the mouse has rested this long; any move brings it back */
export const POINTER_IDLE_MS = 3000

/** the pointers that draw on or wipe the slide instead of clicking it */
export const isInkPointer = (p: ShowPointer): p is 'pen' | 'highlighter' | 'eraser' =>
  p === 'pen' || p === 'highlighter' || p === 'eraser'

export interface ShowKeyState {
  screen: ShowScreen
  /** Digits typed so far for "number + Enter" go-to */
  digits: string
}

export const INITIAL_SHOW_KEYS: ShowKeyState = { screen: 'none', digits: '' }

/** The table's context for slide-show rows: they never shadow the editor's keys. */
export const SLIDESHOW_CONTEXT = 'slideshow'

export type ShowKeyAction =
  | { type: 'exit' }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'first' }
  | { type: 'last' }
  /** 1-based slide number as printed in the deck */
  | { type: 'goto'; slideNumber: number }
  /** H: play the slide after this one when it is hidden */
  | { type: 'nextHidden' }
  | { type: 'eraseInk' }
  /** The pointer to use; 'toggle' shows or hides it (Ctrl+H / Cmd+I, =) */
  | { type: 'pointer'; mode: ShowPointer | 'toggle' }
  /** Key consumed without navigating (digit buffered, buffer cleared, screen toggled or restored) */
  | { type: 'none' }

const NONE: ShowKeyAction = { type: 'none' }

type ShowKey = 'next' | 'prev' | 'first' | 'last' | 'exit' | 'black' | 'white'

/** True when the key typed an ASCII character (a layout the matcher reads by character). */
function typesAscii(e: ShortcutKeyEvent): boolean {
  return /^[!-~]$/.test(e.key)
}

/**
 * What a matched show row does. The single-key rows are the slides table's `slideshow` rows
 * (slides-25..30); rows that hold two actions (Home / End, black / white) read it from the key:
 * by character, with the physical key for a layout that types no ASCII (Cyrillic B / W). The
 * Mac Shift+B / Shift+W are chords of slides-30, so the same character read covers them.
 */
function showOf(id: string, e: ShortcutKeyEvent): ShowKey | null {
  switch (id) {
    case 'slides-25':
      return 'next'
    case 'slides-26':
      return 'prev'
    case 'slides-27':
      return e.key === 'End' ? 'last' : 'first'
    case 'slides-29':
      return 'exit'
    case 'slides-30': {
      const k = typesAscii(e) ? e.key.toLowerCase() : e.code
      return k === 'b' || k === '.' || k === 'KeyB' || k === 'Period' ? 'black' : 'white'
    }
    default:
      return null
  }
}

/** Ctrl chords (⌘ on the Mac): P pen, L laser pointer, A arrow */
const POINTER_CHORDS: Record<string, ShowPointer> = { p: 'pen', l: 'laser', a: 'arrow' }

/** The plain keys of the show's tools, beside the table's navigation rows */
const TOOL_KEYS: Record<string, ShowKeyAction> = {
  h: { type: 'nextHidden' },
  e: { type: 'eraseInk' },
  '=': { type: 'pointer', mode: 'toggle' },
}

/** The typed character, by the physical key on a layout that types no ASCII */
function toolKey(e: ShortcutKeyEvent): string {
  return typesAscii(e) ? e.key.toLowerCase() : (e.code ?? '').replace(/^Key/, '').toLowerCase()
}

/**
 * Maps a keydown to the next state + action; null = not a show key (leave the event alone).
 * `platform` / `surface` pick the chords (PowerPoint for Mac's on macOS, the web's in the
 * web frame).
 */
export function reduceShowKey(
  state: ShowKeyState,
  e: ShortcutKeyEvent,
  platform: ShortcutPlatform = 'win',
  surface: ShortcutSurface = 'desktop',
): { state: ShowKeyState; action: ShowKeyAction } | null {
  if (isComposingEvent(e)) return null
  const matched = matchSlideShortcut(e, platform, surface, SLIDESHOW_CONTEXT)
  // Ctrl+H / Cmd+I hide the pointer; so does the Mac's one Control chord, ⌃H
  const controlH =
    platform === 'mac' && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && toolKey(e) === 'h'
  if (matched?.id === 'slides-32' || (!matched && controlH))
    return { state, action: { type: 'pointer', mode: 'hidden' } }
  if (!matched && !e.altKey && isCommandKey(e, platform === 'mac')) {
    const mode = POINTER_CHORDS[toolKey(e)]
    return mode ? { state, action: { type: 'pointer', mode } } : null
  }
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey
  // Delete steps back too; the table's row lists the Mac's key of that name (Backspace)
  const show = matched ? showOf(matched.id, e) : plain && e.key === 'Delete' ? 'prev' : null
  if (show === 'exit') {
    if (state.digits) return { state: { ...state, digits: '' }, action: NONE }
    return { state, action: { type: 'exit' } }
  }
  // Blacked out: any key restores the slide and is otherwise swallowed
  if (state.screen !== 'none') {
    return plain || show ? { state: { screen: 'none', digits: '' }, action: NONE } : null
  }
  // slides-28: the typed slide number, then Enter
  if (plain && /^[0-9]$/.test(e.key)) {
    return { state: { ...state, digits: (state.digits + e.key).slice(-4) }, action: NONE }
  }
  if (show === 'black' || show === 'white') {
    return { state: { screen: show, digits: '' }, action: NONE }
  }
  if (show === 'next' && e.key === 'Enter' && state.digits) {
    return {
      state: { ...state, digits: '' },
      action: { type: 'goto', slideNumber: parseInt(state.digits, 10) },
    }
  }
  if (!show) {
    const tool = plain && !matched ? TOOL_KEYS[toolKey(e)] : undefined
    return tool ? { state: { ...state, digits: '' }, action: tool } : null
  }
  return { state: { ...state, digits: '' }, action: { type: show } }
}

/**
 * Next / previous / end for views that only page through slides (the presenter's
 * audience window, the reading view): the show's own keys, nothing else. `platform` /
 * `surface` pick the chords like the show window does (Hyphen / Cmd+Period end it on the Mac).
 */
export function showNavKey(
  e: ShortcutKeyEvent,
  platform: ShortcutPlatform = 'win',
  surface: ShortcutSurface = 'desktop',
): 'next' | 'prev' | 'exit' | null {
  const type = reduceShowKey(INITIAL_SHOW_KEYS, e, platform, surface)?.action.type
  return type === 'next' || type === 'prev' || type === 'exit' ? type : null
}

/** An input, a textarea or a contentEditable: typed keys belong to it. */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return !!target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')
}

/**
 * The reading view's page-turn key. The comments pane and other fields stay open beside the
 * page, so a key typed into one of them (the letters N / P, Backspace, Space, arrows) is not a
 * page turn.
 */
export function readingNavKey(
  e: KeyboardEvent,
  platform: ShortcutPlatform = 'win',
  surface: ShortcutSurface = 'desktop',
): 'next' | 'prev' | 'exit' | null {
  if (isEditableTarget(e.target)) return null
  return showNavKey(e, platform, surface)
}

/**
 * The presenter console's keys: the show's, except those that hide the pointer (Ctrl+H / Cmd+I):
 * the console has no pointer to hide, and claiming the key would only swallow it.
 */
export function reducePresenterKey(
  state: ShowKeyState,
  e: ShortcutKeyEvent,
  platform: ShortcutPlatform = 'win',
  surface: ShortcutSurface = 'desktop',
): { state: ShowKeyState; action: ShowKeyAction } | null {
  const r = reduceShowKey(state, e, platform, surface)
  if (r?.action.type !== 'pointer') return r
  return r.action.mode === 'toggle' || r.action.mode === 'hidden' ? null : r
}

/**
 * Who gets a keydown in the show window: an open menu owns every key (and its Escape), the
 * slide grid closes on Escape instead of ending the show, otherwise the show reducer reads it.
 */
export function showGate(
  e: ShortcutKeyEvent,
  open: { menuOpen: boolean; gridOpen: boolean },
): 'ignore' | 'closeGrid' | 'show' {
  if (open.menuOpen) return 'ignore'
  if (open.gridOpen) return e.key === 'Escape' ? 'closeGrid' : 'ignore'
  return 'show'
}

/** Toggle a blackout screen (menu / toolbar path): same screen again restores the slide */
export function toggleScreen(
  state: ShowKeyState,
  screen: Exclude<ShowScreen, 'none'>,
): ShowKeyState {
  return { screen: state.screen === screen ? 'none' : screen, digits: '' }
}

/**
 * Play-order position for a typed slide number (1-based, numbered as in the deck). Like
 * PowerPoint, a hidden slide's number lands on the next slide the show does play, and a number
 * past the end lands on the show's last slide.
 */
export function gotoPosition(slideNumber: number, order: readonly number[]): number | null {
  if (!Number.isFinite(slideNumber) || slideNumber < 1 || order.length === 0) return null
  const target = slideNumber - 1
  let best = -1
  for (let p = 0; p < order.length; p++) {
    const idx = order[p]!
    if (idx >= target && (best < 0 || idx < order[best]!)) best = p
  }
  return best >= 0 ? best : order.length - 1
}

/** Audience-window input (click / nav key relayed to the presenter): a blackout restores first */
export function reduceAudienceNav(
  state: ShowKeyState,
  action: 'next' | 'prev' | 'exit',
): { state: ShowKeyState; action: ShowKeyAction } {
  if (action === 'exit') return { state, action: { type: 'exit' } }
  if (state.screen !== 'none') return { state: INITIAL_SHOW_KEYS, action: NONE }
  return { state: { ...state, digits: '' }, action: { type: action } }
}

/** = shows or hides the pointer; any other mode is set as asked */
export function nextPointer(current: ShowPointer, mode: ShowPointer | 'toggle'): ShowPointer {
  if (mode !== 'toggle') return mode
  return current === 'hidden' ? 'arrow' : 'hidden'
}

/** Stack of play-order positions left behind by navigation ("Last Viewed" walks it back) */
export function pushVisited(stack: readonly number[], pos: number): number[] {
  if (stack[stack.length - 1] === pos) return [...stack]
  return [...stack.slice(-99), pos]
}

/**
 * Where a click in the audience window lands on the slide, 0..1 of its box;
 * null beside the slide, where a click only moves the show on.
 */
export function slideClickPoint(
  box: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  if (box.width <= 0 || box.height <= 0) return null
  const x = (clientX - box.left) / box.width
  const y = (clientY - box.top) / box.height
  return x < 0 || y < 0 || x > 1 || y > 1 ? null : { x, y }
}

/**
 * Whether the show may move at all: advance, go back, jump, restart or end.
 * Not while the keep-ink question is up: only its answer ends the show.
 */
export const showMayMove = (asking: boolean): boolean => !asking

/**
 * What holds a show still: the keep-ink question, a presentation it linked to
 * being put up, or that presentation playing over it.
 */
export type ShowHold = 'question' | 'loading' | 'linked' | null

export const showHold = (s: { asking: boolean; loading: boolean; linked: boolean }): ShowHold =>
  s.asking ? 'question' : s.loading ? 'loading' : s.linked ? 'linked' : null

/** every way something reaches a show: all of them pass `heldInput` */
export type ShowInput = 'key' | 'click' | 'hover' | 'menu' | 'ink' | 'timer' | 'audience'

/**
 * What a held show does with an input: nothing reaches it. A key is also taken
 * (`consume`) while a linked presentation loads, when nothing else is there to
 * take it; the question and the linked show have key handling of their own.
 */
export function heldInput(hold: ShowHold, input: ShowInput): 'run' | 'drop' | 'consume' {
  if (hold == null) return 'run'
  return input === 'key' && hold === 'loading' ? 'consume' : 'drop'
}

/**
 * What a click on the slide does in Presenter View, in its own pane or sent
 * from the audience window: nothing while the show may not move or a pen tool
 * or the laser is up, lift a black or white screen, else act (an object's
 * action, a trigger, or next).
 */
export function slideClickDoes(
  toolUp: boolean,
  screen: ShowScreen,
  asking = false,
): 'nothing' | 'restore' | 'act' {
  if (toolUp || !showMayMove(asking)) return 'nothing'
  return screen === 'none' ? 'act' : 'restore'
}

/**
 * The presenter state the audience window draws: the latest one, once the deck
 * it counts in is read here; until then the one drawn last, so the slide on
 * screen stays while a linked presentation (or the deck it returns to) loads.
 */
export const audienceSync = <S extends { deck?: number }>(
  sent: S | null,
  loadedDeck: number | null,
  last: S | null,
): S | null => (sent && loadedDeck === (sent.deck ?? 0) ? sent : last)
