import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CropDialog } from '../src/renderer/ImageDialogs'

let root: Root
let host: HTMLDivElement
let decodes: Array<() => void>
const show = (image: string) =>
  act(() =>
    root.render(
      createElement(CropDialog, {
        image,
        t: (key) => key,
        onApply: vi.fn(),
        onCancel: vi.fn(),
      }),
    ),
  )
const applyButton = () => host.querySelector<HTMLButtonElement>('button.primary')!
const box = () => host.querySelector<HTMLElement>('[style*="cursor: move"]')!

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  decodes = []
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 8
      naturalHeight = 8
      onload: (() => void) | null = null
      set src(_url: string) {
        decodes.push(() => this.onload?.())
      }
    },
  )
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('disables Apply until the replacement picture has decoded', () => {
  show('first')
  act(() => decodes.shift()!())
  expect(applyButton().disabled).toBe(false)
  show('second')
  expect(applyButton().disabled).toBe(true)
  act(() => decodes.shift()!())
  expect(applyButton().disabled).toBe(false)
})

it('keeps a picture narrower than the drag minimum inside its original bounds', () => {
  show('tiny')
  act(() => decodes.shift()!())
  const west = box().querySelector<HTMLElement>('[style*="left: -5px"][style*="top: 50%"]')!
  act(() => {
    west.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 0 }))
  })
  act(() => {
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 2 }))
  })
  expect(box().style.left).toBe('0%')
  expect(box().style.width).toBe('100%')
})
