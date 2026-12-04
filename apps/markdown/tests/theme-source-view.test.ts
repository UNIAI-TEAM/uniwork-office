// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { Ribbon } from '../src/renderer/components/Ribbon'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import { resetForTest } from '../src/renderer/capabilities'

const cleanups: Array<() => void> = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.unstubAllGlobals()
  resetForTest()
})

it.each([
  [false, false, false],
  [true, false, true],
  [false, true, true],
])(
  'theme picker source=%s sourceView=%s is disabled=%s',
  (sourceMode, sourceViewOpen, disabled) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('markdownApi', {
      capabilities: { mdTheme: true },
      onLanguageChanged: () => () => {},
    })
    resetForTest()
    const node = document.createElement('div')
    document.body.append(node)
    const root = createRoot(node)
    act(() =>
      root.render(
        createElement(LocaleProvider, {
          initial: 'en',
          children: createElement(Ribbon, {
            editor: null,
            disabled: false,
            sourceMode,
            sourceViewOpen,
            mdTheme: 'nord',
            onMarkdownTheme: vi.fn(),
            showAi: false,
          } as never),
        }),
      ),
    )
    cleanups.push(() => {
      act(() => root.unmount())
      node.remove()
    })
    expect(node.querySelector<HTMLButtonElement>('.md-theme-wrap > button')?.disabled).toBe(
      disabled,
    )
  },
)
