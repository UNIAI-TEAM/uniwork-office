/**
 * While Mind works on the deck the person's edits wait, so that one Undo takes back Mind's work
 * and nothing of theirs. Keys, clicks, drags and pastes outside the panel stop here; what only
 * looks at the deck goes on: scrolling, picking a slide, saving, copying.
 *
 * It listens from the moment it is imported, which is before any listener of the editor's own,
 * so that it hears every event first.
 */
import type { CommandId } from '../../shared/commands'

/** told of each attempt to edit; null while nothing is held */
let held: (() => void) | null = null

/** returns the release */
export function holdDeckEdits(onAttempt: () => void): () => void {
  held = onAttempt
  return () => {
    if (held === onAttempt) held = null
  }
}

/** a menu command that may not run now; the person is told why */
export function refusedWhileHeld(command: CommandId): boolean {
  if (!held || /^(save|export-|print$|copy$|view-|zoom-|open|presenter-view$)/.test(command))
    return false
  held()
  return true
}

/** an edit that arrives by no event of the page (a picture the host hands over) */
export function refusedEdit(): boolean {
  held?.()
  return held !== null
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
const TEXT_FIELD = 'textarea, input, [contenteditable]:not([contenteditable="false"])'
const MODIFIERS = /^(Shift|Control|Alt|Meta|CapsLock)$/

function passes(event: Event): boolean {
  const target = event.target instanceof Element ? event.target : null
  const inPanel = !!target?.closest('.ai-dock')
  if (event instanceof KeyboardEvent) {
    if (MODIFIERS.test(event.key) || event.key === 'Tab') return true
    if ((event.ctrlKey || event.metaKey) && /^[cs]$/i.test(event.key)) return true
    if (!inPanel) return false
    // a key on a button of the panel reaches the deck's own shortcuts too
    return !!target?.closest(TEXT_FIELD) || /^(Enter| |Escape)$/.test(event.key)
  }
  if (inPanel || target?.closest('.status-bar')) return true
  // picking a slide to look at: nothing of the thumbnail's own buttons
  if (/^(pointerdown|mousedown|click)$/.test(event.type))
    return !!target?.closest('.thumb') && !target.closest('button')
  return false
}

function hear(event: Event): void {
  if (!held || passes(event)) return
  event.preventDefault()
  event.stopImmediatePropagation()
  if (TOLD.test(event.type)) held()
}

if (typeof window !== 'undefined')
  for (const type of EVENTS) window.addEventListener(type, hear, { capture: true, passive: false })
