/**
 * @vitest-environment jsdom
 *
 * UNI-3045: Chia sẻ › Với tôi as the web (shared-by-person.tsx): cards grouped by the person who
 * shared, newest share first, with the level and "Mới"; its own Danh sách / Lưới pick. A shared
 * folder is one of the rows, not a folder card above the list.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseSharedWithMe } from '../src/main/uniwork-docs/parse'
import type { UniworkResult, UniworkWorkspaceRef } from '../src/shared/home-api'
import { resetZipDownloadStore } from '../src/renderer/src/uniwork-zip-download/zip-download-store'
import { fakeZipBridge } from './uniwork-zip-fake-bridge'
import { LocaleProvider } from '../src/renderer/src/locale'
import { readLayout } from '../src/renderer/src/doclist/persist'
import { DocumentsHome } from '../src/renderer/src/uniwork-home/DocumentsHome'
import type {
  DocumentsHomeDoc,
  DocumentsHomeSubViewId,
} from '../src/renderer/src/uniwork-home/documents-home-model'

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

const NOW = new Date(2026, 9, 21, 12, 0, 0)
const iso = (d: number, h: number) => new Date(2026, 9, d, h, 0, 0).toISOString()
const ok = <T>(value: T): UniworkResult<T> => ({ ok: true, value })

const doc = (partial: Partial<DocumentsHomeDoc> & { id: string }): DocumentsHomeDoc => ({
  workspaceId: 'ws-1',
  title: `${partial.id}.docx`,
  format: 'docx',
  updatedAt: iso(20, 9),
  kind: 'file',
  parentId: null,
  updatedByName: 'Minh Trần',
  sizeBytes: 2_969,
  ...partial,
})
const by = (byId: string, byName: string | undefined, at: string, byKind = 'human') => ({
  byId,
  byKind,
  byName,
  at,
})

const SHARED: DocumentsHomeDoc[] = [
  doc({ id: 'lan-old', shared: by('u-lan', 'Lan Phạm', iso(2, 9)), myLevel: 'view' }),
  doc({ id: 'tu-new', shared: by('u-tu', 'Tú Lê', iso(21, 8)), myLevel: 'edit' }),
  doc({ id: 'sys', shared: by('system', undefined, iso(10, 9), 'system'), myLevel: 'comment' }),
  doc({ id: 'outside', shared: by('u-x', undefined, iso(5, 9)), myLevel: 'manage' }),
  doc({ id: 'lan-new', shared: by('u-lan', 'Lan Phạm', iso(15, 9)), myLevel: 'view' }),
  doc({
    id: 'fold',
    title: 'Hồ sơ',
    kind: 'folder',
    format: '',
    sizeBytes: undefined,
    shared: by('u-tu', 'Tú Lê', iso(1, 9)),
    myLevel: 'view',
  }),
]

describe('parseSharedWithMe: a shared folder is a row, as the web', () => {
  const raw = {
    documents: [{ id: 'd1', kind: 'folder', title: 'Hồ sơ', updated_at: '2026-10-19T08:00:00Z' }],
  }

  it('keeps it for the Documents home', () => {
    expect(parseSharedWithMe(raw, 'ws-1', true).documents.map((d) => d.kind)).toEqual(['folder'])
  })

  it('stays files only for every other caller', () => {
    expect(parseSharedWithMe(raw, 'ws-1').documents).toEqual([])
  })
})

describe('DocumentsHome: Chia sẻ › Với tôi by person', () => {
  let host: HTMLDivElement
  let sidebarSlot: HTMLDivElement
  let root: Root
  let api: Record<string, ReturnType<typeof vi.fn>>
  let shared: DocumentsHomeDoc[]
  let starred: DocumentsHomeDoc[]
  const workspaces: UniworkWorkspaceRef[] = [{ id: 'ws-1', name: 'Công ty', slug: 'uniwork' }]

  async function flush(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await Promise.resolve()
      })
    }
  }

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('genoffice.lang', 'vi')
    document.documentElement.lang = 'vi'
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    shared = SHARED
    starred = []
    const empty = () => ok({ documents: [], nextCursor: null })
    api = {
      uniworkFolderTree: vi.fn(async () => ok([])),
      uniworkEnsureMyFolder: vi.fn(async () =>
        ok({
          id: 'f-mine',
          parentId: null,
          title: 'My Folder',
          position: 0,
          kind: 'my_folder' as const,
          isSystem: true,
          children: [],
        }),
      ),
      uniworkListChildren: vi.fn(async () => ok({ items: [], nextCursor: null })),
      uniworkListDocuments: vi.fn(async () => empty()),
      uniworkListSharedWithMe: vi.fn(async () => ok({ documents: shared, nextCursor: null })),
      uniworkListSharedByMe: vi.fn(async () => empty()),
      uniworkListFavorites: vi.fn(async () => ok({ documents: starred, nextCursor: null })),
      uniworkListTrash: vi.fn(async () => empty()),
      uniworkListShelved: vi.fn(async () => empty()),
      uniworkListSources: vi.fn(async () => ok({ items: [], nextCursor: null })),
      uniworkSearchDocuments: vi.fn(async () => ok({ items: [], nextCursor: null })),
      onUniworkTreeChanged: vi.fn(() => () => {}),
      onUniworkDocRenamed: vi.fn(() => () => {}),
      onUniworkUploadProgress: vi.fn(() => () => {}),
    }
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
    resetZipDownloadStore()
    host.remove()
    sidebarSlot.remove()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  async function mount(subView: DocumentsHomeSubViewId = 'shared-with-me') {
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
          }),
        ),
      )
    })
    await flush()
  }
  const click = async (el: Element | null | undefined, init?: MouseEventInit) => {
    expect(el).toBeTruthy()
    await act(async () => {
      el!.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }))
    })
    await flush()
  }
  const groups = () => Array.from(host.querySelectorAll<HTMLElement>('.dh-sharer'))
  const heads = () =>
    groups().map((g) => [
      g.querySelector('.dh-sharer-name')?.textContent,
      g.querySelector('.dh-sharer-when')?.textContent,
    ])
  const cardIds = (within: ParentNode = host) =>
    Array.from(within.querySelectorAll<HTMLElement>('.dh-grid-card')).map((c) => c.dataset.docId)
  const card = (id: string) =>
    host.querySelector<HTMLElement>(`.dh-grid-card[data-doc-id="${id}"]`)!
  const box = (id: string) => card(id).querySelector<HTMLInputElement>('.dh-grid-check')!
  const layoutButton = (id: 'list' | 'grid') =>
    host.querySelector<HTMLButtonElement>(`.dh-layout-btn[data-layout="${id}"]`)
  const folderCards = () => host.querySelectorAll('.dh-folders-section [data-folder-id]')

  it('opens as cards grouped by who shared, the newest share first', async () => {
    await mount()
    expect(layoutButton('grid')?.getAttribute('aria-pressed')).toBe('true')
    expect(heads().map(([name]) => name)).toEqual(['Tú Lê', 'Lan Phạm', 'Hệ thống', 'Người khác'])
    expect(cardIds(groups()[0])).toEqual(['tu-new', 'fold'])
    expect(cardIds(groups()[1])).toEqual(['lan-new', 'lan-old'])
    expect(host.querySelector('[role="table"]')).toBeNull()
  })

  it('heads each group with the time of its newest share', async () => {
    await mount()
    const [tu, lan] = heads()
    expect(tu![1]).toBe('chia sẻ với bạn · 08:00')
    expect(lan![1]).toMatch(/^chia sẻ với bạn · .*15/)
  })

  it('says the level on a card, and Mới for a share of the last 24 hours', async () => {
    await mount()
    expect(card('tu-new').querySelector('.dh-level-chip')?.textContent).toBe('Chỉnh sửa')
    expect(card('sys').querySelector('.dh-level-chip')?.textContent).toBe('Nhận xét')
    expect(card('lan-old').querySelector('.dh-level-chip')?.textContent).toBe('Chỉ xem')
    expect(card('outside').querySelector('.dh-level-chip')?.textContent).toBe('Quản lý')
    expect(card('tu-new').querySelector('.dh-share-new')?.textContent).toBe('Mới')
    expect(card('lan-new').querySelector('.dh-share-new')).toBeNull()
  })

  it('shows a shared folder among the cards and rows, never as a folder card', async () => {
    await mount()
    expect(folderCards()).toHaveLength(0)
    expect(card('fold')).not.toBeNull()
    await click(layoutButton('list'))
    expect(folderCards()).toHaveLength(0)
    expect(host.querySelector('.dh-doc-row[data-doc-id="fold"]')).not.toBeNull()
  })

  it('keeps its own pick: the list here leaves the home layout alone', async () => {
    await mount()
    await click(layoutButton('list'))
    expect(groups()).toHaveLength(0)
    expect(host.querySelector('[role="table"]')).not.toBeNull()
    expect(readLayout('ws-1:shared', 'grid')).toBe('list')
    expect(readLayout('ws-1')).toBe('list')
  })

  it('has no layout pick on Bởi tôi', async () => {
    await mount('shared-by-me')
    expect(layoutButton('grid')).toBeNull()
  })

  it('drops the sharer heads while searching', async () => {
    await mount()
    const input = host.querySelector<HTMLInputElement>('.dh-search-input')!
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setValue.call(input, 'lan')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await flush()
    expect(groups()).toHaveLength(0)
    expect(cardIds().sort()).toEqual(['lan-new', 'lan-old'])
  })

  it('ranges with Shift across the groups, in the order on screen', async () => {
    await mount()
    await click(box('fold'))
    await click(box('lan-old'), { shiftKey: true })
    const picked = cardIds().filter((id) => box(id!).checked)
    expect(picked).toEqual(['fold', 'lan-new', 'lan-old'])
  })

  it('shows a starred folder as a row on Đã gắn sao', async () => {
    starred = [SHARED[5]!, SHARED[0]!].map((d) => ({ ...d, favoritedAt: iso(20, 9) }))
    await mount('starred')
    expect(folderCards()).toHaveLength(0)
    expect(host.querySelector('.dh-doc-row[data-doc-id="fold"]')).not.toBeNull()
  })
  const childrenAsked = () =>
    api.uniworkListChildren!.mock.calls.map((c) => (c[0] as { parentId: string | null }).parentId)

  it('opens a shared folder from its row in the list, under its own name', async () => {
    api.uniworkFolderTree!.mockImplementation(async () =>
      ok([{ id: 'fold', parentId: null, title: 'Hồ sơ', position: 0, children: [] }]),
    )
    await mount()
    await click(layoutButton('list'))
    const name = () =>
      host.querySelector<HTMLElement>('.dh-doc-row[data-doc-id="fold"] .dh-doc-open')
    await click(name())
    expect(childrenAsked()).toContain('fold')
    expect(host.querySelector('.dh-main h1')?.textContent).toBe('Hồ sơ')
  })

  it('opens a shared folder by a double click on its row too', async () => {
    await mount()
    await click(layoutButton('list'))
    await act(async () => {
      host
        .querySelector('.dh-doc-row[data-doc-id="fold"]')!
        .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    await flush()
    expect(childrenAsked()).toContain('fold')
  })

  it('opens a shared folder from its card in the grid', async () => {
    await mount()
    await click(card('fold').querySelector('.dh-grid-open'))
    expect(childrenAsked()).toContain('fold')
  })

  // the lists of every workspace are merged and then paged: by the share, not the edit (web)
  it('asks Với tôi for the newest share first before the pages are cut', async () => {
    await mount()
    expect(api.uniworkListSharedWithMe!.mock.calls[0]![0]).toMatchObject({
      sort: 'shared',
      order: 'desc',
    })
  })

  // the web downloads one file by its id; main takes the workspace it is told
  it('downloads one chosen file of another workspace from that workspace', async () => {
    const zip = fakeZipBridge()
    api.zipDownload = zip as unknown as ReturnType<typeof vi.fn>
    shared = SHARED.map((d) => (d.id === 'tu-new' ? { ...d, workspaceId: 'ws-2' } : d))
    await mount()
    await click(box('tu-new'))
    await click(host.querySelector('[data-bulk-action="download"]'))
    expect(zip.files.map((f) => [f.workspaceId, f.documentId])).toEqual([['ws-2', 'tu-new']])
  })

  // a folder holds documents of its own workspace only: the picker must list that one's
  it('moves a row of another workspace among that workspace’s folders', async () => {
    shared = SHARED.map((d) =>
      d.kind === 'folder' ? d : { ...d, workspaceId: 'ws-2', canEdit: true },
    )
    await mount()
    await click(layoutButton('list'))
    api.uniworkFolderTree!.mockClear()
    await click(host.querySelector('.dh-doc-row[data-doc-id="tu-new"] .uw-row-menu-btn'))
    await click(document.querySelector('[data-folder-action="move"]'))
    expect(api.uniworkFolderTree!.mock.calls).toEqual([['ws-2']])
  })

  it('moves a selection from one other workspace among that workspace’s folders', async () => {
    shared = SHARED.map((d) =>
      d.kind === 'folder' ? d : { ...d, workspaceId: 'ws-2', canEdit: true },
    )
    await mount()
    api.uniworkFolderTree!.mockClear()
    await click(box('tu-new'))
    await click(box('lan-new'))
    await click(host.querySelector('[data-bulk-action="move"]'))
    expect(api.uniworkFolderTree!.mock.calls).toEqual([['ws-2']])
  })
})
