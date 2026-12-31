/** @vitest-environment jsdom */
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AskUniModeButton, AskUniTaintedNote } from '../src/ask-uni/AskUniModeButton'

// The mode button of Mind's box (UNI-3062): the server's mode under the organization's ceiling.

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const actions = (ceiling: string, mode: string, enabled = true) => ({ enabled, ceiling, mode })

let host: HTMLDivElement
let root: Root
const onSave = vi.fn<(mode: string) => Promise<void>>()

const mount = async (props: {
  ceiling: string
  mode: string
  enabled?: boolean
  failed?: boolean
}) => {
  await act(async () => {
    root.render(
      h(AskUniModeButton, {
        actions: actions(props.ceiling, props.mode, props.enabled),
        lang: 'vi',
        failed: props.failed,
        onSave,
      }),
    )
  })
}
const trigger = () => host.querySelector('.askuni-mode-trigger') as HTMLButtonElement | null
const items = () => [...host.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
const key = (target: Element, name: string) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }))
  })

beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  onSave.mockReset().mockResolvedValue()
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('AskUniModeButton', () => {
  it('names the mode in force and offers only what the ceiling allows, in the web’s words', async () => {
    await mount({ ceiling: 'plan', mode: 'ask' })
    expect(trigger()?.getAttribute('aria-label')).toBe('Chế độ: Hỏi trước khi sửa')
    await act(async () => trigger()!.click())
    expect(host.querySelector('[role="menu"]')?.textContent).toContain(
      'Khi Mind muốn thay đổi dữ liệu',
    )
    expect(items().map((i) => i.textContent)).toEqual([
      'Hỏi trước khi sửaHỏi bạn trước từng thay đổi',
      'Kế hoạchGom thành kế hoạch để bạn duyệt một lần',
    ])
    expect(items().map((i) => i.getAttribute('aria-checked'))).toEqual(['true', 'false'])
    expect(document.activeElement).toBe(items()[0])
  })

  it('saves the choice, moved to with the keyboard', async () => {
    await mount({ ceiling: 'auto', mode: 'ask' })
    await act(async () => trigger()!.click())
    await key(items()[0]!, 'ArrowUp')
    expect(document.activeElement).toBe(items()[2])
    await act(async () => (document.activeElement as HTMLElement).click())
    expect(onSave).toHaveBeenCalledExactlyOnceWith('auto')
    expect(host.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(trigger())
  })

  it('says a save that failed', async () => {
    await mount({ ceiling: 'auto', mode: 'ask', failed: true })
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'Không lưu được chế độ. Thử lại.',
    )
  })

  it('still says a save that failed where there is no mode to show', async () => {
    await mount({ ceiling: 'off', mode: '', failed: true })
    expect(trigger()).toBeNull()
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
  })

  it('Escape closes the menu and goes no further', async () => {
    await mount({ ceiling: 'auto', mode: 'ask' })
    // above the React root, where the screen's own Escape would listen
    const outer = vi.fn()
    document.addEventListener('keydown', outer)
    await act(async () => trigger()!.click())
    await key(items()[0]!, 'Escape')
    document.removeEventListener('keydown', outer)
    expect(outer).not.toHaveBeenCalled()
    expect(host.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(trigger())
  })

  it.each([
    ['actions are off', { ceiling: 'auto', mode: 'ask', enabled: false }],
    ['the ceiling is off', { ceiling: 'off', mode: '' }],
  ])('is not there when %s', async (_what, props) => {
    await mount(props)
    expect(host.firstChild).toBeNull()
  })

  it('reads a mode above the ceiling as the weakest, never as more', async () => {
    await mount({ ceiling: 'ask', mode: 'auto' })
    expect(trigger()?.textContent).toBe('Hỏi trước khi sửa')
  })
})

describe('AskUniTaintedNote', () => {
  const note = async (tainted: boolean, mode: string) => {
    await act(async () => {
      root.render(h(AskUniTaintedNote, { tainted, actions: actions('auto', mode), lang: 'vi' }))
    })
    return host.textContent
  }

  it('shows the web’s note only while Auto meets a conversation that read outside text', async () => {
    expect(await note(true, 'auto')).toBe(
      'Hội thoại đã đọc nội dung không do bạn viết, nên mọi thay đổi vẫn hỏi bạn trước.',
    )
    expect(await note(true, 'ask')).toBe('')
    expect(await note(false, 'auto')).toBe('')
  })
})
