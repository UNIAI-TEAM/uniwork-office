// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../src/renderer/src/locale'
import { useSaveSource } from '../src/renderer/src/uniwork-home/use-save-source'

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

/** UNI-3045: a save that ends after its pane went away announces nothing and touches nothing */
describe('useSaveSource, after the pane is gone', () => {
  it('calls nothing of the host when the answer comes late', async () => {
    let answer!: (value: unknown) => void
    const save = vi.fn(() => new Promise((resolve) => (answer = resolve)))
    ;(window as unknown as { aiOffice: unknown }).aiOffice = {
      uniworkSaveSource: save,
      uniworkFolderTree: vi.fn(async () => ({ ok: true, value: [] })),
      onUniworkTreeChanged: () => () => {},
    }
    const onSaved = vi.fn()
    let open: ReturnType<typeof useSaveSource>['open']
    function Pane() {
      const handle = useSaveSource({ workspaceId: 'ws-1', onSaved })
      open = handle.open
      return createElement('div', null, handle.dialog)
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const flush = async () => {
      for (let i = 0; i < 8; i++) await act(async () => await Promise.resolve())
    }
    await act(async () => root.render(createElement(LocaleProvider, null, createElement(Pane))))
    await act(async () => open!({ id: 'chat:att-1', name: 'bang-cong.xlsx' } as never))
    await flush()
    await act(async () => host.querySelector<HTMLButtonElement>('.uwf-picker-confirm')!.click())
    await flush()
    expect(save).toHaveBeenCalledTimes(1)
    await act(async () => root.unmount())
    await act(async () => answer({ ok: true, value: { id: 'd-new' } }))
    await flush()
    expect(onSaved).not.toHaveBeenCalled()
    host.remove()
  })
})
