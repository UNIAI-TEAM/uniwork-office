import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { RibbonDrawTab, type PenPanel } from '../src/renderer/components/DrawTab'
import { DEFAULT_INK_PRESETS } from '../src/renderer/ink-presets'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import type { InkTool } from '../src/renderer/ink'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
let host: HTMLElement

function Gallery({ hasDoc = true }: { hasDoc?: boolean }) {
  const [presets, setPresets] = useState(DEFAULT_INK_PRESETS.slice(0, 1))
  const [tool, setTool] = useState<InkTool>('select')
  const [activeId, setActiveId] = useState(presets[0]!.id)
  const [panel, setPanel] = useState<PenPanel | null>(null)
  return createElement(LocaleProvider, {
    initial: 'en',
    children: createElement(RibbonDrawTab, {
      hasDoc,
      presets,
      tool,
      activeId,
      panel,
      onPresets: setPresets,
      onTool: setTool,
      onActivate: setActiveId,
      setPanel,
      inkCount: 0,
      onClearAll: vi.fn(),
      eraser: 'stroke',
      onCommand: vi.fn(),
      closePanels: vi.fn(),
    }),
  })
}

beforeEach(() => {
  vi.stubGlobal('slidesApi', { onLanguageChanged: () => () => {} })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})
const click = (selector: string) =>
  act(() => host.querySelector<HTMLButtonElement>(selector)!.click())
const item = (text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('.ink-pen-item')].find(
    (el) => el.textContent === text,
  )!

describe('Draw gallery interaction', () => {
  it('opens the active pen properties without disarming it and keeps its native color input mounted', () => {
    act(() => root.render(createElement(Gallery)))
    click('.ink-pen-slot')
    expect(host.querySelector('.ink-pen-slot')?.getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector('.ink-pen-pop')).toBeNull()
    const input = host.querySelector('.ink-pen-color-input')
    click('.ink-pen-slot')
    click('[aria-label="5 px"]')
    click('[aria-label="#C00000"]')
    expect(host.querySelector('[aria-label="5 px"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector<HTMLInputElement>('.ink-pen-color-input')?.value).toBe('#c00000')
    click('.ink-pen-slot')
    expect(host.querySelector('.ink-pen-pop')).toBeNull()
    expect(host.querySelector('.ink-pen-color-input')).toBe(input)
    expect(host.querySelector('.ink-pen-slot')?.getAttribute('aria-pressed')).toBe('true')
  })

  it('switches kind on add/delete and cannot delete the last pen', () => {
    act(() => root.render(createElement(Gallery)))
    click('.ink-pen-add')
    act(() => item('Highlighter').click())
    expect(host.querySelectorAll('.ink-pen-slot')).toHaveLength(2)
    expect(host.querySelector('.ink-pen-slot.active')?.getAttribute('aria-label')).toBe(
      'Highlighter',
    )
    click('.ink-pen-slot.active')
    expect(host.querySelector('[aria-label="10 px"]')?.getAttribute('aria-pressed')).toBe('true')
    act(() => item('Delete').click())
    expect(host.querySelectorAll('.ink-pen-slot')).toHaveLength(1)
    expect(host.querySelector('.ink-pen-slot.active')?.getAttribute('aria-label')).toBe('Pen')
    click('.ink-pen-slot.active')
    expect(item('Delete').disabled).toBe(true)
    act(() => item('Delete').click())
    expect(host.querySelectorAll('.ink-pen-slot')).toHaveLength(1)
  })

  it('leaves drawing controls disabled without an editable document', () => {
    act(() => root.render(createElement(Gallery, { hasDoc: false })))
    expect([...host.querySelectorAll('button')].every((el) => el.disabled)).toBe(true)
    click('.ink-pen-slot')
    expect(host.querySelector('.ink-pen-pop')).toBeNull()
  })
})
