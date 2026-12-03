import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { EditQueueCard } from '../src/renderer/ai/EditQueueCard'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import type { RenderSlide } from '@genoffice/pptx-render'

describe('ordinary edit instruction composition', () => {
  it('candidate confirmation leaves the input open, then a deliberate Enter applies it', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    const previousApi = window.slidesApi
    Object.assign(window, { slidesApi: { onLanguageChanged: () => () => {} } })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onEditInstruction = vi.fn()
    try {
      await act(async () =>
        root.render(
          createElement(
            LocaleProvider,
            { initial: 'en', children: null },
            createElement(EditQueueCard, {
              items: [
                {
                  key: 'item',
                  slideIndex: 0,
                  targets: [{ id: 'title', sourceId: 'title', type: 'shape' }],
                  instruction: 'Summarize the review',
                  status: 'pending',
                },
              ],
              slides: [
                {
                  nodes: [
                    {
                      id: 'title',
                      sourceId: 'title',
                      type: 'shape',
                      box: {},
                      text: { lines: [{ runs: [{ text: 'Annual review' }] }] },
                    },
                  ],
                },
              ] as unknown as RenderSlide[],
              busy: false,
              onEditInstruction,
              onRemove: vi.fn(),
              onDiscardAll: vi.fn(),
              onSend: vi.fn(),
              onFocus: vi.fn(),
            }),
          ),
        ),
      )
      const edit = host.querySelector<HTMLButtonElement>('.ai-queue-row-actions button')!
      expect(edit).toBeTruthy()
      await act(async () => edit.click())
      const input = host.querySelector<HTMLInputElement>('input')!
      expect(input).toBeTruthy()
      await act(async () => {
        input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
        input.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true }),
        )
      })
      expect(onEditInstruction).not.toHaveBeenCalled()
      await act(async () => {
        input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      expect(onEditInstruction).not.toHaveBeenCalled()
      await new Promise((resolve) => setTimeout(resolve, 5))
      await act(async () =>
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
      )
      expect(onEditInstruction).toHaveBeenCalledWith('item', 'Summarize the review')
      expect(host.querySelector('input')).toBeNull()
    } finally {
      await act(async () => root.unmount())
      host.remove()
      window.slidesApi = previousApi
    }
  })
})
