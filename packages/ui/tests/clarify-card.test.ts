/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ClarifyCard } from '../src/ClarifyCard'

it('cancels auto-advance while typing and submits the latest answers exactly once', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  const container = document.createElement('div')
  const root = createRoot(container)
  const onSubmit = vi.fn()
  const questions = [
    { id: 'a', label: 'Where?', options: ['Intro'] },
    { id: 'b', label: 'What?', options: ['Summary'] },
  ]
  const click = (selector: string) =>
    act(() => container.querySelector<HTMLButtonElement>(selector)!.click())
  const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms))
  try {
    act(() =>
      root.render(
        createElement(ClarifyCard, { t: (key) => key, questions, onSubmit, onSkip: vi.fn() }),
      ),
    )
    click('.ai-clarify-opt')
    act(() => {
      const input = container.querySelector('input')!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'Appendix',
      )
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    tick(250)
    expect(container.querySelector('.ai-clarify-label')?.textContent).toBe('Where?')
    // Reselect a single option to continue, then navigate back during the final timer.
    click('.ai-clarify-opt')
    tick(250)
    click('.ai-clarify-opt')
    click('[aria-label="aiClarifyPrev"]')
    tick(250)
    expect(onSubmit).not.toHaveBeenCalled()
    click('[aria-label="aiClarifyNext"]')
    click('.ai-clarify-opt')
    tick(249)
    expect(onSubmit).not.toHaveBeenCalled()
    tick(1)
    expect(onSubmit.mock.calls).toEqual([
      [
        'Where?: Intro、Appendix\nWhat?: Summary',
        [
          { q: 'Where?', a: 'Intro、Appendix' },
          { q: 'What?', a: 'Summary' },
        ],
      ],
    ])
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it('advances a single-choice question with only Other and keeps that answer on back', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  const host = document.createElement('div')
  const root = createRoot(host)
  const submit = vi.fn()
  const other = () => host.querySelector('input')!
  const next = () => host.querySelector<HTMLButtonElement>('.ai-clarify-next')
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        other(),
        value,
      )
      other().dispatchEvent(new Event('input', { bubbles: true }))
    })
  try {
    act(() =>
      root.render(
        createElement(ClarifyCard, {
          t: (key) => key,
          questions: [
            { id: 'first', label: 'Where?', options: ['Intro'] },
            { id: 'last', label: 'What?', options: ['Summary'] },
          ],
          onSubmit: submit,
          onSkip: vi.fn(),
        }),
      ),
    )
    type('  ')
    expect(next()).toBeNull()
    type('  Appendix  ')
    act(() => vi.advanceTimersByTime(300))
    expect(host.querySelector('.ai-clarify-label')?.textContent).toBe('Where?')
    expect(next()).not.toBeNull()
    act(() => next()!.click())
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="aiClarifyPrev"]')!.click())
    expect(other().value).toBe('  Appendix  ')
    act(() => next()!.click())
    act(() => host.querySelector<HTMLButtonElement>('.ai-clarify-opt')!.click())
    act(() => vi.advanceTimersByTime(250))
    expect(submit.mock.calls).toEqual([
      [
        'Where?: Appendix\nWhat?: Summary',
        [
          { q: 'Where?', a: 'Appendix' },
          { q: 'What?', a: 'Summary' },
        ],
      ],
    ])
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it('Enter sends a typed answer on, but not a blank one or an input-method candidate', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container)
  const onSubmit = vi.fn()
  const questions = [
    { id: 'a', label: 'First', options: ['x'] },
    { id: 'b', label: 'Last', options: ['m'] },
  ]
  const field = () => container.querySelector<HTMLInputElement>('.ai-clarify-other')!
  const label = () => container.querySelector('.ai-clarify-label')!.textContent
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        field(),
        value,
      )
      field().dispatchEvent(new Event('input', { bubbles: true }))
    })
  const enter = (init: KeyboardEventInit = {}) =>
    act(() => {
      field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...init }))
    })
  try {
    act(() =>
      root.render(
        createElement(ClarifyCard, { t: (key) => key, questions, onSubmit, onSkip: vi.fn() }),
      ),
    )
    enter()
    type('  ')
    enter()
    type('kekou')
    enter({ isComposing: true })
    expect(label()).toBe('First')
    enter()
    expect(label()).toBe('Last')
    expect(onSubmit).not.toHaveBeenCalled()
    type('Bold')
    enter()
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0]![0]).toBe('First: kekou\nLast: Bold')
  } finally {
    act(() => root.unmount())
  }
})
