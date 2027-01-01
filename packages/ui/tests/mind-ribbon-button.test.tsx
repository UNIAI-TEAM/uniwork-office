/** @vitest-environment jsdom */
// The Mind group of every editor's Home ribbon draws icons only: the button's name is its accessible
// name and its screen tip. A button that cannot run stays focusable, so the tip still shows on it.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MindRibbonButton } from '../src'
import { installScreenTips } from '../src/screentip'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(here, '../src/mind-ribbon/mind-ribbon.css'), 'utf8')

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const icon = h('svg', { 'aria-hidden': true })
function draw(props: Record<string, unknown>): HTMLButtonElement {
  act(() =>
    root.render(
      h(MindRibbonButton, {
        name: 'Polish with Mind',
        className: 'rb-big ai-entry',
        onPress: () => {},
        children: icon,
        ...props,
      } as Parameters<typeof MindRibbonButton>[0]),
    ),
  )
  return host.querySelector('button')!
}

describe('MindRibbonButton', () => {
  it('draws the icon alone and carries its name as accessible name and screen tip', () => {
    const button = draw({})
    expect(button.textContent).toBe('')
    expect(button.getAttribute('aria-label')).toBe('Polish with Mind')
    expect(button.getAttribute('data-tip')).toBe('Polish with Mind')
    expect(button.hasAttribute('data-tip-detail')).toBe(false)
    expect(button.getAttribute('type')).toBe('button')
    expect(button.className).toBe('rb-big ai-entry mind-ribbon-button')
  })

  it('says more in the tip than its name where the app has more to say', () => {
    const button = draw({ name: 'Mind', tip: 'Open Mind' })
    expect(button.getAttribute('aria-label')).toBe('Mind')
    expect(button.getAttribute('data-tip')).toBe('Open Mind')
  })

  it('keeps the name in the tip and puts why it cannot run under it', () => {
    const button = draw({ disabled: true, notice: 'View only' })
    expect(button.getAttribute('data-tip')).toBe('Polish with Mind')
    expect(button.getAttribute('data-tip-detail')).toBe('View only')
    expect(button.getAttribute('aria-label')).toBe('Polish with Mind')
  })

  it('blocks the press while it cannot run, and stays reachable by the keyboard', () => {
    const onPress = vi.fn()
    const button = draw({ disabled: true, onPress })
    expect(button.disabled).toBe(false)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    button.focus()
    expect(document.activeElement).toBe(button)
    act(() => button.click())
    expect(onPress).not.toHaveBeenCalled()
  })

  it('runs on a press otherwise', () => {
    const onPress = vi.fn()
    const button = draw({ onPress })
    expect(button.hasAttribute('aria-disabled')).toBe(false)
    act(() => button.click())
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('shows name and notice in the screen tip when a blocked button takes the focus', () => {
    vi.useFakeTimers()
    const uninstall = installScreenTips()
    const button = draw({ disabled: true, notice: 'View only' })
    act(() => button.focus())
    act(() => {
      vi.advanceTimersByTime(600)
    })
    const tip = document.querySelector<HTMLElement>('.ui-screentip')!
    expect(tip.style.visibility).toBe('visible')
    expect(tip.textContent).toContain('Polish with Mind')
    expect(tip.textContent).toContain('View only')
    uninstall()
  })

  it('passes the rest of a button through', () => {
    const button = draw({ 'aria-haspopup': 'menu', 'aria-expanded': false })
    expect(button.getAttribute('aria-haspopup')).toBe('menu')
    expect(button.getAttribute('aria-expanded')).toBe('false')
  })

  it('renders words only for an app whose menu lists the command, hidden in the ribbon', () => {
    const button = draw({ word: 'Polish with Mind' })
    expect(button.querySelector('.mind-ribbon-word')?.textContent).toBe('Polish with Mind')
    expect(css).toMatch(/\.mind-ribbon-word\s*\{[^}]*display:\s*none/)
  })

  it('draws a blocked button faded without the hover plate', () => {
    expect(css).toMatch(/\[aria-disabled='true'\][^{]*\{[^}]*opacity:\s*0\.4/)
    expect(css).toMatch(/\[aria-disabled='true'\]:hover[^{]*\{[^}]*background:\s*none/)
  })
})
