/**
 * While Mind works on the deck the person's edits wait, so that one Undo takes back Mind's work
 * and nothing of theirs. Keys, clicks, drags and pastes outside the panel stop here; what only
 * looks at the deck goes on: scrolling, picking a slide, saving, copying, a slide show.
 *
 * It listens from the moment it is imported, which is before any listener of the editor's own,
 * so that it hears every event first.
 */
import type { CommandId } from '../../shared/commands'

/** told of each attempt to edit; null while nothing is held */
let held: (() => void) | null = null
/** a pointer button is down: a drag may be under way, whose end has still to write */
let pressed = false

/** returns the release */
export function holdDeckEdits(onAttempt: () => void): () => void {
  held = onAttempt
  return () => {
    if (held === onAttempt) held = null
  }
}

/** an edit that arrives by no event of the page (a picker's answer, a picture the host hands over) */
export function refusedEdit(): boolean {
  held?.()
  return held !== null
}

const TEXT_FIELD = 'textarea, input, [contenteditable]:not([contenteditable="false"])'
const typingInPanel = (target: Element | null): boolean =>
  !!target?.closest('.ai-dock') && !!target.closest(TEXT_FIELD)

/** a menu command that may not run now; the person is told why */
export function refusedWhileHeld(command: CommandId): boolean {
  // no show is started during a turn: ink kept at its end would be an edit of the deck
  if (!held || /^(save|export-|print$|copy$|view-|zoom-|open)/.test(command)) return false
  // the panel's own fields take the clipboard from the menu too
  if (/^(cut|paste)/.test(command) && typingInPanel(document.activeElement)) return false
  held()
  return true
}

/**
 * Resolves once nothing the person began has still to be written: a drag let go, a modal dialog
 * closed, a show left and its ink kept or not. What that writes is then in the history before
 * Mind's step.
 */
export async function whenPersonDone(): Promise<void> {
  while (pressed || document.querySelector(`.modal-backdrop, ${SHOW}`))
    await new Promise((resolve) => setTimeout(resolve, 50))
}

const EVENTS = [
  'keydown',
  'beforeinput',
  'paste',
  'cut',
  'drop',
  'dragstart',
  'dragover',
  'pointerdown',
  'mousedown',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
] as const

/** one attempt is a run of events; these are the ones it is told by */
const TOLD = /^(keydown|paste|cut|drop|pointerdown|contextmenu)$/
const MODIFIERS = /^(Shift|Control|Alt|AltGraph|Meta|CapsLock)$/
/** the chords a text field has of its own */
const FIELD_CHORD = /^([acxvzy]|Arrow\w+|Backspace|Delete|Home|End|Enter)$/i
/** a slide show, which is only looked at, and a dialog: each covers the panel and must be left */
const SHOW = '.slideshow, .presenter'

/** `quiet`: the browser does what it does with it, and no shortcut of the deck's hears it */
type Verdict = 'pass' | 'quiet' | 'refuse'

function judgeKey(event: KeyboardEvent, target: Element | null): Verdict {
  const { key } = event
  if (MODIFIERS.test(key) || key === 'Escape') return 'pass'
  // Ctrl with Alt is how some layouts type a letter
  const chord = (event.ctrlKey || event.metaKey) && !event.altKey
  if (chord && /^[cs]$/i.test(key)) return 'pass'
  if (target?.closest('.modal-backdrop') || document.querySelector(SHOW)) return 'pass'
  if (typingInPanel(target))
    return /^F\d+$/.test(key) || (chord && !FIELD_CHORD.test(key)) ? 'refuse' : 'pass'
  // focus moves on, and the panel's buttons are pressed, by the browser itself
  if (key === 'Tab') return 'quiet'
  if (chord || !target?.closest('.ai-dock')) return 'refuse'
  if (key === 'Enter' || key === ' ') return 'quiet'
  return target.closest('[role="menu"], [role="listbox"]') ? 'pass' : 'refuse'
}

function judge(event: Event): Verdict {
  const target = event.target instanceof Element ? event.target : null
  if (event instanceof KeyboardEvent) return judgeKey(event, target)
  if (target?.closest(`.ai-dock, .modal-backdrop, ${SHOW}`)) return 'pass'
  if (target?.closest('.status-bar') && !target.closest('.status-play-btn')) return 'pass'
  // picking a slide to look at: nothing of the thumbnail's own buttons
  const picking =
    /^(pointerdown|mousedown|click)$/.test(event.type) &&
    !!target?.closest('.thumb') &&
    !target.closest('button')
  return picking ? 'pass' : 'refuse'
}

/**
 * A field of the deck's that is given the focus (Tab reaches the notes) is left again: what an
 * input method composes there is not stopped by refusing its events.
 */
function leaveDeckField(event: Event): void {
  const target = event.target instanceof HTMLElement ? event.target : null
  if (!held || !target?.matches(TEXT_FIELD)) return
  if (!target.closest(`.ai-dock, .modal-backdrop, ${SHOW}`)) target.blur()
}

function hear(event: Event): void {
  if (!held) return
  const verdict = judge(event)
  if (verdict === 'pass') return
  event.stopImmediatePropagation()
  if (verdict === 'quiet') return
  event.preventDefault()
  if (TOLD.test(event.type)) held()
}

if (typeof window !== 'undefined') {
  // before the listeners that may stop an event: a press is known also where it is refused
  const release = (): void => void (pressed = false)
  window.addEventListener('pointerdown', () => void (pressed = true), true)
  window.addEventListener('pointerup', release, true)
  window.addEventListener('pointercancel', release, true)
  window.addEventListener('blur', release)
  window.addEventListener('pointermove', (e) => void (pressed &&= e.buttons !== 0), true)
  window.addEventListener('focusin', leaveDeckField, true)
  for (const type of EVENTS) window.addEventListener(type, hear, { capture: true, passive: false })
}
