// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ClarifyCard } from '../src/renderer/ai/ClarifyCard'

it('retains Sheets empty-state, selection and translated paging behavior', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const rootEl = document.createElement('div')
  const root = createRoot(rootEl)
  const onSubmit = vi.fn()
  const onSkip = vi.fn()
  const questions = [
    { id: 'cols', label: 'Columns', multi: true, options: ['Net', 'Gross'] },
    { id: 'sort', label: 'Sort', options: ['Date'] },
  ]
  const render = (qs: typeof questions) =>
    act(() => root.render(createElement(ClarifyCard, { questions: qs, onSubmit, onSkip })))
  const click = (sel: string) => act(() => rootEl.querySelector<HTMLButtonElement>(sel)!.click())
  try {
    render([])
    expect(rootEl.childElementCount).toBe(0)
    render(questions)
    click('[role=checkbox]')
    expect(rootEl.querySelector('[role=checkbox]')?.getAttribute('aria-checked')).toBe('true')
    const next = rootEl.querySelector<HTMLButtonElement>('button.ai-clarify-next')!
    expect(next.getAttribute('aria-label')).toBe(next.textContent?.replace('→', '').trim())
    click('button.ai-clarify-next')
    expect(rootEl.querySelector('.ai-clarify-label')?.textContent).toBe('Sort')
    click('button.ai-clarify-skip')
    expect(onSkip).toHaveBeenCalledOnce()
    render(questions.slice(0, 1))
    expect(rootEl.childElementCount).toBe(0)
    expect(onSubmit).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
