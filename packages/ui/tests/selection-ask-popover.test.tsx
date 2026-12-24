/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SelectionAskPopover } from '../src/SelectionAskPopover'
import { applyAiPanelPrefs } from '../src/ai-panel-prefs-store'

const listeners = new Map<string, () => void>()
let anchored = true
const editor = {
  state: {
    selection: { from: 1, to: 5, empty: false },
    doc: { textBetween: () => 'the  selection' },
  },
  view: { coordsAtPos: () => ({ left: 40, right: 42, top: 20, bottom: 36 }) },
  isFocused: true,
  on: (event: string, fn: () => void) => listeners.set(event, fn),
  off: (event: string) => listeners.delete(event),
}
const adapter = {
  anchorClick: 'test-anchor-click',
  anchorRange: () => (anchored ? { from: 2, to: 5 } : null),
  setInactiveSelectionShown: vi.fn(),
  selectionKind: () => 'text',
  chipKeysFor: () => ['polish'],
  instructionMax: 500,
  queueMax: 10,
  truncate: (s: string) => s,
}
const actions = {
  onQueueAdd: vi.fn(),
  onQueueRemove: vi.fn(),
  onSendNow: vi.fn(),
  onQueueUpdate: vi.fn(),
}
let host: HTMLElement
let root: Root
let mounted: boolean
function render(queueFull = false) {
  act(() =>
    root.render(
      <SelectionAskPopover
        editor={editor}
        adapter={adapter}
        queueFull={queueFull}
        getItem={(qid) =>
          qid === 'a1' ? { qid, instruction: 'before', capturedText: 'snapshot' } : undefined
        }
        closeLabel="Dismiss"
        deleteLabel="Remove"
        t={(key) => key}
        {...actions}
      />,
    ),
  )
}
const find = <E extends HTMLElement>(selector: string) => host.querySelector<E>(selector)!
const click = (selector: string) => act(() => find(selector).click())
const enter = (isComposing = false) =>
  act(() =>
    find('input').dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
        isComposing,
      }),
    ),
  )
function type(text: string) {
  const input = find<HTMLInputElement>('input')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const anchor = (qid: string) =>
  act(() => window.dispatchEvent(new CustomEvent(adapter.anchorClick, { detail: { qid } })))
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  applyAiPanelPrefs({})
  vi.clearAllMocks()
  listeners.clear()
  anchored = true
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  mounted = true
})
afterEach(() => {
  if (mounted) act(() => root.unmount())
  host.remove()
  applyAiPanelPrefs({})
  vi.unstubAllGlobals()
})
describe('selection Ask AI', () => {
  it('focuses the mounted input; chips fill it and IME Enter does not queue it', () => {
    render()
    click('.ai-ask-trigger')
    const input = find<HTMLInputElement>('input')
    expect(document.activeElement).toBe(input)
    const dialog = find('[role=dialog]')
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'aiAskTitle',
    )
    expect(input.getAttribute('aria-label')).toBe('aiAskPlaceholder')
    expect(find('.ai-ask-pop-close').getAttribute('aria-label')).toBe('Dismiss')
    expect(find('.ai-ask-pop-sub').textContent).toBe('the selection')
    click('.ai-ask-chip')
    expect(input.value).toBe('polish')
    enter(true)
    expect(actions.onQueueAdd).not.toHaveBeenCalled()
    type('  follow up  ')
    enter()
    expect(actions.onQueueAdd.mock.calls).toEqual([['follow up']])
    expect(adapter.setInactiveSelectionShown.mock.calls).toEqual([
      [editor, true],
      [editor, false],
    ])
  })

  it('uses the current queue capacity on outside press and still permits send now', () => {
    render()
    click('.ai-ask-trigger')
    type('save')
    render(true)
    expect(find<HTMLButtonElement>('.ai-ask-confirm').disabled).toBe(true)
    enter()
    expect(find('input')).not.toBeNull()
    act(() => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })))
    expect(actions.onQueueAdd).not.toHaveBeenCalled()
    act(() => listeners.get('focus')?.())
    click('.ai-ask-trigger')
    type(' send ')
    click('.ai-ask-cancel')
    expect(actions.onSendNow.mock.calls).toEqual([['send']])
  })

  it('commits a new draft on toggle-off, and edits an anchor with the trigger disabled', () => {
    render()
    click('.ai-ask-trigger')
    type(' later ')
    act(() => applyAiPanelPrefs({ showAiAskTrigger: false }))
    expect(actions.onQueueAdd.mock.calls).toEqual([['later']])
    expect(listeners.size).toBe(0)
    render(true)
    anchor('missing')
    expect(find('input')).toBeNull()
    anchored = false
    anchor('a1')
    expect(find('input')).toBeNull()
    anchored = true
    act(() => window.dispatchEvent(new Event('resize')))
    expect(document.activeElement).toBe(find('input'))
    expect(find<HTMLInputElement>('input').value).toBe('before')
    expect(find('.ai-ask-pop-title').textContent).toBe('aiAskEditTitle')
    type(' changed ')
    act(() => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })))
    expect(actions.onQueueUpdate.mock.calls).toEqual([['a1', 'changed']])
    anchor('a1')
    click('.ai-ask-cancel')
    expect(actions.onQueueRemove.mock.calls).toEqual([['a1']])
  })

  it('discards Escape and releases listeners and a visible selection when the host unmounts', () => {
    render()
    click('.ai-ask-trigger')
    type('discard')
    act(() =>
      find('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    )
    expect(actions.onQueueAdd).not.toHaveBeenCalled()
    act(() => listeners.get('focus')?.())
    click('.ai-ask-trigger')
    act(() => root.unmount())
    mounted = false
    expect(listeners.size).toBe(0)
    expect(adapter.setInactiveSelectionShown).toHaveBeenLastCalledWith(editor, false)
  })
})
