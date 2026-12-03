import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SelectDataDialog } from '../src/renderer/ChartPanels'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import type { ChartVisualState } from '@genoffice/xlsx-gateway/domain/chart-visual'

// This render checks series state; focus trapping is exercised by modal-dialog tests.
vi.mock('../src/renderer/modal-dialog', () => ({ useModalDialog: () => ({}) }))

describe('Select Data secondary axes', () => {
  it('shows explicit primary line and secondary column axes without reassigning them', () => {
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
    const html = renderToStaticMarkup(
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
    const boxes = html.match(/<input[^>]*type="checkbox"[^>]*>/g) ?? []
    expect(boxes).toHaveLength(3)
    expect(boxes.map((box) => box.includes('checked=""'))).toEqual([true, false, true])
  })
})
