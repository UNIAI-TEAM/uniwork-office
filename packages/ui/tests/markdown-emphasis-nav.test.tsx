/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Markdown } from '../src/Markdown'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe('emphasized document citations', () => {
  it('keeps a bold or italic citation navigable through the editor callback', () => {
    const onNavigate = vi.fn()
    act(() =>
      root.render(
        createElement(Markdown, {
          text: '**[Meeting](docnav://block/2)** and *[Notes](docnav://block/4)*',
          nav: { scheme: 'docnav://', onNavigate },
        }),
      ),
    )
    const links = host.querySelectorAll<HTMLAnchorElement>('strong > a, em > a')
    expect(links).toHaveLength(2)
    act(() => links.forEach((link) => link.click()))
    expect(onNavigate.mock.calls).toEqual([['docnav://block/2'], ['docnav://block/4']])
  })

  it('retains UniWork citation tokens but leaves code, unhandled links and link labels alone', () => {
    act(() =>
      root.render(
        createElement(Markdown, {
          text: '**Summary [S1] [S1](docnav://block/2) `[S1]` [Reference](https://example.com)**',
          nav: { scheme: 'docnav://', onNavigate: vi.fn() },
          inlineToken: {
            pattern: /\[S(\d+)\]/g,
            render: (m, key) => createElement('span', { key, className: 'citation' }, m[1]),
          },
        }),
      ),
    )
    expect(host.querySelectorAll('.citation')).toHaveLength(1)
    expect(host.querySelector('a')?.textContent).toBe('S1')
    expect(host.querySelector('code')?.textContent).toBe('[S1]')
    expect(host.querySelectorAll('a')).toHaveLength(1)
    expect(host.textContent).toContain('[Reference](https://example.com)')
  })
})
