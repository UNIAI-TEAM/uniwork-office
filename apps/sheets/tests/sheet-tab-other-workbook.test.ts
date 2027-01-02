/** What is chosen for a sheet tab is done to that sheet, or not at all. */
import { beforeEach, describe, expect, it } from 'vitest'
import { createSheetTabActions } from '../src/renderer/sheet-tab-actions'
import { t } from '../src/renderer/i18n/locale'

type World = ReturnType<typeof windowWith>
type Sheet = { id: string; name: string; hidden?: boolean; color?: string }

/** The window with workbook A; `show` puts another grid in its place, as an opening and a save do. */
function windowWith(sheets: Sheet[]) {
  let open = { unit: 'A', sheets: [...sheets] }
  let turn = 0
  let answer = (_yes: boolean): void => {}
  const said: string[] = []
  const ran: Record<string, string>[] = []
  let after = (): void => {}
  const at = (id: string): Sheet | undefined => open.sheets.find((sheet) => sheet.id === id)
  const commands: Record<string, (params: Record<string, string>) => void> = {
    'sheet.command.remove-sheet': ({ subUnitId }) => {
      open.sheets = open.sheets.filter((sheet) => sheet.id !== subUnitId)
    },
    'sheet.command.copy-sheet': ({ subUnitId }) => {
      const from = at(subUnitId!)
      if (from) open.sheets.push({ id: `copy-of-${from.id}`, name: `${from.name} (Copy)` })
    },
    'sheet.command.insert-sheet': () => void open.sheets.push({ id: 'added', name: 'Added' }),
    'sheet.command.set-worksheet-hidden': ({ subUnitId }) => void (at(subUnitId!)!.hidden = true),
    'sheet.command.set-worksheet-show': ({ subUnitId }) => void (at(subUnitId!)!.hidden = false),
    'sheet.command.set-tab-color': ({ subUnitId, value }) => void (at(subUnitId!)!.color = value!),
  }
  const runtime = {
    univer: {
      __getInjector: () => ({
        get: () => ({ confirm: () => new Promise<boolean>((resolve) => (answer = resolve)) }),
      }),
    },
    univerAPI: {
      getActiveWorkbook: () => ({
        getId: () => open.unit,
        getSheets: () =>
          open.sheets.map((sheet) => ({
            getSheetId: () => sheet.id,
            getSheetName: () => sheet.name,
            isSheetHidden: () => sheet.hidden === true,
            getTabColor: () => sheet.color ?? '',
          })),
      }),
      executeCommand: async (id: string, params: Record<string, string>) => {
        if (params.subUnitId !== undefined && !at(params.subUnitId)) return false
        commands[id]?.(params)
        ran.push(params)
        after()
        return true
      },
    },
  }
  const actions = createSheetTabActions({
    univerRef: { current: runtime as never },
    // what the file had when it was opened: a sheet added since has an id of its own
    lazyWorkbookRef: {
      current: { file: { sheets: sheets.filter(({ id }) => !id.startsWith('tmp')) } },
    } as never,
    workbookLeft: () => {
      const then = turn
      return () => turn !== then
    },
    notify: (message) => said.push(message),
  })
  return {
    actions,
    said,
    ran,
    afterCommand: (next: () => void) => void (after = next),
    sheets: () => open.sheets,
    names: () => open.sheets.map((sheet) => sheet.name).join(', '),
    confirm: () => answer(true),
    show: (unit: string, next: Sheet[], otherWorkbook: boolean) => {
      open = { unit, sheets: [...next] }
      if (otherWorkbook) turn++
    },
  }
}

const A = [
  { id: 'sheet-1', name: 'A1' },
  { id: 'sheet-2', name: 'A2' },
]
const B = [
  { id: 'sheet-1', name: 'B1' },
  { id: 'sheet-2', name: 'B2' },
]

describe('another workbook is opened under the menu or its question', () => {
  let w: ReturnType<typeof windowWith>
  beforeEach(() => {
    w = windowWith(A)
    w.actions.listSheets() // the menu opens
  })
  const untouched = (): void => {
    expect(w.sheets()).toEqual(B)
    expect(w.said).toEqual([t('appOtherWorkbookNow')])
  }

  it('a deletion confirmed then deletes no sheet of it', async () => {
    const removed = w.actions.remove(['sheet-1'])
    w.show('B', B, true)
    w.confirm()
    expect(await removed).toBe(false)
    untouched()
  })

  it.each([
    ['a copy', () => w.actions.moveOrCopy(['sheet-1'], null, true)],
    ['an insertion', () => w.actions.insertBefore('sheet-2')],
    ['a hiding', () => w.actions.hide(['sheet-1'])],
    ['a showing', () => w.actions.show(['sheet-1'])],
    ['a colour', () => w.actions.setTabColor(['sheet-1'], '#FF0000')],
  ])('%s does nothing to it', async (_name, act) => {
    w.show('B', B, true)
    await act()
    untouched()
  })
})

describe('another workbook is opened between two sheets of a group', () => {
  const three = [...A, { id: 'sheet-3', name: 'A3' }]
  const ids = A.map((sheet) => sheet.id)

  it.each([
    ['a deletion', (w: World) => w.actions.remove(ids)],
    ['a copy', (w: World) => w.actions.moveOrCopy(ids, null, true)],
    ['a move', (w: World) => w.actions.moveOrCopy(ids, null, false)],
    ['a hiding', (w: World) => w.actions.hide(ids)],
    ['a showing', (w: World) => w.actions.show(ids)],
    ['a colour', (w: World) => w.actions.setTabColor(ids, '#FF0000')],
  ])('%s stops there', async (_name, act) => {
    const w = windowWith(three)
    w.actions.listSheets()
    w.afterCommand(() => w.show('B', B, true))
    const done = act(w)
    w.confirm()
    await done
    expect(w.sheets()).toEqual(B)
    expect(w.ran).toHaveLength(1)
    expect(w.ran[0]).toMatchObject({ unitId: 'A' })
    expect(w.said).toEqual([t('appOtherWorkbookNow')])
  })
})

it.each([
  ['', 'A'],
  [' after a save', 'A-saved'],
])('another sheet that took the name of a deleted one is not deleted%s', async (_when, unit) => {
  const w = windowWith(A)
  w.actions.listSheets()
  const removed = w.actions.remove(['sheet-1'])
  w.show(
    unit,
    [
      { id: 'sheet-2', name: 'A1' },
      { id: 'sheet-3', name: 'A3' },
    ],
    false,
  )
  w.confirm()
  expect(await removed).toBe(false)
  expect(w.names()).toBe('A1, A3')
})

it('a sheet of the file that got the name of an added one by a save is not deleted for it', async () => {
  const w = windowWith([
    { id: 'tmp-new', name: 'A1' },
    { id: 'sheet-2', name: 'A2' },
    { id: 'sheet-3', name: 'A3' },
  ])
  w.actions.listSheets()
  const removed = w.actions.remove(['tmp-new'])
  const saved = [
    { id: 'sheet-2', name: 'A1' },
    { id: 'sheet-3', name: 'A3' },
  ]
  w.show('A-saved', saved, false)
  w.confirm()
  expect(await removed).toBe(false)
  expect(w.sheets()).toEqual(saved)
})

describe('a save puts the same workbook into a new grid meanwhile', () => {
  const added = [...A, { id: 'tmp-new', name: 'New' }]
  const written = [...A, { id: 'sheet-3', name: 'New' }]

  it.each([
    ['written as it was', 'New'],
    ['renamed before the save', 'Renamed'],
    ['or another that Mind put in its place', 'Report'],
  ])('an added sheet whose id is gone is not deleted: %s', async (_how, name) => {
    const w = windowWith(added)
    w.actions.listSheets()
    const removed = w.actions.remove(['tmp-new'])
    const saved = [...A, { id: 'sheet-3', name }]
    w.show('A-saved', saved, false)
    w.confirm()
    expect(await removed).toBe(false)
    expect(w.sheets()).toEqual(saved)
    expect(w.said).toEqual([])
  })

  it('a sheet that kept its id is deleted, without the added one of its group', async () => {
    const w = windowWith(added)
    w.actions.listSheets()
    const removed = w.actions.remove(['tmp-new', 'sheet-1'])
    w.show('A-saved', written, false)
    w.confirm()
    expect(await removed).toBe(true)
    expect(w.names()).toBe('A2, New')
  })

  it('an added sheet can still be renamed', async () => {
    const w = windowWith(added)
    w.actions.listSheets()
    w.show('A-saved', written, false)
    w.actions.rename('tmp-new')
    await Promise.resolve()
    expect(w.ran).toEqual([{ unitId: 'A-saved', subUnitId: 'sheet-3' }])
  })

  it.each([
    ['as they were', 'A1', 'A2'],
    ['with the name of the one on the other', 'renamed', 'A1'],
  ])('of two added sheets, %s, none is deleted', async (_how, first, second) => {
    const w = windowWith([
      { id: 'sheet-3', name: 'A3' },
      { id: 'tmp-new', name: 'A1' },
      { id: 'tmp-2', name: 'A2' },
    ])
    w.actions.listSheets()
    const removed = w.actions.remove(['tmp-new'])
    const saved = [
      { id: 'sheet-3', name: 'A3' },
      { id: 'sheet-4', name: first },
      { id: 'sheet-5', name: second },
    ]
    w.show('A-saved', saved, false)
    w.confirm()
    expect(await removed).toBe(false)
    expect(w.sheets()).toEqual(saved)
  })

  it('nor is one when another was added while the question was open', async () => {
    const w = windowWith(added)
    w.actions.listSheets()
    const removed = w.actions.remove(['tmp-new'])
    const saved = [...written, { id: 'sheet-4', name: 'Later' }]
    w.show('A-saved', saved, false)
    w.confirm()
    expect(await removed).toBe(false)
    expect(w.sheets()).toEqual(saved)
  })

  it('an added sheet is copied with its group', async () => {
    const w = windowWith(added)
    w.actions.listSheets()
    w.show('A-saved', written, false)
    await w.actions.moveOrCopy(['sheet-1', 'tmp-new'], null, true)
    expect(w.names()).toBe('A1, A2, New, A1 (Copy), New (Copy)')
  })

  it('and copied', async () => {
    const w = windowWith(added)
    w.actions.listSheets()
    w.show('A-saved', written, false)
    await w.actions.moveOrCopy(['tmp-new'], null, true)
    expect(w.names()).toBe('A1, A2, New, New (Copy)')
  })
})
