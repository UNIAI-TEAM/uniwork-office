// @vitest-environment jsdom
/**
 * A folded ribbon group (ribbon-fit's COLLAPSED_CLASS) is one button that drops
 * the group down as a popup. jsdom applies no stylesheet and no layout, so the
 * fit itself is covered by ribbon-fit.test.ts; this pins the popup's behaviour.
 */
import { act, createElement, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { ExcelShell } from '../src/renderer/ExcelShell'
import { LocaleProvider } from '../src/renderer/i18n/locale'

let root: Root
let container: HTMLElement
let commands: string[]

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  Object.assign(window, { desktopApi: { onLanguageChanged: () => () => undefined } })
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  Element.prototype.scrollTo ??= () => {}
})

afterAll(() => vi.unstubAllGlobals())

beforeEach(async () => {
  commands = []
  // only what rendering the Home tab reads
  const props = {
    chat: [],
    attachments: [],
    statusBarFuncs: [],
    zoomPercent: 100,
    statusMessage: 'Ready',
    prompt: '',
    preview: null,
    selectionFormat: null,
    selectedChart: null,
    selectedShape: null,
    selectedTable: null,
    selectedVisualKind: null,
    sheetTabActions: null,
    printHost: null,
    aiScopeRange: null,
    aiSelectionAskAnchor: null,
    pageLayout: { showGridlines: true, showHeadings: true, rightToLeft: false },
    outlineSummary: { below: true, right: true },
    onCommand: (command: string) => void commands.push(command),
    onGetSheetProtection: () => null,
    onGetWorkbookProtection: () => null,
    onListDefinedNames: () => [],
    onListFunctions: () => [],
    onIsCellEditing: () => false,
  } as unknown as ComponentProps<typeof ExcelShell>
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root.render(
      createElement(LocaleProvider, { initial: 'en', children: createElement(ExcelShell, props) }),
    )
  })
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

const group = (id: string): HTMLElement =>
  container.querySelector<HTMLElement>(`.ribbon-group[data-group="${id}"]`)!
const fold = (id: string): HTMLButtonElement =>
  group(id).querySelector<HTMLButtonElement>(':scope > .ribbon-group-fold')!
const isOpen = (id: string): boolean => group(id).hasAttribute('data-group-open')

const click = (el: Element): Promise<void> =>
  act(async () => {
    ;(el as HTMLElement).click()
  })
const escape = (): Promise<void> =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
  })

const HOME = [
  'appGroupAiAssistant',
  'appGroupClipboard',
  'appGroupFont',
  'appGroupAlignment',
  'appGroupNumber',
  'appGroupStyles',
  'appGroupCells',
  'appGroupEditing',
]

describe('folded ribbon group popup', () => {
  it.each(HOME)('%s opens from a focusable button and closes on Escape', async (id) => {
    const button = fold(id)
    expect(button.tagName).toBe('BUTTON')
    expect(button.tabIndex).toBe(0)
    expect(button.getAttribute('aria-expanded')).toBe('false')
    // the folded button wears a glyph
    expect(button.querySelector('.tool-symbol')!.innerHTML).not.toBe('')
    await click(button)
    expect(isOpen(id)).toBe(true)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    await escape()
    expect(isOpen(id)).toBe(false)
  })

  it('returns the focus to the fold button when Escape closes it from inside', async () => {
    await click(fold('appGroupFont'))
    const bold = group('appGroupFont').querySelector<HTMLButtonElement>(
      '.ribbon-group-content button[data-tip="Bold"]',
    )!
    bold.focus()
    await escape()
    expect(isOpen('appGroupFont')).toBe(false)
    expect(document.activeElement).toBe(fold('appGroupFont'))
  })

  it('closes on a press outside, not on one inside', async () => {
    await click(fold('appGroupFont'))
    await act(async () => {
      group('appGroupFont').dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(isOpen('appGroupFont')).toBe(true)
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(isOpen('appGroupFont')).toBe(false)
  })

  it('closes after a command, and stays open for a menu of its own', async () => {
    await click(fold('appGroupEditing'))
    const find = [...group('appGroupEditing').querySelectorAll('button')].find(
      (button) => button.getAttribute('aria-label') === 'Find & Select',
    )!
    await click(find)
    expect(isOpen('appGroupEditing')).toBe(true)
    // Escape takes the inner menu first, the popup second
    await escape()
    expect(group('appGroupEditing').querySelector('.menu-select-drop')).toBeNull()
    expect(isOpen('appGroupEditing')).toBe(true)
    await escape()
    expect(isOpen('appGroupEditing')).toBe(false)

    await click(fold('appGroupEditing'))
    await click(
      group('appGroupEditing').querySelector('.split-tool .color-tool[aria-label="AutoSum"]')!,
    )
    expect(commands).toEqual(['autofn:SUM'])
    expect(isOpen('appGroupEditing')).toBe(false)
  })

  it('stays open on a blocked button, which keeps the focus', async () => {
    await click(fold('appGroupAiAssistant'))
    // an empty sheet: there is nothing to check yet
    const check = group('appGroupAiAssistant').querySelector<HTMLButtonElement>(
      'button[aria-label="Check with Mind"]',
    )!
    expect(check.getAttribute('aria-disabled')).toBe('true')
    check.focus()
    await click(check)
    expect(isOpen('appGroupAiAssistant')).toBe(true)
    expect(document.activeElement).toBe(check)
  })

  it('stays open for the second click that locks the Format Painter', async () => {
    const press = (detail: number): Promise<void> =>
      act(async () => {
        group('appGroupClipboard')
          .querySelector('button[aria-label="Format Painter"]')!
          .dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
      })
    vi.useFakeTimers()
    try {
      await click(fold('appGroupClipboard'))
      await press(1)
      expect(isOpen('appGroupClipboard')).toBe(true)
      await press(2)
      expect(isOpen('appGroupClipboard')).toBe(false)
      expect(commands).toEqual(['format-painter', 'format-painter:dblclick'])

      // a single click closes it a moment later
      await click(fold('appGroupClipboard'))
      await press(1)
      await act(async () => void vi.advanceTimersByTime(500))
      expect(isOpen('appGroupClipboard')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps both underline kinds and their state in the split button', async () => {
    const font = group('appGroupFont')
    await click(font.querySelector('.color-tool-caret[aria-label="Underline"]')!)
    const rows = [...font.querySelectorAll('.menu-select-drop [role="option"]')]
    expect(rows.map((row) => row.textContent)).toEqual(['Underline', 'Double underline'])
    expect(rows[0]!.getAttribute('aria-keyshortcuts')).toBeTruthy()
    await click(rows[1]!)
    expect(commands).toEqual(['underline:double'])
  })
})
