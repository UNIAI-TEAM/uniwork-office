/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest'
import { ownRowHeight } from '../src/renderer/editor/table-row-drag'

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!

describe('ownRowHeight', () => {
  afterEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight)
  })

  function splitRow(): HTMLTableRowElement {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.tagName === 'TR') return 350
        return this.classList.contains('page-gap-inline') ? Number(this.dataset.h) : 0
      },
    })
    const table = document.createElement('table')
    table.innerHTML =
      '<tr><td><p>a</p><div class="page-gap-inline" data-h="180"></div><p>b</p></td>' +
      '<td><div class="page-gap-inline" data-h="200"></div></td></tr>'
    return table.rows[0]!
  }

  it('leaves out the page gap of a row split over two pages', () => {
    // cells stand side by side: the tallest gap is the row's, not the sum
    expect(ownRowHeight(splitRow())).toBe(150)
  })

  it('counts the gaps of a nested row split beside each other once', () => {
    splitRow()
    const table = document.createElement('table')
    table.innerHTML =
      '<tr><td><table><tr>' +
      '<td><div class="page-gap-inline" data-h="150" data-gap-key="k"></div></td>' +
      '<td><div class="page-gap-inline" data-h="150" data-gap-key="k"></div></td>' +
      '</tr></table></td></tr>'
    // the mocked row is 350 tall: one 150 gap, not two
    expect(ownRowHeight(table.rows[0]!)).toBe(200)
  })

  it('leaves out the fill under the last fragment of a split row', () => {
    const tr = splitRow()
    tr.dataset.splitExtra = '40.5'
    expect(ownRowHeight(tr)).toBe(109.5)
  })
})
