// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import type { ZoteroLocalItem } from '../src/shared/ipc'
import { Ribbon } from '../src/renderer/components/Ribbon'
import { computeFormatState } from '../src/renderer/components/ribbon-format-state'
import { ZoteroQuickCite } from '../src/renderer/components/ZoteroQuickCite'
import { ZoteroLibraryPane } from '../src/renderer/components/ZoteroLibraryPane'
import { ZOTERO_SEARCH_DEBOUNCE_MS } from '../src/renderer/components/zotero-items'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { t } from '../src/renderer/i18n/locale'
import { ribbonProps } from './helpers/ribbon-props'

const item = (key: string, title: string): ZoteroLocalItem => ({
  key,
  libraryId: 7,
  title,
  creators: 'Smith',
  year: '2020',
  itemType: 'journalArticle',
})
const ITEMS = [item('ABCD2345', 'First paper'), item('WXYZ6789', 'Second paper')]

let root: Root
let container: HTMLElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function key(input: HTMLInputElement, keyName: string, init: KeyboardEventInit = {}) {
  act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: keyName, bubbles: true, ...init }))
  })
}

async function settle() {
  await act(async () => {
    vi.advanceTimersByTime(ZOTERO_SEARCH_DEBOUNCE_MS + 1)
  })
  await act(async () => {})
}

describe('Quick Cite bar', () => {
  function mount(onCite = vi.fn().mockResolvedValue(null), onClose = vi.fn()) {
    vi.useFakeTimers()
    const zoteroSearch = vi.fn().mockResolvedValue({ ok: true, value: ITEMS })
    vi.stubGlobal('desktop', { zoteroSearch })
    act(() => root.render(createElement(ZoteroQuickCite, { onCite, onClose })))
    const input = container.querySelector<HTMLInputElement>(
      '[data-testid="zotero-quick-cite-input"]',
    )!
    return { input, onCite, onClose, zoteroSearch }
  }

  it('searches as the user types and cites the highlighted item on Enter', async () => {
    const { input, onCite, onClose, zoteroSearch } = mount()
    expect(document.activeElement).toBe(input)
    type(input, 'smith')
    await settle()
    expect(zoteroSearch).toHaveBeenLastCalledWith('smith')
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(2)
    key(input, 'ArrowDown')
    await act(async () => key(input, 'Enter'))
    expect(onCite).toHaveBeenCalledWith(['WXYZ6789'])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('builds one citation of several items with the command key', async () => {
    const { input, onCite } = mount()
    type(input, 'paper')
    await settle()
    key(input, 'Enter', { metaKey: true })
    expect(container.querySelectorAll('.zotero-quick-cite-chip')).toHaveLength(1)
    key(input, 'ArrowDown')
    await act(async () => key(input, 'Enter'))
    expect(onCite).toHaveBeenCalledWith(['ABCD2345', 'WXYZ6789'])
  })

  it('keeps the bar open with the message when the citation could not go in', async () => {
    const { input, onClose } = mount(vi.fn().mockResolvedValue('zoteroLocalApiOff'))
    type(input, 'smith')
    await settle()
    await act(async () => key(input, 'Enter'))
    expect(onClose).not.toHaveBeenCalled()
    expect(container.textContent).toContain(t('zoteroLocalApiOff'))
  })

  it('ignores Enter while the list still answers the previous search', async () => {
    const { input, onCite, zoteroSearch } = mount()
    type(input, 'smith')
    await settle()
    zoteroSearch.mockReturnValue(new Promise(() => {}))
    type(input, 'lee 2021')
    await act(async () => key(input, 'Enter'))
    expect(onCite).not.toHaveBeenCalled()
  })

  it('gives the search box back after a citation that could not go in', async () => {
    const { input } = mount(vi.fn().mockResolvedValue('zoteroConnectionError'))
    type(input, 'smith')
    await settle()
    await act(async () => key(input, 'Enter'))
    expect(input.disabled).toBe(false)
    expect(document.activeElement).toBe(input)
  })

  it('leaves Enter and the arrows to an input method that is composing', async () => {
    const { input, onCite } = mount()
    type(input, 'paper')
    await settle()
    key(input, 'ArrowDown', { isComposing: true })
    await act(async () => key(input, 'Enter', { isComposing: true }))
    // Safari's form of the same Enter
    await act(async () => key(input, 'Enter', { keyCode: 229 }))
    expect(onCite).not.toHaveBeenCalled()
    // once it is done, Enter cites the item highlighted before (the first)
    await act(async () => key(input, 'Enter'))
    expect(onCite).toHaveBeenCalledWith(['ABCD2345'])
  })

  it('closes on Escape without citing', () => {
    const { input, onCite, onClose } = mount()
    key(input, 'Escape')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onCite).not.toHaveBeenCalled()
  })
})

describe('Library pane', () => {
  it('says the listing goes on and fetches the next page on request', async () => {
    vi.useFakeTimers()
    const many = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) =>
        item(`K${String(from + i).padStart(7, '2')}`, `Paper ${from + i}`),
      )
    const zoteroCollectionItems = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, value: { items: many(0, 100), total: 150 } })
      .mockResolvedValueOnce({ ok: true, value: { items: many(100, 50), total: 150 } })
    vi.stubGlobal('desktop', {
      zoteroCollections: vi.fn().mockResolvedValue({ ok: true, value: [] }),
      zoteroCollectionItems,
    })
    act(() => root.render(createElement(ZoteroLibraryPane, { onCite: vi.fn(), onClose: vi.fn() })))
    await settle()
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(100)
    const more = container.querySelector<HTMLButtonElement>('[data-testid="zotero-library-more"]')!
    expect(more.textContent).toBe(t('zoteroShowMore', { shown: 100, total: 150 }))
    await act(async () => more.click())
    await act(async () => {})
    expect(zoteroCollectionItems).toHaveBeenLastCalledWith(null, '', 100)
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(150)
    expect(container.querySelector('[data-testid="zotero-library-more"]')).toBeNull()
  })
})

describe('Zotero on the References tab', () => {
  it('runs Quick Cite, Library and Refresh on Open', () => {
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: editorExtensions,
      content: { type: 'doc', content: [{ type: 'docParagraph' }] },
    })
    const onZoteroQuickCite = vi.fn()
    const onZoteroLibrary = vi.fn()
    const onZoteroAutoRefresh = vi.fn()
    vi.stubGlobal('desktop', {})
    act(() =>
      root.render(
        createElement(Ribbon, {
          ...ribbonProps(editor, computeFormatState(editor)),
          onZoteroQuickCite,
          onZoteroLibrary,
          onZoteroAutoRefresh,
          zoteroAutoRefresh: true,
        }),
      ),
    )
    const references = [...container.querySelectorAll<HTMLButtonElement>('.ribbon-tab')].find(
      (button) => button.textContent === t('ribbonTabReferences'),
    )!
    act(() => references.click())
    const click = (id: string) =>
      act(() => container.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click())
    click('zotero-quick-cite')
    click('zotero-library')
    click('zotero-auto-refresh')
    expect(onZoteroQuickCite).toHaveBeenCalledTimes(1)
    expect(onZoteroLibrary).toHaveBeenCalledTimes(1)
    expect(onZoteroAutoRefresh).toHaveBeenCalledTimes(1)
    expect(
      container.querySelector('[data-testid="zotero-auto-refresh"]')!.getAttribute('aria-pressed'),
    ).toBe('true')
    editor.destroy()
  })
  it('offers the next page when the first one holds nothing to cite', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('desktop', {
      zoteroCollections: vi.fn().mockResolvedValue({ ok: true, value: [] }),
      zoteroCollectionItems: vi
        .fn()
        .mockResolvedValue({ ok: true, value: { items: [], total: 150 } }),
    })
    act(() => root.render(createElement(ZoteroLibraryPane, { onCite: vi.fn(), onClose: vi.fn() })))
    await settle()
    expect(container.querySelector('[data-testid="zotero-library-more"]')).not.toBeNull()
    expect(container.textContent).not.toContain(t('zoteroNoResults'))
  })

  it('drops the message of a failed next page when it is asked for again', async () => {
    vi.useFakeTimers()
    const page = { ok: true, value: { items: ITEMS, total: 150 } }
    vi.stubGlobal('desktop', {
      zoteroCollections: vi.fn().mockResolvedValue({ ok: true, value: [] }),
      zoteroCollectionItems: vi
        .fn()
        .mockResolvedValueOnce(page)
        .mockResolvedValueOnce({ ok: false, errorCode: 'unreachable', error: 'down' })
        .mockResolvedValueOnce({ ok: true, value: { items: [], total: 150 } }),
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    act(() => root.render(createElement(ZoteroLibraryPane, { onCite: vi.fn(), onClose: vi.fn() })))
    await settle()
    const more = () =>
      container.querySelector<HTMLButtonElement>('[data-testid="zotero-library-more"]')!
    await act(async () => more().click())
    expect(container.textContent).toContain(t('zoteroConnectionError'))
    await act(async () => more().click())
    expect(container.textContent).not.toContain(t('zoteroConnectionError'))
  })

  it('keeps the list under the message of a citation that could not go in', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('desktop', {
      zoteroCollections: vi.fn().mockResolvedValue({ ok: true, value: [] }),
      zoteroCollectionItems: vi
        .fn()
        .mockResolvedValue({ ok: true, value: { items: ITEMS, total: 2 } }),
    })
    const onCite = vi.fn().mockResolvedValue('zoteroLocalApiOff')
    act(() => root.render(createElement(ZoteroLibraryPane, { onCite, onClose: vi.fn() })))
    await settle()
    await act(async () => container.querySelector<HTMLButtonElement>('[role="option"]')!.click())
    expect(container.textContent).toContain(t('zoteroLocalApiOff'))
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(2)
  })
})
