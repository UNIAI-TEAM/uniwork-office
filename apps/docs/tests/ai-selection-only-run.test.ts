// "Selection only" stays with the message it was sent with: a queued, retried or continued message
// whose selection is gone is held back, never sent with the whole document instead.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import { defaultAiSettings } from '@genoffice/ai-provider'
import { readyUniworkAi, resetUniworkAi } from '../../../packages/ui/tests/helpers/uniwork-ack'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { keptAiScope } from '../src/renderer/editor/ai-scope-guard'
import { t } from '../src/renderer/i18n/locale'

const harness = vi.hoisted(() => ({
  runs: [] as Array<{ text: string; isolated: boolean }>,
  finish: null as (() => void) | null,
}))
vi.mock('@genoffice/agent-core', async (orig) => {
  const real = (await orig()) as Record<string, unknown>
  class FakeLoop {
    busy = false
    constructor(private opts?: { events?: { onDone?: (r: unknown) => void } }) {}
    async run(text: string, _images?: unknown, options?: { isolated?: boolean }): Promise<void> {
      harness.runs.push({ text, isolated: options?.isolated === true })
      this.busy = true
      harness.finish = () => {
        this.busy = false
        this.opts?.events?.onDone?.({
          text: 'reply',
          cancelled: false,
          turnLimit: false,
          truncated: false,
        })
      }
    }
    cancel(): void {}
    reset(): void {}
    restore(): void {}
  }
  return { ...real, AgentLoop: FakeLoop }
})

import { AiPanel } from '../src/renderer/ai/AiPanel'

const wait = (ms = 0) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })

describe('a Selection only message of the Docs panel', () => {
  let root: Root | null = null
  let container: HTMLElement
  let editor: Editor

  beforeAll(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Element.prototype.scrollTo ??= () => {}
  })
  afterEach(() => {
    act(() => root?.unmount())
    container.remove()
    editor.destroy()
    harness.runs.length = 0
    harness.finish = null
    resetUniworkAi()
  })

  const render = () =>
    act(() =>
      root!.render(
        createElement(AiPanel, { editor, blocks: [], settings: defaultAiSettings(), open: true }),
      ),
    )
  const select = (from: number, to: number) => {
    act(() => void editor.commands.setTextSelection({ from, to }))
    render()
  }
  const enter = (text: string) => {
    const box = container.querySelector<HTMLTextAreaElement>('textarea.ai-input')!
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    act(() => {
      setter.call(box, text)
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  }
  const pill = () => container.querySelector<HTMLButtonElement>('.ai-scope-only-btn')!

  async function mount() {
    readyUniworkAi('local')
    editor = new Editor({
      element: document.createElement('div'),
      extensions: editorExtensions,
      content: {
        type: 'doc',
        content: [
          {
            type: 'docParagraph',
            attrs: { docxIndex: 0 },
            content: [{ type: 'text', text: 'Engineer with ten years of experience.' }],
          },
        ],
      },
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    render()
    await wait()
    select(1, 9)
    act(() => pill().click())
  }

  it('runs on its own, and an ordinary message after it does not', async () => {
    await mount()
    enter('Shorten it')
    await wait()
    expect(harness.runs).toEqual([{ text: 'Shorten it', isolated: true }])
    act(() => harness.finish!())
    await wait()
    act(() => pill().click())
    enter('And now?')
    await wait()
    expect(harness.runs.at(-1)).toEqual({ text: 'And now?', isolated: false })
  })

  it('waits in the queue when its selection is gone, and says so', async () => {
    await mount()
    enter('First')
    await wait()
    enter('Second')
    // the selected words are deleted while the first reply runs
    act(() => void editor.commands.deleteRange({ from: 1, to: 12 }))
    render()
    act(() => harness.finish!())
    await wait(900)
    expect(harness.runs).toHaveLength(1)
    expect(container.querySelector('.ai-queue-strip')).not.toBeNull()
    expect(container.textContent).toContain(t('aiScopeOnlyGone'))
  })

  it('keeps its limit in the queue when the pill is switched off meanwhile', async () => {
    await mount()
    enter('First')
    await wait()
    enter('Second')
    act(() => pill().click())
    act(() => harness.finish!())
    await wait()
    expect(harness.runs.at(-1)).toEqual({ text: 'Second', isolated: true })
  })

  it('goes with what was selected then, not with what is selected now', async () => {
    await mount()
    enter('First')
    await wait()
    enter('Second')
    select(20, 24)
    act(() => harness.finish!())
    await wait()
    expect(harness.runs.at(-1)).toEqual({ text: 'Second', isolated: true })
    expect(keptAiScope(editor, 'none')).toBeNull()
    expect(editor.state.selection.from).toBe(20)
  })
})
