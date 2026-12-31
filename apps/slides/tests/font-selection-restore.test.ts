import { beforeEach, describe, expect, it, vi } from 'vitest'

Object.defineProperty(window, 'slidesApi', {
  value: { setElementFont: vi.fn(async () => null) },
  configurable: true,
})
import type { ActionCtx } from '../src/renderer/action-context'

const { restoreEditSelection, applySelectionFontFamily, setSelectionFontSizePt } = vi.hoisted(
  () => ({
    restoreEditSelection: vi.fn(() => true),
    applySelectionFontFamily: vi.fn(),
    setSelectionFontSizePt: vi.fn(),
  }),
)

vi.mock('../src/renderer/TextEditOverlay', () => ({
  restoreEditSelection,
  applySelectionFontFamily,
  setSelectionFontSizePt,
  resizeSelectionFont: vi.fn(),
}))

import { onFontFamily, onFontSize } from '../src/renderer/style-actions'

const ctx = (editing: boolean): ActionCtx =>
  ({
    editing,
    editingCell: false,
    selectedIds: ['s1'],
    current: 0,
    groupIdOf: () => undefined,
    findNodeCtx: () => null,
  }) as unknown as ActionCtx

describe('font picker keeps the text selection (#3520 item 10)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('restores the saved selection before applying a font family while editing', () => {
    onFontFamily(ctx(true), 'Arial')
    expect(restoreEditSelection).toHaveBeenCalledTimes(1)
    expect(applySelectionFontFamily).toHaveBeenCalledWith('Arial')
    expect(restoreEditSelection.mock.invocationCallOrder[0]).toBeLessThan(
      applySelectionFontFamily.mock.invocationCallOrder[0]!,
    )
  })

  it('restores the saved selection before applying a font size while editing', () => {
    onFontSize(ctx(true), 24)
    expect(restoreEditSelection).toHaveBeenCalledTimes(1)
    expect(setSelectionFontSizePt).toHaveBeenCalledWith(24)
  })

  it('does not touch text selection for element-level font changes', () => {
    onFontFamily(ctx(false), 'Arial')
    expect(restoreEditSelection).not.toHaveBeenCalled()
  })

  it('keeps the selection the editor has now when the editor still has focus', () => {
    const editor = document.createElement('div')
    editor.contentEditable = 'true'
    editor.tabIndex = 0
    // jsdom does not derive isContentEditable from the attribute
    Object.defineProperty(editor, 'isContentEditable', { value: true })
    document.body.appendChild(editor)
    editor.focus()
    onFontFamily(ctx(true), 'Arial')
    onFontSize(ctx(true), 24)
    expect(restoreEditSelection).not.toHaveBeenCalled()
    expect(applySelectionFontFamily).toHaveBeenCalledWith('Arial')
    expect(setSelectionFontSizePt).toHaveBeenCalledWith(24)
    editor.remove()
  })
})
