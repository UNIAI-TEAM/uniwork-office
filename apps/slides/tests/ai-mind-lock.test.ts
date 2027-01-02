// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { holdDeckEdits, refusedWhileHeld, whenPersonDone } from '../src/renderer/ai/mind-lock'

const types = ['keydown', 'pointerdown', 'click', 'beforeinput', 'paste']
const heard: string[] = []
const hear = (e: Event): void =>
  void heard.push(e instanceof KeyboardEvent ? `${e.type}:${e.key}` : e.type)

beforeAll(() => {
  for (const type of types) window.addEventListener(type, hear)
})

let release = (): void => {}
const told = vi.fn()
const hold = (): void => void (release = holdDeckEdits(told))
afterEach(() => {
  release()
  told.mockClear()
  document.body.innerHTML = ''
})

const element = (html: string, selector: string): Element => {
  document.body.insertAdjacentHTML('beforeend', html)
  return document.querySelector(selector)!
}
const press = (target: Element, key: string, more: KeyboardEventInit = {}) => {
  heard.length = 0
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })
  target.dispatchEvent(event)
  return { heard: heard.length > 0, prevented: event.defaultPrevented }
}
const click = (target: Element): boolean => {
  heard.length = 0
  target.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }))
  return heard.length > 0
}

describe('the deck while a turn of Mind works', () => {
  it('hears no shortcut of its own from the panel, whose fields go on taking keys', () => {
    const box = element('<div class="ai-dock"><textarea></textarea></div>', 'textarea')
    hold()

    expect(press(box, 'a').heard).toBe(true)
    expect(press(box, 'v', { ctrlKey: true }).heard).toBe(true)
    // Ctrl with Alt types a letter on some layouts
    expect(press(box, '@', { ctrlKey: true, altKey: true }).heard).toBe(true)
    // new slide, and the slide show
    expect(press(box, 'm', { ctrlKey: true })).toEqual({ heard: false, prevented: true })
    expect(press(box, 'F5')).toEqual({ heard: false, prevented: true })
    // focus moves on, and no table grows a row of it
    expect(press(document.body, 'Tab')).toEqual({ heard: false, prevented: false })
    expect(press(document.body, 'Delete')).toEqual({ heard: false, prevented: true })
  })

  it('lets a show and a dialog that cover the panel be left', () => {
    const inShow = element('<div class="slideshow"><div id="s"></div></div>', '#s')
    const cancel = element('<div class="modal-backdrop"><button></button></div>', 'button')
    hold()

    expect(click(inShow)).toBe(true)
    expect(click(cancel)).toBe(true)
    // a show hears keys from the page itself
    expect(press(document.body, 'ArrowRight').heard).toBe(true)
    expect(press(document.body, 'Escape').heard).toBe(true)
    expect(told).not.toHaveBeenCalled()
  })

  it('leaves a field of the deck again as soon as it is given the focus', () => {
    const notes = element('<textarea class="notes"></textarea>', '.notes') as HTMLTextAreaElement
    const box = element('<div class="ai-dock"><textarea class="own"></textarea></div>', '.own')
    hold()

    notes.focus()
    expect(document.activeElement).not.toBe(notes)
    ;(box as HTMLTextAreaElement).focus()
    expect(document.activeElement).toBe(box)
  })

  it('starts no show during a turn, and lets one already on be used and left', () => {
    const play = element(
      '<footer class="status-bar"><button class="status-play-btn"></button></footer>',
      '.status-play-btn',
    )
    hold()

    expect(click(play)).toBe(false)
    expect(refusedWhileHeld('presenter-view')).toBe(true)
  })

  it('waits for a show to be left before its turn begins', async () => {
    const done = vi.fn()
    const show = element('<div class="slideshow"></div>', '.slideshow')
    const waiting = whenPersonDone().then(done)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(done).not.toHaveBeenCalled()

    show.remove()
    await waiting
    expect(done).toHaveBeenCalled()
  })

  it('takes the menu’s clipboard into a field of the panel, and nowhere else', () => {
    const box = element('<div class="ai-dock"><textarea></textarea></div>', 'textarea')
    hold()
    ;(box as HTMLTextAreaElement).focus()
    expect(refusedWhileHeld('paste')).toBe(false)
    expect(refusedWhileHeld('undo')).toBe(true)
    ;(box as HTMLTextAreaElement).blur()
    expect(refusedWhileHeld('paste')).toBe(true)
  })

  it('waits for a drag to be let go and a dialog to close before its turn begins', async () => {
    const done = vi.fn()
    window.dispatchEvent(new Event('pointerdown'))
    const dialog = element('<div class="modal-backdrop"></div>', '.modal-backdrop')
    const waiting = whenPersonDone().then(done)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(done).not.toHaveBeenCalled()

    window.dispatchEvent(new Event('pointerup'))
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(done).not.toHaveBeenCalled()

    dialog.remove()
    await waiting
    expect(done).toHaveBeenCalled()
  })
})
