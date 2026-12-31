/**
 * @vitest-environment jsdom
 *
 * UNI-3045: Shift-click ranges and Esc in the Documents table, as the web's
 * documents/doclist/selection.ts and bulk-selection.test.tsx.
 */
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../src/renderer/src/locale'
import { DocList, type DocListProps } from '../src/renderer/src/doclist/DocList'
import { useDocListSort } from '../src/renderer/src/doclist/use-doc-list-sort'
import type { DocListScreen } from '../src/renderer/src/doclist/columns'
import { writeCollapsedGroups } from '../src/renderer/src/doclist/persist'
import type {
  DocumentsHomeDoc,
  DocumentsHomeTableRow,
} from '../src/renderer/src/uniwork-home/documents-home-model'

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

const NOW = new Date(2026, 9, 21, 12, 0, 0)

/** `day` days before now: the rows' own order under the default sort is a, b, c, … */
const rowOf = (id: string, day: number): DocumentsHomeTableRow => {
  const at = new Date(2026, 9, 21 - day, 9, 0, 0).toISOString()
  const doc: DocumentsHomeDoc = {
    id,
    workspaceId: 'ws-1',
    title: `${id}.docx`,
    format: 'docx',
    kind: 'file',
    parentId: null,
    updatedAt: at,
    lastActivity: { kind: 'edited', at },
  }
  return { type: 'doc', id, doc }
}

describe('DocList: a Shift-click takes a range', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    vi.useRealTimers()
  })

  function Harness(props: {
    screen: DocListScreen
    rows: readonly DocumentsHomeTableRow[]
    extra?: Partial<DocListProps>
  }) {
    const [sort, setSort] = useDocListSort(props.screen)
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
    return createElement(DocList, {
      screen: props.screen,
      rows: props.rows,
      sort,
      onSortChange: setSort,
      selected,
      onSelectedChange: setSelected,
      label: 'Tài liệu',
      openMenuId: null,
      onOpenMenuChange: () => {},
      menuFor: () => [],
      onOpen: () => {},
      ...props.extra,
    })
  }

  const render = async (
    rows: readonly DocumentsHomeTableRow[],
    screen: DocListScreen = 'workspace',
    extra?: Partial<DocListProps>,
  ) => {
    await act(async () => {
      root.render(
        createElement(
          LocaleProvider,
          { initial: 'vi' },
          createElement(Harness, { screen, rows, extra }),
        ),
      )
    })
  }

  const box = (id: string) =>
    host.querySelector<HTMLInputElement>(`.dh-doc-row[data-doc-id="${id}"] input[type="checkbox"]`)!
  const allBox = () => host.querySelector<HTMLInputElement>('.dh-doc-head input[type="checkbox"]')!
  const ticked = () =>
    [...host.querySelectorAll<HTMLElement>('.dh-doc-row')]
      .filter((row) => row.querySelector<HTMLInputElement>('input')?.checked)
      .map((row) => row.dataset.docId)
  const click = async (el: HTMLElement, shiftKey = false) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey }))
    })
  }
  const five = ['a', 'b', 'c', 'd', 'e'].map((id, i) => rowOf(id, i))

  it('takes every row from the last ticked one, in the order on screen', async () => {
    // handed in out of order: the range follows the table, not the array
    await render([five[3]!, five[0]!, five[4]!, five[2]!, five[1]!])
    await click(box('b'))
    await click(box('d'), true)
    expect(ticked()).toEqual(['b', 'c', 'd'])
  })

  it('ranges backwards and unticks the range when the clicked box was ticked', async () => {
    await render(five)
    await click(box('a'))
    await click(box('e'), true)
    expect(ticked()).toEqual(['a', 'b', 'c', 'd', 'e'])
    await click(box('b'), true)
    expect(ticked()).toEqual(['a'])
  })

  it('ranges from a box that was just unticked', async () => {
    await render(five)
    await click(box('b'))
    await click(box('b'))
    await click(box('d'), true)
    expect(ticked()).toEqual(['b', 'c', 'd'])
  })

  it('ticks one row when there is nothing to range from', async () => {
    await render(five)
    await click(box('c'), true)
    expect(ticked()).toEqual(['c'])
  })

  it('the header box leaves nothing to range from', async () => {
    await render(five)
    await click(box('a'))
    await click(allBox())
    await click(allBox())
    await click(box('d'), true)
    expect(ticked()).toEqual(['d'])
  })

  it('reaches rows that arrived with the next page', async () => {
    await render(five.slice(0, 2), 'workspace', { moreToLoad: true })
    await click(box('a'))
    await render(five, 'workspace', { moreToLoad: false })
    await click(box('d'), true)
    expect(ticked()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('does not span the rows of a closed group', async () => {
    writeCollapsedGroups('recent', ['this_week'])
    // today, this week (closed), earlier
    await render([rowOf('a', 0), rowOf('b', 2), rowOf('c', 40)], 'recent')
    expect(box('b')).toBeNull()
    await click(box('a'))
    await click(box('c'), true)
    expect(ticked()).toEqual(['a', 'c'])
    // open again: the hidden row was never ticked
    await click(host.querySelector<HTMLElement>('[data-group="this_week"] button')!)
    expect(box('b').checked).toBe(false)
  })

  it('leaves out a row that carries no box', async () => {
    await render(five, 'workspace', { selectableFor: (d) => d.id !== 'b' })
    await click(box('a'))
    await click(box('c'), true)
    expect(ticked()).toEqual(['a', 'c'])
  })

  it('Esc on a row clears the selection and what a range starts from', async () => {
    await render(five)
    await click(box('a'))
    await act(async () => {
      box('a').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(ticked()).toEqual([])
    await click(box('c'), true)
    expect(ticked()).toEqual(['c'])
  })
})
