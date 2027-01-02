// @vitest-environment jsdom
/**
 * FE-W1-02 regression test: PrintDialog renders printer selection, copies,
 * collate, and duplex controls alongside the page-range options and the fork's
 * Save as PDF fallback, passing the selected job options to `window.desktop.print`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { PrintDialog } from '../src/renderer/components/PrintDialog'
import { LocaleProvider, setModuleLang, t } from '../src/renderer/i18n/locale'

setModuleLang('en')

let root: Root
let container: HTMLElement

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  container.remove()
  Object.defineProperty(window, 'desktop', { configurable: true, writable: true, value: undefined })
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

function mountPreviewPages(count = 2): void {
  const preview = document.createElement('div')
  preview.className = 'pagination-preview'
  for (let i = 0; i < count; i++) {
    const page = document.createElement('div')
    page.className = 'pv-page'
    Object.defineProperty(page, 'offsetWidth', { configurable: true, value: 816 })
    Object.defineProperty(page, 'offsetHeight', { configurable: true, value: 1056 })
    preview.appendChild(page)
  }
  document.body.appendChild(preview)
}

async function openDialog(print: () => Promise<{ ok: boolean }>, initialPage = 0) {
  vi.stubGlobal('desktop', { print, listPrinters: async () => [] })
  const onClose = vi.fn()
  act(() => {
    root.render(
      createElement(PrintDialog, {
        initialPage: () => initialPage,
        onClose,
        setStatus: vi.fn(),
        onSavePdf: vi.fn(async () => true),
      }),
    )
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(600)
  })
  return onClose
}

describe('PrintDialog printer, copies, collate, and duplex controls (FE-W1-02)', () => {
  it('populates printers from listPrinters and passes printer/copies/collate/duplex to print()', async () => {
    mountPreviewPages(2)
    const print = vi.fn(async () => ({ ok: true }))
    const listPrinters = vi.fn(async () => [
      { name: 'Office_LaserJet', displayName: 'Office LaserJet', isDefault: true },
    ])
    Object.defineProperty(window, 'desktop', {
      configurable: true,
      writable: true,
      value: {
        print,
        listPrinters,
        onLanguageChanged: () => () => undefined,
      },
    })

    const onClose = vi.fn()
    act(() => {
      root.render(
        createElement(LocaleProvider, {
          initial: 'en',
          children: createElement(PrintDialog, {
            onClose,
            setStatus: vi.fn(),
            onSavePdf: vi.fn(async () => true),
          }),
        }),
      )
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })

    expect(listPrinters).toHaveBeenCalledTimes(1)
    const selects = [
      ...document.querySelectorAll<HTMLSelectElement>('.print-options .print-select'),
    ]
    expect(selects).toHaveLength(2)
    const [printerSelect, duplexSelect] = selects
    expect([...printerSelect.options].map((o) => o.textContent)).toContain('Office LaserJet')

    // Select specific printer, 3 copies, uncheck collate, set duplex to longEdge
    await act(async () => {
      printerSelect.value = 'Office_LaserJet'
      printerSelect.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const copiesInput = document.querySelector<HTMLInputElement>('.print-options .print-copies')!
    expect(copiesInput.disabled).toBe(false)

    await act(async () => {
      duplexSelect.value = 'longEdge'
      duplexSelect.dispatchEvent(new Event('change', { bubbles: true }))
    })

    const printBtn = document.querySelector<HTMLButtonElement>('.modal-actions .primary')!
    await act(async () => {
      printBtn.click()
    })

    expect(print).toHaveBeenCalledWith(
      expect.any(Number),
      {
        deviceName: 'Office_LaserJet',
        copies: 1,
        collate: true,
        duplex: 'longEdge',
      },
      { widthTwips: 12240, heightTwips: 15840 },
    )
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('System print dialog option disables copies/collate/duplex and passes deviceName: null', async () => {
    mountPreviewPages(1)
    const print = vi.fn(async () => ({ ok: true }))
    Object.defineProperty(window, 'desktop', {
      configurable: true,
      writable: true,
      value: {
        print,
        listPrinters: async () => [],
        onLanguageChanged: () => () => undefined,
      },
    })

    act(() => {
      root.render(
        createElement(LocaleProvider, {
          initial: 'en',
          children: createElement(PrintDialog, {
            onClose: vi.fn(),
            setStatus: vi.fn(),
            onSavePdf: vi.fn(async () => true),
          }),
        }),
      )
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })

    const [printerSelect, duplexSelect] = [
      ...document.querySelectorAll<HTMLSelectElement>('.print-options .print-select'),
    ]
    const sysOption = [...printerSelect.options].find(
      (o) => o.textContent === t('appPrintSystemDialog'),
    )!
    await act(async () => {
      printerSelect.value = sysOption.value
      printerSelect.dispatchEvent(new Event('change', { bubbles: true }))
    })

    const copiesInput = document.querySelector<HTMLInputElement>('.print-options .print-copies')!
    expect(copiesInput.disabled).toBe(true)
    expect(duplexSelect.disabled).toBe(true)

    const printBtn = document.querySelector<HTMLButtonElement>('.modal-actions .primary')!
    await act(async () => {
      printBtn.click()
    })

    expect(print).toHaveBeenCalledWith(
      expect.any(Number),
      { deviceName: null },
      { widthTwips: 12240, heightTwips: 15840 },
    )
  })

  it('prints a landscape current page on its own paper and clears the range mask after cancellation', async () => {
    mountPreviewPages(3)
    const sheets = [...document.querySelectorAll<HTMLElement>('.pagination-preview .pv-page')]
    Object.defineProperties(sheets[1], {
      offsetWidth: { value: 1056 },
      offsetHeight: { value: 816 },
    })
    const skipped = () => sheets.map((el) => el.classList.contains('pv-print-skip'))
    const print = vi.fn(async () => {
      expect(skipped()).toEqual([true, false, true])
      return { ok: false }
    })
    const onClose = await openDialog(print, 1)
    act(() => container.querySelectorAll<HTMLInputElement>('input[name="print-range"]')[1].click())
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.modal-actions .primary')!.click()
    })
    expect(print).toHaveBeenCalledExactlyOnceWith(expect.any(Number), expect.any(Object), {
      widthTwips: 15840,
      heightTwips: 12240,
    })
    expect(skipped()).toEqual([false, false, false])
    expect(onClose).not.toHaveBeenCalled()
  })

  it('fits a custom range to the original dimensions of its first selected A4 sheet', async () => {
    mountPreviewPages(3)
    const preview = document.querySelector<HTMLElement>('.pagination-preview')!
    const landscape = preview.children[1] as HTMLElement
    const width = `${16838 / 15}px`
    const height = `${11906 / 15}px`
    landscape.style.setProperty('--page-w', width)
    landscape.style.setProperty('--page-h', height)
    // The same A4 dimensions as serialized by Chromium's CSSOM and integer layout offsets.
    landscape.style.width = '1122.53px'
    landscape.style.height = '793.733px'
    Object.defineProperties(landscape, {
      offsetWidth: { value: 1123 },
      offsetHeight: { value: 794 },
    })
    // the other selected sheet lies the same way: a range of both orientations turns
    // the landscape sheets onto portrait paper instead (print-turn.test.ts)
    Object.defineProperties(preview.children[2] as HTMLElement, {
      offsetWidth: { value: 1056 },
      offsetHeight: { value: 816 },
    })
    const fitSize = () => ['--pv-job-w', '--pv-job-h'].map((k) => preview.style.getPropertyValue(k))
    let sizeDuringPrint: string[] | undefined
    const print = vi.fn(async () => {
      expect(preview.children[0].classList.contains('pv-print-skip')).toBe(true)
      expect(preview.classList.contains('pv-fit-job-paper')).toBe(true)
      sizeDuringPrint = fitSize()
      return { ok: false }
    })
    const onClose = await openDialog(print)
    act(() => container.querySelectorAll<HTMLInputElement>('input[name="print-range"]')[2].click())
    const range = container.querySelector<HTMLInputElement>('.print-range-input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(range, '3,2')
      range.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.modal-actions .primary')!.click()
    })
    expect(print).toHaveBeenCalledExactlyOnceWith(expect.any(Number), expect.any(Object), {
      widthTwips: 1123 * 15,
      heightTwips: 794 * 15,
    })
    expect(sizeDuringPrint).toEqual([width, height])
    expect(fitSize()).toEqual(['', ''])
    expect(preview.classList.contains('pv-fit-job-paper')).toBe(false)
    expect(preview.querySelector('.pv-print-skip')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })
})
