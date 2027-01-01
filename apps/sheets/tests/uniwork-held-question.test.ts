// @vitest-environment jsdom
// A question handed to the Sheets window, through ExcelShell (which owns the preset) and its real
// Mind panel, while the notice does not know yet.
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, describe, vi } from 'vitest'
import { ExcelShell } from '../src/renderer/ExcelShell'
import { resetForTest } from '../src/renderer/capabilities'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import {
  heldQuestionScenarios,
  heldSettle,
} from '../../../packages/ui/tests/helpers/held-question-journey'
import { baseProps } from './helpers/shell-props'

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

describe('a question handed over to Sheets before the notice knows', () => {
  heldQuestionScenarios(async (world) => {
    const api: Record<string, unknown> = {
      getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
      uniworkState: world.uniworkState,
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
    let props: Record<string, unknown> = {
      askUniBindingKey: 'C:\\a.xlsx|l',
      handedDocument: { instance: 'a', path: 'C:\\a.xlsx' },
      aiPreset: null,
    }
    const container = document.body.appendChild(document.createElement('div'))
    const root = createRoot(container)
    const render = (next: Record<string, unknown> = {}) => {
      props = { ...props, ...next }
      return act(async () =>
        root.render(
          createElement(LocaleProvider, {
            initial: 'en',
            children: createElement(ExcelShell, {
              ...baseProps,
              ...props,
              prompt,
              // busy after the first one, as the app is while a turn runs
              onSend: (instruction: string) => {
                if (runs.length > 0) return false
                runs.push(instruction)
                return true
              },
              onPromptChange: (value: string) => {
                prompt = value
                void render()
              },
            } as never),
          }),
        ),
      )
    }
    await render()
    await heldSettle(0)
    return {
      fire: async (text) => {
        await render({ aiPreset: { text, nonce: ++nonce, autoRun: true } })
        await heldSettle()
      },
      openOther: async () => {
        await render({ openingWorkbook: true, handedDocument: {} })
        await render({
          openingWorkbook: false,
          askUniBindingKey: 'C:\\b.xlsx|l',
          handedDocument: { instance: 'b', path: 'C:\\b.xlsx' },
        })
        await heldSettle()
      },
      runs: () => runs,
      box: () => prompt,
      type: async (text) => {
        prompt = text
        await render()
      },
      unmount: () => {
        act(() => root.unmount())
        container.remove()
        Object.assign(window, { desktopApi: undefined })
      },
    }
  })
})
