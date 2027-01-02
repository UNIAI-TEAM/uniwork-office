// @vitest-environment jsdom
/** Grouped tabs are of the workbook they were grouped in. */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'

import { SheetTabContextMenu } from '../src/renderer/SheetTabContextMenu'
import { t } from '../src/renderer/i18n/locale'

let root: Root

beforeAll(() => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
})

/** Three tabs with the ids every file gives its first sheets. */
async function tabBar() {
  const ids = ['sheet-1', 'sheet-2', 'sheet-3']
  const tabs = ids.map((id) => `<div data-u-comp="slide-tab-item" data-id="${id}">${id}</div>`)
  document.body.innerHTML = `<div id="univer-container"><div data-u-comp="slide-tab-bar">${tabs.join('')}</div></div>`
  const remove = vi.fn(async () => true)
  let active = 'sheet-1'
  const actions = {
    listSheets: () =>
      ids.map((id) => ({ id, name: id, hidden: false, veryHidden: false, tabColor: null })),
    activeSheetId: () => active,
    activate: async (id: string) => void (active = id),
    remove,
  }
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const show = (workbook: number) =>
    act(async () =>
      root.render(
        createElement(SheetTabContextMenu, {
          workbook,
          actions: actions as never,
          getSheetProtected: () => false,
          getWorkbookLocked: () => false,
          onProtectSheet: () => {},
        }),
      ),
    )
  const press = (id: string, type: string, init: MouseEventInit = {}) =>
    act(async () => {
      const tab = document.querySelector(`[data-id="${id}"]`)!
      tab.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }))
    })
  return {
    show,
    remove,
    group: (id: string) => press(id, 'pointerdown', { ctrlKey: true, metaKey: true }),
    grouped: () => document.querySelectorAll('[data-grouped]').length,
    deleteAt: async (id: string) => {
      await press(id, 'contextmenu')
      const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      await act(async () =>
        items.find((item) => item.textContent === t('dlgSheetTabDelete'))!.click(),
      )
    },
  }
}

it('a command goes to the whole group while its workbook is open', async () => {
  const bar = await tabBar()
  await bar.show(1)
  await bar.group('sheet-2')
  await bar.show(1)
  expect(bar.grouped()).toBe(2)
  await bar.deleteAt('sheet-2')
  expect(bar.remove).toHaveBeenCalledWith(['sheet-1', 'sheet-2'])
})

it('the tabs at the same places of another workbook are not grouped', async () => {
  const bar = await tabBar()
  await bar.show(1)
  await bar.group('sheet-2')
  await bar.show(2)
  expect(bar.grouped()).toBe(0)
  await bar.deleteAt('sheet-2')
  expect(bar.remove).toHaveBeenCalledWith(['sheet-2'])
})
