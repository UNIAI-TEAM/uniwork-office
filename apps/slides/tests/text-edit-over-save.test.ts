import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { RenderSlide, ShapeRenderNode } from '@genoffice/pptx-render'

vi.mock('../src/renderer/export-render', () => ({ renderSlidesToPngBase64: vi.fn() }))
vi.mock('../src/renderer/components/toast-bus', () => ({ showToast: vi.fn() }))

import { adoptSavedSlides, save } from '../src/renderer/file-actions'
import type { ActionCtx, EditingCellState, EditingState } from '../src/renderer/action-context'
import { TextEditOverlay } from '../src/renderer/TextEditOverlay'

const shape = (over: Partial<ShapeRenderNode> = {}) =>
  ({
    type: 'text',
    sourceId: 's1',
    box: { x: 0, y: 0, w: 200, h: 40 },
    ...over,
  }) as unknown as ShapeRenderNode

let root: Root | null = null
let container: HTMLElement
const onCommit = vi.fn()

function show(node: ShapeRenderNode, replaceWith?: string): HTMLElement {
  if (!root) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  }
  act(() =>
    root!.render(
      createElement(TextEditOverlay, { node, scale: 1, onCommit, onCancel: vi.fn(), replaceWith }),
    ),
  )
  return container.querySelector('.slide-text-editor') as HTMLElement
}

afterEach(() => {
  act(() => root?.unmount())
  root = null
  container?.remove()
  onCommit.mockClear()
  vi.unstubAllGlobals()
})

describe('an open text box when a save hands the deck back', () => {
  it('keeps the text and what was hidden in it meanwhile', () => {
    const editor = show(shape())
    editor.innerHTML = '<p>Pay <span data-redact="client">Jane</span></p>'

    show(shape())

    expect(editor.querySelector('[data-redact]')?.textContent).toBe('Jane')
    act(() =>
      editor.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }),
      ),
    )
    const runs = onCommit.mock.calls[0]![0][0].runs
    expect(runs.find((r: { redact?: string }) => r.redact === 'client')?.text).toBe('Jane')
  })

  it('the character that opened it is typed once: an undo meanwhile stays undone', () => {
    const insert = vi.fn()
    document.execCommand = insert
    show(shape(), 'x')
    expect(insert).toHaveBeenCalledTimes(1)
    // the deck comes back while the text is as it was before the character
    show(shape(), 'x')
    show(shape({ box: { x: 0, y: 1, w: 200, h: 40 } as ShapeRenderNode['box'] }), 'x')
    expect(insert).toHaveBeenCalledTimes(1)
  })

  it('is not filled again, so what is selected in it stays', () => {
    const editor = show(shape({ text: { lines: [] } as never }))
    const text = editor.appendChild(document.createTextNode(''))
    show(shape({ text: { lines: [] } as never }))
    expect(text.isConnected).toBe(true)
  })

  it('an edit gone back into starts from the deck again', () => {
    const select = (at: number) => ({ anchor: { para: 0, at }, focus: { para: 0, at } })
    const again = (selection: ReturnType<typeof select>) => {
      act(() =>
        root!.render(
          createElement(TextEditOverlay, {
            node: shape(),
            scale: 1,
            onCommit,
            onCancel: vi.fn(),
            selection,
          }),
        ),
      )
      return container.querySelector('.slide-text-editor') as HTMLElement
    }
    show(shape())
    const first = select(0)
    const editor = again(first)
    editor.innerHTML = '<p>typed</p>'
    again(first)
    expect(editor.textContent).toBe('typed')
    again(select(0))
    expect(editor.textContent).toBe('')
  })

  it('takes the content of another box or cell', () => {
    const editor = show(shape())
    editor.innerHTML = '<p>typed</p>'
    show(shape({ box: { x: 0, y: 40, w: 200, h: 40 } as ShapeRenderNode['box'] }))
    expect(editor.textContent).toBe('')
    editor.innerHTML = '<p>typed</p>'
    show(shape({ sourceId: 's2', box: { x: 0, y: 40, w: 200, h: 40 } as ShapeRenderNode['box'] }))
    expect(editor.textContent).toBe('')
  })
})

const deck = (...nodes: object[]) => [{ nodes }] as unknown as RenderSlide[]

function context(slides: RenderSlide[]) {
  const setEditing = vi.fn()
  const setEditingCell = vi.fn()
  const setDirty = vi.fn()
  const ctx = {
    editingActiveRef: { current: false },
    flushNotes: () => Promise.resolve(),
    slides,
    current: 0,
    path: '/test/deck.pptx',
    setSlides: vi.fn(),
    setSelectedIds: vi.fn(),
    setEnteredGroupId: vi.fn(),
    setEditing,
    setEditingCell,
    setDirty,
    setPath: vi.fn(),
    setStatus: vi.fn(),
  } as unknown as ActionCtx
  return { ctx, setEditing, setEditingCell, setDirty }
}

describe('the box that is open when a save ends', () => {
  it('stays open when it was added while the save ran, or sits in a group', () => {
    const { ctx, setEditing, setEditingCell } = context(deck({ sourceId: 'a' }))
    adoptSavedSlides(
      ctx,
      deck(
        { sourceId: 'a' },
        { sourceId: 'new' },
        { sourceId: 'g', type: 'group', children: [{ sourceId: 'child' }] },
      ),
    )
    const edit = setEditing.mock.calls[0]![0] as (e: EditingState) => EditingState | null
    const added = { sourceId: 'new', discardIfEmpty: true }
    const child = { sourceId: 'child', groupId: 'g' }
    expect(edit(added)).toBe(added)
    expect(edit(child)).toBe(child)
    const cell = setEditingCell.mock.calls[0]![0] as (
      c: EditingCellState,
    ) => EditingCellState | null
    const open = { sourceId: 'new', row: 1, col: 2 }
    expect(cell(open)).toBe(open)
  })

  it('counts what was changed while the save ran as unsaved', async () => {
    const { ctx, setDirty } = context([])
    vi.stubGlobal('window', {
      slidesApi: { save: async () => ({ ok: true }), isDirty: async () => true },
    })
    await save(() => ctx, true)
    expect(setDirty).toHaveBeenLastCalledWith(true)
  })
})
