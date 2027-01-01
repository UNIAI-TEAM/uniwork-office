// @vitest-environment jsdom
// The line of handed-over questions: the window puts them in, a panel mounted later takes them.
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { useHandedLine, useHandedQuestion, type HandedQuestions } from '../src/use-handed-question'

beforeAll(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterAll(() => vi.unstubAllGlobals())

interface Preset {
  readonly text: string
  readonly nonce: number
}

const notice = {
  known: true,
  disclosure: {
    ackKey: { account: '', org: '' },
    variant: 'local' as const,
    orgName: undefined,
    waiting: false,
  },
}

function mountWindow() {
  const taken: string[] = []
  let hand: (preset: Preset | null) => void
  function Panel(props: { preset: Preset | null; line: { current: HandedQuestions<Preset> } }) {
    useHandedQuestion({
      question: props.preset,
      store: props.line,
      notice,
      take: (preset) => taken.push(preset.text),
    })
    return null
  }
  function Window({ panel }: { panel: boolean }) {
    const [preset, setPreset, line] = useHandedLine<Preset>()
    hand = setPreset
    return panel ? createElement(Panel, { preset, line }) : null
  }
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const show = (panel: boolean) => act(async () => root.render(createElement(Window, { panel })))
  return {
    taken,
    show,
    hand: (preset: Preset | null) => act(async () => hand(preset)),
    unmount: () => {
      act(() => root.unmount())
      container.remove()
    },
  }
}

describe('the line of handed-over questions', () => {
  it('keeps both of two handed over before the panel is there', async () => {
    const shown = mountWindow()
    await shown.show(false)
    await shown.hand({ text: 'one', nonce: 1 })
    await shown.hand({ text: 'two', nonce: 2 })
    await shown.show(true)
    expect(shown.taken).toEqual(['one', 'two'])
    shown.unmount()
  })

  it('does not take a number that starts again for the old one', async () => {
    const shown = mountWindow()
    await shown.show(true)
    await shown.hand({ text: 'one', nonce: 1 })
    await shown.hand(null)
    await shown.hand({ text: 'two', nonce: 1 })
    expect(shown.taken).toEqual(['one', 'two'])
    shown.unmount()
  })

  it('takes each only once when the panel is mounted again', async () => {
    const shown = mountWindow()
    await shown.show(true)
    await shown.hand({ text: 'one', nonce: 1 })
    await shown.show(false)
    await shown.show(true)
    expect(shown.taken).toEqual(['one'])
    shown.unmount()
  })

  it('empties with the preset', async () => {
    const shown = mountWindow()
    await shown.show(false)
    await shown.hand({ text: 'one', nonce: 1 })
    await shown.hand(null)
    await shown.show(true)
    expect(shown.taken).toEqual([])
    shown.unmount()
  })
})
