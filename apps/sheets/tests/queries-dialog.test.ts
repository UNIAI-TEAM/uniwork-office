// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { QueriesDialog } from '../src/renderer/QueriesDialog'
import type { WorkbookQueriesResult } from '../src/shared/desktop-api'

let root: Root | null = null
let container: HTMLDivElement | null = null

beforeAll(() => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  container?.remove()
  root = null
  container = null
  document.body.innerHTML = ''
})

async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(element)
    await Promise.resolve()
  })
  return container
}

type Query = WorkbookQueriesResult[number]

const loaded = (name: string, kind: Query['kind'], refreshId?: string): Query => ({
  name,
  kind,
  source: 'https://example.com/data',
  ...(refreshId ? { refreshId } : {}),
  destination: {
    sheet: 'Sheet1',
    hasTable: false,
    range: 'A1:C13',
    headerRows: 1,
    totalsRows: 0,
    rows: 12,
  },
})

async function open(queries: WorkbookQueriesResult, { canRefresh = true } = {}) {
  const refresh = vi.fn(async (query: Query) => `refreshed ${query.name}`)
  const onClose = vi.fn()
  const container = await mount(
    createElement(QueriesDialog, {
      load: async () => queries,
      onGo: () => null,
      refresh: canRefresh ? refresh : undefined,
      onClose,
    }),
  )
  // a row is its Go To button, followed by the Refresh button where it has one
  const refreshButtons = () => [
    ...container.querySelectorAll<HTMLButtonElement>('li > button + button'),
  ]
  // the role="status" line is the refresh outcome, not the note
  const notes = () => container.querySelectorAll('p.dialog-note:not(.dialog-error):not([role])')
  return { container, refreshButtons, notes, refresh, onClose }
}

describe('QueriesDialog', () => {
  it('ends a query the app can refresh with a Refresh button that runs it and reports the outcome', async () => {
    const query = loaded('Prices', 'web', 'c1')
    const { container, refreshButtons, refresh, onClose } = await open([query])
    const buttons = refreshButtons()
    expect(buttons).toHaveLength(1)
    await act(async () => buttons[0]!.click())
    expect(refresh).toHaveBeenCalledWith(query)
    expect(container.querySelector('[role="status"]')?.textContent).toBe('refreshed Prices')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('gives the other queries no button and notes that they stay for Excel', async () => {
    const { refreshButtons, notes } = await open([
      loaded('Prices', 'web', 'c1'),
      loaded('Mashup', 'powerQuery'),
    ])
    expect(refreshButtons()).toHaveLength(1)
    expect(notes()).toHaveLength(1)
  })

  it('drops the note once every query can refresh here', async () => {
    const { notes } = await open([loaded('Prices', 'web', 'c1')])
    expect(notes()).toHaveLength(0)
  })

  it('offers Refresh only on a row that has a destination', async () => {
    const connectionOnly: Query = {
      name: 'Orphan',
      kind: 'web',
      source: 'https://example.com/x',
      refreshId: 'c2',
    }
    const { refreshButtons, notes } = await open([connectionOnly])
    expect(refreshButtons()).toEqual([])
    expect(notes()).toHaveLength(1)
  })

  it('notes the queries of a workbook that cannot refresh at all', async () => {
    const { refreshButtons, notes } = await open([loaded('Prices', 'web', 'c1')], {
      canRefresh: false,
    })
    expect(refreshButtons()).toEqual([])
    expect(notes()).toHaveLength(1)
  })
})
