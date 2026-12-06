/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { EditQueueView } from '../src/EditQueueView'

it('keeps folded row resolution lazy and respects whether stale rows can be submitted', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  const rows = vi.fn(() =>
    ['a', 'b', 'c', 'd'].map((id) => ({ id, instruction: id, summary: '', live: false })),
  )
  const noLiveTargets = vi.fn(() => 0)
  const send = vi.fn()
  const render = (sendable: 'all' | (() => number)) =>
    act(() =>
      root.render(
        createElement(EditQueueView, {
          busy: false,
          count: 4,
          countLabel: '4',
          maxLength: 500,
          t: (s) => s,
          removeLabel: 'remove',
          cancelLabel: 'cancel',
          rows,
          sendable,
          onSend: send,
          onDiscardAll: vi.fn(),
          onEditInstruction: vi.fn(),
          onRemove: vi.fn(),
          onFocus: vi.fn(),
        }),
      ),
    )
  const submit = () => host.querySelector<HTMLButtonElement>('.ai-queue-send')!
  try {
    render(noLiveTargets)
    expect(rows).not.toHaveBeenCalled()
    expect(submit().disabled).toBe(true)
    render('all')
    expect(rows).not.toHaveBeenCalled()
    submit().click()
    expect(send).toHaveBeenCalledOnce()
    act(() => host.querySelector<HTMLButtonElement>('.ai-queue-fold')!.click())
    expect(host.querySelectorAll('.ai-queue-row.stale')).toHaveLength(4)
    expect(submit().disabled).toBe(false)
    noLiveTargets.mockClear()
    render(noLiveTargets)
    expect(submit().disabled).toBe(true)
    expect(noLiveTargets).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
