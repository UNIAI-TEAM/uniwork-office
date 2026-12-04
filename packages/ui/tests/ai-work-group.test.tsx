/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { AiWorkGroup } from '../src/AiWorkGroup'

afterEach(() => vi.unstubAllGlobals())

it('follows execution until the user takes control; completed rows expand independently', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  const render = (running: boolean) =>
    act(() =>
      root.render(
        <AiWorkGroup
          tools={[
            { name: 'search', summary: 'Find', running, output: 'First' },
            { summary: 'Check', isError: true, output: 'Second' },
          ]}
          label={(busy, n) => (busy ? 'Working' : `Finished: ${n}`)}
        />,
      ),
    )
  const group = () => host.querySelector<HTMLButtonElement>('.ai-work-group-summary')!
  const titles = () => [...host.querySelectorAll<HTMLButtonElement>('button.ai-step-title')]
  try {
    render(true)
    expect(group().getAttribute('aria-expanded')).toBe('true')
    expect(titles().map((el) => el.textContent)).toEqual(['Check'])
    render(false)
    expect(group().getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('.ai-work-group-body')?.hasAttribute('inert')).toBe(true)
    expect(group().textContent).toContain('Finished: 2')
    render(true)
    act(() => group().click())
    expect(host.querySelector('.ai-tool-chip-spinner')).not.toBeNull()
    render(false)
    render(true)
    expect(group().getAttribute('aria-expanded')).toBe('false')
    act(() => group().click())
    render(false)
    expect(group().getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelector('.ai-work-group-body')?.hasAttribute('inert')).toBe(false)
    expect(titles()[0].dataset.tip).toBe('search')
    expect(host.querySelector('.ai-step-icon.error')).not.toBeNull()
    act(() => titles()[1].click())
    act(() => titles()[0].click())
    act(() => titles()[1].click())
    expect([...host.querySelectorAll('.ai-tool-output-pre')].map((el) => el.textContent)).toEqual([
      'First',
    ])
    expect(titles().map((el) => el.getAttribute('aria-expanded'))).toEqual(['true', 'false'])
  } finally {
    act(() => root.unmount())
  }
})

it('defers structured output until a completed row with display data is expanded', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  const detail = vi.fn((tool: { summary: string }) => <strong>{tool.summary}</strong>)
  try {
    act(() =>
      root.render(
        <AiWorkGroup
          tools={[
            { summary: 'Preview', items: [1] },
            { summary: 'Silent', items: [] },
          ]}
          label={(_, n) => String(n)}
          hasExtraDetail={(tool) => tool.items.length > 0}
          renderDetail={detail}
        />,
      ),
    )
    act(() => host.querySelector<HTMLButtonElement>('.ai-work-group-summary')!.click())
    expect(detail).not.toHaveBeenCalled()
    expect(host.querySelectorAll('button.ai-step-title')).toHaveLength(1)
    act(() => host.querySelector<HTMLButtonElement>('button.ai-step-title')!.click())
    expect(host.querySelector('.ai-step-detail strong')?.textContent).toBe('Preview')
    act(() => host.querySelector<HTMLButtonElement>('button.ai-step-title')!.click())
    expect(host.querySelector('.ai-step-detail')).toBeNull()
  } finally {
    act(() => root.unmount())
  }
})
