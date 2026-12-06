import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ToastHost } from '../src/renderer/components/toast'
import { showToast } from '../src/renderer/components/toast-bus'

it('keeps delivering to the current toast host when its predecessor unmounts', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const first = createRoot(document.createElement('div'))
  const container = document.createElement('div')
  const second = createRoot(container)
  let firstMounted = true
  try {
    act(() => first.render(createElement(ToastHost)))
    act(() => second.render(createElement(ToastHost)))
    act(() => showToast('Saved'))
    expect(container.querySelector('[role=status]')?.textContent).toBe('Saved')
    act(() => first.unmount())
    firstMounted = false
    act(() => showToast('Could not save', 'error'))
    expect(container.querySelector('.app-toast.error')?.textContent).toBe('Could not save')
  } finally {
    if (firstMounted) act(() => first.unmount())
    act(() => second.unmount())
    vi.unstubAllGlobals()
  }
})
