import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderSlide } from '@genoffice/pptx-render'
import { FormatBackgroundPane } from '../src/renderer/components/FormatBackgroundPane'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLDivElement
const apply = vi.fn()
const slide = { background: { kind: 'solid', color: '#FFFFFF' } } as RenderSlide
const render = (key: number) =>
  act(() =>
    root.render(
      createElement(FormatBackgroundPane, { key, slide, onApply: apply, onCollapse() {} }),
    ),
  )
const click = (selector: string) =>
  act(() => host.querySelector<HTMLButtonElement>(selector)!.click())
function color(event: 'input' | 'change', hex: string) {
  const el = host.querySelector<HTMLInputElement>('input[type=color]')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, hex)
    el.dispatchEvent(new Event(event, { bubbles: true }))
  })
}
const tick = () =>
  act(() => {
    vi.advanceTimersByTime(220)
  })
beforeEach(() => {
  vi.useFakeTimers()
  apply.mockReset()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  render(0)
  click('.fp-color-well')
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

describe('background color edit boundary', () => {
  it('dispatches a palette choice before a different slide becomes current', () => {
    click('[role=gridcell][aria-label=Red]')
    expect(apply).toHaveBeenCalledExactlyOnceWith({ kind: 'solid', color: '#FF0000' })
    render(1)
    tick()
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('coalesces native previews, dispatches a different final value immediately and never repeats it', () => {
    color('input', '#112233')
    color('input', '#445566')
    expect(apply).not.toHaveBeenCalled()
    tick()
    expect(apply).toHaveBeenCalledExactlyOnceWith({ kind: 'solid', color: '#445566' })
    color('input', '#778899')
    color('change', '#778899')
    expect(apply.mock.calls.map(([op]) => op.color)).toEqual(['#445566', '#778899'])
    render(1)
    tick()
    expect(apply).toHaveBeenCalledTimes(2)
  })

  it('retains the native selection between input and confirmation without a second value assignment', () => {
    color('input', '#778899')
    const el = host.querySelector<HTMLInputElement>('input[type=color]')!
    act(() => {
      el.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(apply).toHaveBeenCalledExactlyOnceWith({ kind: 'solid', color: '#778899' })
    tick()
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('does not duplicate a confirmed preview or retarget an abandoned preview on unmount', () => {
    color('input', '#112233')
    tick()
    color('change', '#112233')
    expect(apply).toHaveBeenCalledTimes(1)
    color('input', '#445566')
    render(1)
    tick()
    expect(apply).toHaveBeenCalledTimes(1)
  })
})
