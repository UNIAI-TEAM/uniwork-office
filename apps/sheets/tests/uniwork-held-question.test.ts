// @vitest-environment jsdom
// A question handed to the Sheets window: the line the window keeps (`useHandedLine`, as App does),
// ExcelShell and its real Mind panel, while the notice does not know yet.
import { act, createElement, useState, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createUniworkSendGate, useHandedLine } from '@genoffice/ui'
import { ExcelShell } from '../src/renderer/ExcelShell'
import { resetForTest } from '../src/renderer/capabilities'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import {
  heldQuestionScenarios,
  heldSettle,
  heldWorld,
  typeInto,
} from '../../../packages/ui/tests/helpers/held-question-journey'
import { baseProps } from './helpers/shell-props'

// one test opens the whole window several times: 20 seconds were too few on a busy machine
vi.setConfig({ testTimeout: 90_000 })

beforeAll(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Element.prototype.scrollTo ??= () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})
afterAll(() => vi.unstubAllGlobals())

type Preset = NonNullable<ComponentProps<typeof ExcelShell>['aiPreset']>

const DOC_A = { instance: 'a', path: 'C:\\a.xlsx' }

async function mountSheets(world: ReturnType<typeof heldWorld>) {
  let bindingReads = 0
  const api: Record<string, unknown> = {
    getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
    uniworkState: () => {
      bindingReads++
      return world.uniworkState()
    },
  }
  Object.assign(window, {
    desktopApi: new Proxy(api, {
      get: (known, name: string) =>
        name === 'capabilities'
          ? undefined
          : (known[name] ?? (/^on[A-Z]/.test(name) ? () => () => {} : async () => undefined)),
    }),
  })
  resetForTest()
  const runs: string[] = []
  let prompt = ''
  let nonce = 0
  let hand: (preset: Preset | null) => void
  let props: Record<string, unknown> = {
    askUniBindingKey: 'C:\\a.xlsx|l',
    handedDocument: DOC_A,
  }
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  function Window(shown: Record<string, unknown>) {
    const [aiPreset, setAiPreset, handed] = useHandedLine<Preset>()
    hand = setAiPreset
    // the panel writes the box from inside an effect: a state of this window, never a second act
    const [, redraw] = useState(0)
    return createElement(ExcelShell, {
      ...shown,
      aiPreset,
      handed,
      prompt,
      onPromptChange: (value: string) => {
        prompt = value
        redraw((n) => n + 1)
      },
    } as never)
  }
  const render = (next: Record<string, unknown> = {}) => {
    props = { ...props, ...next }
    return act(async () =>
      root.render(
        createElement(LocaleProvider, {
          initial: 'en',
          children: createElement(Window, {
            ...baseProps,
            ...props,
            // busy after the first one, as the app is while a turn runs
            onSend: (instruction: string) => {
              if (runs.length > 0) return false
              runs.push(instruction)
              return true
            },
          } as never),
        }),
      ),
    )
  }
  await render()
  await heldSettle(0)
  const preset = (text: string): Preset => ({ text, nonce: ++nonce, autoRun: true })
  return {
    render,
    bindingReads: () => bindingReads,
    /** hands over without waiting for what follows */
    hand: (text: string) => act(async () => hand(preset(text))),
    fire: async (text: string) => {
      await act(async () => hand(preset(text)))
      await heldSettle()
    },
    fireTogether: async (first: string, second: string) => {
      await act(async () => {
        hand(preset(first))
        hand(preset(second))
      })
      await heldSettle()
    },
    openOther: async () => {
      // the window still shows A while B is opening
      await render({ openingWorkbook: true })
      await render({
        openingWorkbook: false,
        askUniBindingKey: 'C:\\b.xlsx|l',
        handedDocument: { instance: 'b', path: 'C:\\b.xlsx' },
      })
      await heldSettle()
    },
    runs: () => runs,
    box: () => prompt,
    type: async (text: string) => {
      prompt = text
      await render()
    },
    unmount: () => {
      act(() => root.unmount())
      container.remove()
      Object.assign(window, { desktopApi: undefined })
    },
  }
}

describe('a question handed over to Sheets before the notice knows', () => {
  heldQuestionScenarios(mountSheets, { startsRuns: false })

  async function known(
    scenario: (sheets: Awaited<ReturnType<typeof mountSheets>>) => Promise<void>,
  ) {
    const world = heldWorld()
    world.confirm()
    const sheets = await mountSheets(world)
    try {
      await world.answer()
      await scenario(sheets)
    } finally {
      sheets.unmount()
      world.dispose()
    }
  }

  it('reads what the open file is once, for the window and its panel', () =>
    known(async (sheets) => {
      expect(sheets.bindingReads()).toBe(1)
    }))

  it('waits out a file dialog that is cancelled', () =>
    known(async (sheets) => {
      await sheets.hand('question one')
      await sheets.render({ openingWorkbook: true })
      await heldSettle()
      expect(sheets.runs()).toEqual([])
      await sheets.render({ openingWorkbook: false })
      await heldSettle()
      expect(sheets.runs()).toEqual(['question one'])
    }))

  it('tells the window’s gate what a permission is for', () =>
    known(async (sheets) => {
      const sendGate = createUniworkSendGate()
      await sheets.render({ sendGate })
      const permit = sendGate.permit()
      expect(permit()).toBe('same')
      await sheets.render({
        askUniBindingKey: 'C:\\b.xlsx|l',
        handedDocument: { instance: 'b', path: 'C:\\b.xlsx' },
      })
      await heldSettle()
      expect(permit()).toBe('changed')
    }))

  it.each([
    ['goes', [], ''],
    ['is refused, and waits below the draft', ['asked before'], 'my draft\n\nwhat is this'],
  ])('a question of the small box at the selection %s', (_case, before, box) =>
    known(async (sheets) => {
      for (const text of before) await sheets.fire(text)
      if (box) await sheets.type('my draft')
      const onAiSelectionAskDismiss = vi.fn()
      await sheets.render({
        aiScopeRange: 'A1:B2',
        aiSelectionAskAnchor: {
          pointer: { x: 10, y: 10 },
          bounds: { left: 0, top: 0, right: 500, bottom: 500 },
        },
        onAiSelectionAskDismiss,
      })
      await act(async () =>
        document.querySelector<HTMLButtonElement>('button.ai-ask-trigger')!.click(),
      )
      await typeInto(document.querySelector<HTMLInputElement>('.ai-ask-pop-input')!, 'what is this')
      await act(async () =>
        document.querySelector<HTMLButtonElement>('button.ai-ask-confirm')!.click(),
      )
      expect(sheets.runs()).toEqual(before.length > 0 ? before : ['what is this'])
      expect(sheets.box()).toBe(box)
      expect(onAiSelectionAskDismiss).toHaveBeenCalledTimes(1)
    }),
  )

  it('discards one when the file changes before the panel took it', () =>
    known(async (sheets) => {
      await sheets.hand('question one')
      await sheets.render({
        askUniBindingKey: 'C:\\b.xlsx|l',
        handedDocument: { instance: 'b', path: 'C:\\b.xlsx' },
      })
      await heldSettle()
      expect(sheets.runs()).toEqual([])
      expect(sheets.box()).toBe('')
    }))
})
