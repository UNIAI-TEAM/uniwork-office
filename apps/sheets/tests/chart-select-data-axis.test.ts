// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { SelectDataDialog } from '../src/renderer/ChartPanels'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import type { ChartVisualState } from '@genoffice/xlsx-gateway/domain/chart-visual'

// This test checks series state; focus trapping is exercised by modal-dialog tests.
vi.mock('../src/renderer/modal-dialog', () => ({ useModalDialog: () => ({}) }))

describe('Select Data secondary axes', () => {
  it('shows explicit primary line and secondary column axes without reassigning them', async () => {
    const chart: ChartVisualState = {
      title: 'Weekly sales',
      chartTypes: ['barChart', 'lineChart'],
      secondaryYAxis: { min: 0, majorGridlines: false, hidden: false, reversed: false },
      series: [
        {
          name: 'Revenue',
          categories: ['Week 1'],
          values: [10],
          plot: 'barChart',
          secondaryAxis: true,
        },
        {
          name: 'Target',
          categories: ['Week 1'],
          values: [20],
          plot: 'lineChart',
          secondaryAxis: false,
        },
        { name: 'Forecast', categories: ['Week 1'], values: [30], plot: 'lineChart' },
      ],
    }
    ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal('desktopApi', { onLanguageChanged: () => () => {} })
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () => {
      root.render(
        createElement(LocaleProvider, {
          initial: 'en',
          children: createElement(SelectDataDialog, {
            chart,
            supported: true,
            onApply: () => {},
            onClose: () => {},
          }),
        }),
      )
    })
    // the dialog edits one series at a time: pick each and read its box
    const checked: boolean[] = []
    for (const name of ['Revenue', 'Target', 'Forecast']) {
      const pick = [...container.querySelectorAll('button')].find((b) => b.textContent === name)!
      await act(async () => pick.click())
      checked.push(container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked)
    }
    expect(checked).toEqual([true, false, true])
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })
})
