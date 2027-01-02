// @vitest-environment jsdom
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useTimedNotice } from '../src'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let shown: string | null
let show: (text: string | null) => void
const after = (ms: number) => act(() => vi.advanceTimersByTime(ms))

beforeEach(() => {
  vi.useFakeTimers()
  root = createRoot(document.createElement('div'))
  act(() =>
    root.render(
      h(() => {
        ;[shown, show] = useTimedNotice()
        return null
      }),
    ),
  )
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
})

it('goes after five seconds', () => {
  act(() => show('one'))
  after(4999)
  expect(shown).toBe('one')
  after(1)
  expect(shown).toBeNull()
})

it('a newer one has its own time', () => {
  act(() => show('one'))
  after(4000)
  act(() => show('two'))
  after(4000)
  expect(shown).toBe('two')
  after(1000)
  expect(shown).toBeNull()
})

it('one shown after it was taken away has its own time too', () => {
  act(() => show('one'))
  after(4000)
  act(() => show(null))
  expect(shown).toBeNull()
  act(() => show('two'))
  after(4000)
  expect(shown).toBe('two')
})
