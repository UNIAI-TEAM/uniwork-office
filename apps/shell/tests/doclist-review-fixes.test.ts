/**
 * @vitest-environment jsdom
 *
 * UNI-3045: the findings of the first review of the Documents home.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UniworkResult, UniworkWorkspaceRef } from '../src/shared/home-api'
import { LocaleProvider } from '../src/renderer/src/locale'
import { DocumentsHome } from '../src/renderer/src/uniwork-home/DocumentsHome'
import type {
  DocumentsHomeDoc,
  DocumentsHomeSubViewId,
} from '../src/renderer/src/uniwork-home/documents-home-model'

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

const ok = <T>(value: T): UniworkResult<T> => ({ ok: true, value })

const workspaces: UniworkWorkspaceRef[] = [{ id: 'ws-1', name: 'Công ty', slug: 'uniwork' }]

let host: HTMLDivElement
let sidebarSlot: HTMLDivElement
let root: Root
let api: Record<string, ReturnType<typeof vi.fn>>

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

const page = (documents: DocumentsHomeDoc[] = []) => ok({ documents, nextCursor: null })

const baseApi = (): Record<string, ReturnType<typeof vi.fn>> => ({
  uniworkFolderTree: vi.fn(async () => ok([])),
  uniworkListChildren: vi.fn(async () => ok({ items: [], nextCursor: null })),
  uniworkListDocuments: vi.fn(async () => page()),
  uniworkListFavorites: vi.fn(async () => page()),
  uniworkListSharedWithMe: vi.fn(async () => page()),
  uniworkListSharedByMe: vi.fn(async () => page()),
  uniworkListTrash: vi.fn(async () => page()),
  uniworkListShelved: vi.fn(async () => page()),
  uniworkListSources: vi.fn(async () => ok({ items: [], nextCursor: null })),
  uniworkSearchDocuments: vi.fn(async () => ok({ items: [], nextCursor: null })),
  onUniworkTreeChanged: vi.fn(() => () => {}),
  onUniworkDocRenamed: vi.fn(() => () => {}),
  onUniworkUploadProgress: vi.fn(() => () => {}),
})

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('genoffice.lang', 'vi')
  document.documentElement.lang = 'vi'
  api = baseApi()
  ;(window as unknown as { aiOffice: unknown; home: unknown }).aiOffice = api
  ;(window as unknown as { aiOffice: unknown; home: unknown }).home = api
  host = document.createElement('div')
  sidebarSlot = document.createElement('div')
  document.body.appendChild(sidebarSlot)
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
  host.remove()
  sidebarSlot.remove()
  vi.restoreAllMocks()
})

async function mount(
  subView: DocumentsHomeSubViewId = 'workspace',
  props: { viewerName?: string; viewerId?: string; initialFolderId?: string } = {},
) {
  await act(async () => {
    root.render(
      createElement(
        LocaleProvider,
        { initial: 'vi' },
        createElement(DocumentsHome, {
          workspaceId: 'ws-1',
          workspaces,
          onOpenDocument: vi.fn(),
          sidebarHost: sidebarSlot,
          initialSubView: subView,
          ...props,
        }),
      ),
    )
  })
  await flush()
}

const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy()
  await act(async () => {
    ;(el as HTMLElement).click()
  })
  await flush()
}

const type = async (sel: string, value: string) => {
  const input = q<HTMLInputElement>(sel)!
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  // the search waits for the typing to stop
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 450))
  })
  await flush()
}

const file = (id: string, title = `${id}.docx`): DocumentsHomeDoc => ({
  id,
  workspaceId: 'ws-1',
  title,
  format: 'docx',
  updatedAt: `2026-10-${id.replace(/\D/g, '').padStart(2, '0')}T01:00:00.000Z`,
  kind: 'file',
  parentId: null,
  myLevel: 'manage',
  canEdit: true,
  canManage: true,
})
const files = (n: number) => Array.from({ length: n }, (_, i) => file(`d-${i + 1}`))
const q = <T extends Element = HTMLElement>(sel: string) => host.querySelector<T>(sel)

describe('Chia sẻ: a tab counts the request that gave its rows', () => {
  const tab = (id: string) => q(`.dh-tab[data-tab="${id}"]`)!.textContent
  const setup = async () => {
    api.uniworkListSharedWithMe!.mockImplementation(async (p: { types?: string[] }) =>
      page(files(p.types?.length ? 2 : 12)),
    )
    await mount('shared-with-me')
  }

  it('the open tab says the filtered count, and the total comes back on the other tab', async () => {
    await setup()
    expect(tab('shared-with-me')).toBe('Với tôi · 12')
    await click(q('.dh-chip[data-type="docx"]'))
    expect(tab('shared-with-me')).toBe('Với tôi · 2')
    // clear and leave at once: the two filtered rows are not the list's total
    await act(async () => {
      q<HTMLButtonElement>('.dh-chip[data-type="all"]')!.click()
    })
    await click(q('.dh-tab[data-tab="shared-by-me"]'))
    expect(tab('shared-with-me')).toBe('Với tôi · 12')
  })
})

describe('Chia sẻ: a folder on screen is counted', () => {
  it('says the same on the open tab as on the closed one', async () => {
    api.uniworkListSharedWithMe!.mockImplementation(async () =>
      page([{ ...file('d-1', 'Hồ sơ'), kind: 'folder' }]),
    )
    await mount('shared-with-me')
    expect(q('.dh-tab[data-tab="shared-with-me"]')!.textContent).toBe('Với tôi · 1')
    // the folder is one of the shared rows, as the web: no folder card, and nothing says "empty"
    expect(q('.dh-grid-card[data-doc-id="d-1"]')).not.toBeNull()
    expect(q('.dh-folder-card')).toBeNull()
    expect(q('.dh-empty-state')).toBeNull()
  })

  it('says nothing is missing under a search that finds only a folder', async () => {
    api.uniworkSearchDocuments!.mockImplementation(async () =>
      ok({ items: [{ ...file('d-1', 'Hồ sơ'), kind: 'folder' }], nextCursor: null }),
    )
    await mount()
    await type('.dh-search-input', 'Hồ sơ')
    expect(q('.dh-folder-card')).not.toBeNull()
    expect(q('.dh-docs-section')).toBeNull()
    expect(host.textContent).not.toContain('Không tìm thấy')
  })

  it('a folder holding only folders shows them without an empty list under them', async () => {
    api.uniworkFolderTree!.mockImplementation(async () =>
      ok([{ id: 'plans', title: 'Giáo án', kind: 'folder', parentId: null, children: [] }]),
    )
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({
        items: [{ ...file('d-1', 'Khối 6'), kind: 'folder', format: null, parentId: 'plans' }],
        nextCursor: null,
      }),
    )
    await mount('workspace', { initialFolderId: 'plans' })
    expect(q('.dh-folder-card')).not.toBeNull()
    expect(q('.dh-docs-section')).toBeNull()
  })
})

describe('the pager is not part of the list that folder cards hide', () => {
  const folder = {
    ...file('d-1', 'Khối 6'),
    kind: 'folder' as const,
    format: null,
    parentId: 'plans',
  }
  const openFolder = async (next: unknown) => {
    api.uniworkFolderTree!.mockImplementation(async () =>
      ok([{ id: 'plans', title: 'Giáo án', kind: 'folder', parentId: null, children: [] }]),
    )
    api.uniworkListChildren!.mockImplementation(async (query: { cursor?: string }) =>
      query.cursor ? next : ok({ items: [folder], nextCursor: 'c1' }),
    )
    await mount('workspace', { initialFolderId: 'plans' })
    expect(q('.dh-folder-card')).not.toBeNull()
    expect(q('.dh-docs-section')).toBeNull()
  }

  it('a first page of folders still offers the next one', async () => {
    await openFolder(ok({ items: [{ ...file('d-2'), parentId: 'plans' }], nextCursor: null }))
    await click(q('.uw-pick-more'))
    expect(q('.dh-docs-section')!.textContent).toContain('d-2.docx')
    expect(q('.uw-pick-more')).toBeNull()
  })

  it('says that the next page failed', async () => {
    await openFolder({ ok: false, error: 'network' })
    await click(q('.uw-pick-more'))
    expect(q('.uw-pick-more-error')).not.toBeNull()
    expect(q('.uw-pick-more')).not.toBeNull()
  })
})

describe('Esc on Load more clears the selection, as on the web', () => {
  it('clears from the pager', async () => {
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({ items: files(3), nextCursor: 'c1' }),
    )
    await mount()
    await click(q('.dh-doc-row input.dh-check'))
    expect(q('[data-bulk-bar]')).not.toBeNull()
    await act(async () => {
      q<HTMLButtonElement>('.uw-pick-more')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )
    })
    expect(q('[data-bulk-bar]')).toBeNull()
  })
})

describe('Bộ lọc closes when focus leaves its trigger and popover', () => {
  const trigger = () => q<HTMLButtonElement>('[data-filter="more"]')!
  const pop = () => q('.dh-filter-pop')

  it('closes when focus moves to another control, the search included', async () => {
    await mount()
    await click(trigger())
    expect(pop()).not.toBeNull()
    await act(async () => {
      q<HTMLButtonElement>('.dh-filter-zone .dh-chip[data-type="pdf"]')!.focus()
    })
    expect(pop()).toBeNull()
  })

  it('stays open from the popover to its trigger, and Escape on the trigger closes it', async () => {
    await mount()
    await click(trigger())
    await act(async () => {
      trigger().focus()
    })
    expect(pop()).not.toBeNull()
    await act(async () => {
      trigger().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(pop()).toBeNull()
  })

  it('gives focus back to the trigger when the clear button removes itself', async () => {
    await mount()
    await click(trigger())
    await click(q('.dh-filter-pop .dh-chip'))
    const clear = q<HTMLButtonElement>('.dh-filter-clear')!
    await act(async () => {
      clear.focus()
    })
    await click(clear)
    expect(document.activeElement).toBe(trigger())
    expect(pop()).not.toBeNull()
  })
})

describe('Lưới: Shift picks the range as the cards stand', () => {
  it('selects all ten from the first to the tenth', async () => {
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({ items: files(12), nextCursor: null }),
    )
    await mount()
    await click(q('.dh-layout [data-layout="grid"]'))
    const boxes = () => [...host.querySelectorAll<HTMLInputElement>('.dh-grid-check')]
    const checked = () => boxes().filter((b) => b.checked).length
    await click(boxes()[0])
    await act(async () => {
      boxes()[9]!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    })
    await flush()
    expect(checked()).toBe(10)
    // a Shift-click back to the fourth takes the rest of the range out again
    await act(async () => {
      boxes()[4]!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    })
    await flush()
    expect(checked()).toBe(4)
  })

  it('does not range from a card picked before the selection was cleared', async () => {
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({ items: files(12), nextCursor: null }),
    )
    await mount()
    await click(q('.dh-layout [data-layout="grid"]'))
    const boxes = () => [...host.querySelectorAll<HTMLInputElement>('.dh-grid-check')]
    await click(boxes()[0])
    await click(q('[data-bulk-clear]'))
    await act(async () => {
      boxes()[5]!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    })
    await flush()
    expect(boxes().filter((b) => b.checked)).toHaveLength(1)
  })
})

describe('Lưới: the picked card outlives a look at the list', () => {
  it('ranges from it after List and back', async () => {
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({ items: files(12), nextCursor: null }),
    )
    await mount()
    await click(q('.dh-layout [data-layout="grid"]'))
    const boxes = () => [...host.querySelectorAll<HTMLInputElement>('.dh-grid-check')]
    await click(boxes()[0])
    await click(q('.dh-layout [data-layout="list"]'))
    expect(boxes()).toHaveLength(0)
    await click(q('.dh-layout [data-layout="grid"]'))
    await act(async () => {
      boxes()[2]!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    })
    await flush()
    expect(boxes().filter((b) => b.checked)).toHaveLength(3)
  })
})

describe('one anchor for the list and the grid', () => {
  const listBoxes = () => [...host.querySelectorAll<HTMLInputElement>('.dh-doc-row input.dh-check')]
  const gridBoxes = () => [...host.querySelectorAll<HTMLInputElement>('.dh-grid-check')]
  const shiftClick = async (el: HTMLElement) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    })
    await flush()
  }
  const setup = async () => {
    let items = files(12)
    let told: ((ev: { workspaceId: string }) => void) | undefined
    api.uniworkListChildren!.mockImplementation(async () => ok({ items, nextCursor: null }))
    api.onUniworkTreeChanged!.mockImplementation((cb: typeof told) => {
      told = cb
      return () => {}
    })
    await mount()
    return {
      /** the list is read again without these rows */
      drop: async (...ids: string[]) => {
        items = items.filter((d) => !ids.includes(d.id))
        await act(async () => told!({ workspaceId: 'ws-1' }))
        await flush()
      },
    }
  }

  it('a row ticked in the list is where the grid ranges from', async () => {
    await setup()
    const order = [...host.querySelectorAll<HTMLElement>('.dh-doc-row')].map((r) => r.dataset.docId)
    await click(listBoxes()[1])
    await click(q('.dh-layout [data-layout="grid"]'))
    await shiftClick(gridBoxes()[3]!)
    expect(
      [...host.querySelectorAll<HTMLElement>('.dh-grid-card[data-selected]')].map(
        (c) => c.dataset.docId,
      ),
    ).toEqual(order.slice(1, 4))
  })

  it('keeps the anchor when a refresh takes another row away', async () => {
    const list = await setup()
    await click(q('.dh-layout [data-layout="grid"]'))
    const id = (i: number) => gridBoxes()[i]!.closest<HTMLElement>('li')!.dataset.docId!
    const [first, last] = [id(0), id(1)]
    await click(gridBoxes()[0])
    await click(gridBoxes()[1])
    const anchor = last
    await list.drop(first)
    // two cards past the anchor, which now stands first
    await shiftClick(gridBoxes()[2]!)
    expect(
      [...host.querySelectorAll<HTMLElement>('.dh-grid-card[data-selected]')].map(
        (c) => c.dataset.docId,
      )[0],
    ).toBe(anchor)
    expect(gridBoxes().filter((b) => b.checked)).toHaveLength(3)
  })

  it('drops the anchor when its own row goes, even if it comes back into range', async () => {
    const list = await setup()
    await click(q('.dh-layout [data-layout="grid"]'))
    const gone = gridBoxes()[0]!.closest<HTMLElement>('li')!.dataset.docId!
    await click(gridBoxes()[0])
    await list.drop(gone)
    await shiftClick(gridBoxes()[4]!)
    expect(gridBoxes().filter((b) => b.checked)).toHaveLength(1)
  })

  it('Esc in the bar clears, and nothing is left to range from', async () => {
    await setup()
    await click(listBoxes()[0])
    await act(async () => {
      q<HTMLButtonElement>('[data-bulk-clear]')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )
    })
    expect(q('[data-bulk-bar]')).toBeNull()
    await shiftClick(listBoxes()[4]!)
    expect(listBoxes().filter((b) => b.checked)).toHaveLength(1)
  })
})

describe('Tiếp tục follows a rename made elsewhere', () => {
  it('the card takes the title the app is told of', async () => {
    let title = 'Cũ.docx'
    let told: ((ev: { documentId: string; title: string }) => void) | undefined
    const doc = () => ({
      ...file('d-1', title),
      lastActivity: { kind: 'edited', at: '2026-10-01T01:00:00.000Z' },
    })
    api.uniworkListDocuments!.mockImplementation(async () => page([doc()]))
    api.onUniworkDocRenamed!.mockImplementation((cb: typeof told) => {
      told = cb
      return () => {}
    })
    await mount()
    expect(q('.dh-continue-name')!.textContent).toBe('Cũ.docx')
    title = 'Mới.docx'
    await act(async () => told!({ documentId: 'd-1', title }))
    await flush()
    expect(q('.dh-continue-name')!.textContent).toBe('Mới.docx')
  })
})

describe('Tiếp tục follows a rename made in the list', () => {
  it('the card takes the new title', async () => {
    let title = 'Cũ.docx'
    const doc = () => ({
      ...file('d-1', title),
      lastActivity: { kind: 'edited', at: '2026-10-01T01:00:00.000Z' },
    })
    api.uniworkListDocuments!.mockImplementation(async () => page([doc()]))
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({ items: [doc()], nextCursor: null }),
    )
    api.uniworkRenameDocument = vi.fn(async () => {
      title = 'Mới.docx'
      return ok(doc())
    })
    await mount()
    const card = () => q('.dh-continue-name')!.textContent
    expect(card()).toBe('Cũ.docx')
    await click(q('.dh-doc-row [data-folder-menu-for="d-1"]'))
    await click(
      [...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent === 'Đổi tên'),
    )
    const input = q<HTMLInputElement>(
      '.dh-doc-row input[type="text"], .dh-doc-row input:not([type])',
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Mới')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await flush()
    expect(api.uniworkRenameDocument).toHaveBeenCalled()
    expect(card()).toBe('Mới.docx')
  })
})

describe('the drop row counts folders and files', () => {
  it('a folder holding only subfolders still offers to drop', async () => {
    api.uniworkFolderTree!.mockImplementation(async () =>
      ok([{ id: 'plans', title: 'Giáo án', kind: 'folder', parentId: null, children: [] }]),
    )
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({
        items: [{ ...file('d-1', 'Khối 6'), kind: 'folder', format: null }],
        nextCursor: null,
      }),
    )
    await mount('workspace', { initialFolderId: 'plans' })
    expect(q('.dh-drop-row')).not.toBeNull()
  })
})

describe('Thử lại on the Trash keeps the focus on the screen', () => {
  it('moves it to the title, which stays', async () => {
    api.uniworkListTrash!.mockImplementation(async () => ({ ok: false, error: 'server_error' }))
    await mount('trash')
    api.uniworkListTrash!.mockImplementation(async () => page())
    const retry = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Thử lại')!
    await act(async () => {
      retry.focus()
    })
    await click(retry)
    expect(document.activeElement).toBe(q('h1.dh-title'))
  })
})

describe('the merged column is named for what it shows', () => {
  const at = async (width: number) => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return { width: this.classList.contains('dh-doc-table') ? width : 0 } as DOMRect
    })
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({ items: files(1), nextCursor: null }),
    )
    await mount()
    return q('.dh-doc-head [data-col="updated"]')!.textContent
  }

  it('is Cập nhật when only the date fits', async () => {
    expect(await at(500)).toBe('Cập nhật')
  })

  it('is Sửa gần nhất when the editor shows beside it', async () => {
    expect(await at(1000)).toBe('Sửa gần nhất')
  })
})
