/**
 * @vitest-environment jsdom
 *
 * UNI-3045 (owner's order 31/12): the app's Documents home has the web's parts, in the web's order
 * and names (packages/views/documents). This file holds the header and the parts of the home.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UniworkResult, UniworkWorkspaceRef } from '../src/shared/home-api'
import { LocaleProvider } from '../src/renderer/src/locale'
import { DocumentsHome } from '../src/renderer/src/uniwork-home/DocumentsHome'
import { continueDocsOf } from '../src/renderer/src/doclist/ContinueStrip'
import { writeLayout } from '../src/renderer/src/doclist/persist'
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
const nav = (id: string) => sidebarSlot.querySelector<HTMLElement>(`[data-nav="${id}"]`)

describe('the header: Tải lên and Tạo mới, no Tạo nhanh row (web DocumentsHomeHeader)', () => {
  it('the workspace root has both actions and no Tạo nhanh row', async () => {
    await mount()
    expect(host.querySelector('.dh-toolbar .dh-btn-upload')).not.toBeNull()
    expect(host.querySelector('.dh-toolbar .dh-btn-create')).not.toBeNull()
    expect(host.querySelector('.dh-quick-row')).toBeNull()
    expect(host.textContent).not.toContain('Tạo nhanh')
  })

  it('the collection screens have neither: the web draws their title alone', async () => {
    await mount()
    for (const id of ['recent', 'starred', 'shared-with-me', 'archive', 'trash']) {
      await click(nav(id))
      expect(host.querySelector('.dh-toolbar-actions'), id).toBeNull()
    }
    await click(nav('workspace'))
    expect(host.querySelector('.dh-btn-create')).not.toBeNull()
  })

  it('My Folder keeps both actions', async () => {
    await mount('my-folder')
    expect(host.querySelector('.dh-btn-create')).not.toBeNull()
  })
})

describe('the filter row (web LibraryToolbar): type chips, then the search and Bộ lọc', () => {
  const bar = () => host.querySelector<HTMLElement>('.dh-filter-bar')
  const chip = (type: string) =>
    host.querySelector<HTMLButtonElement>(`.dh-filter-zone .dh-chip[data-type="${type}"]`)
  const more = () => host.querySelector<HTMLButtonElement>('.dh-filter-end [data-filter="more"]')
  const pop = () => host.querySelector<HTMLElement>('.dh-filter-pop')

  it('has one chip per kind in the web order, Tất cả pressed, and no Type menu', async () => {
    await mount()
    const chips = [...host.querySelectorAll('.dh-filter-zone .dh-chip')]
    expect(chips.map((c) => c.textContent)).toEqual([
      'Tất cả',
      'UniNote',
      'Văn bản',
      'Bảng tính',
      'Trình chiếu',
      'PDF',
    ])
    expect(chips.map((c) => c.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'false',
      'false',
    ])
    expect(bar()!.querySelector('[data-filter="type"]')).toBeNull()
  })

  it('picks several kinds and Tất cả clears them', async () => {
    await mount()
    await click(chip('docx'))
    await click(chip('pdf'))
    expect(chip('docx')!.getAttribute('aria-pressed')).toBe('true')
    expect(chip('pdf')!.getAttribute('aria-pressed')).toBe('true')
    expect(chip('all')!.getAttribute('aria-pressed')).toBe('false')
    await click(chip('all'))
    expect(chip('docx')!.getAttribute('aria-pressed')).toBe('false')
    expect(chip('all')!.getAttribute('aria-pressed')).toBe('true')
  })

  it('has the search box in the row, not in the header', async () => {
    await mount()
    expect(bar()!.querySelector('.dh-filter-end .dh-search-box input')).not.toBeNull()
    expect(host.querySelector('.dh-toolbar .dh-search-box')).toBeNull()
  })

  it('keeps Người sửa, Cập nhật and the other formats under Bộ lọc, counted on the button', async () => {
    await mount()
    expect(pop()).toBeNull()
    expect(more()!.getAttribute('aria-label')).toBe('Bộ lọc')
    await click(more())
    expect(pop()!.querySelector('select[data-filter="updatedBy"]')).not.toBeNull()
    const others = pop()!.querySelector('[role="group"][aria-label="Loại khác"]')!
    expect(
      [...others.querySelectorAll('.dh-chip')].map((c) => c.getAttribute('data-type')),
    ).toEqual(['md', 'html', 'txt'])
    await click(others.querySelector('[data-type="md"]'))
    expect(more()!.getAttribute('aria-label')).toBe('Bộ lọc (1)')
    expect(more()!.querySelector('.dh-filter-badge')!.textContent).toBe('1')
    await act(async () => {
      pop()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(pop()).toBeNull()
    expect(document.activeElement).toBe(more())
  })

  it('Thùng rác has neither the row nor the search (web DocumentsTrashView)', async () => {
    await mount()
    await click(nav('trash'))
    expect(bar()).toBeNull()
    expect(host.querySelector('.dh-search-box')).toBeNull()
  })
})

describe('Tiếp tục on the workspace root (web HomeContinue)', () => {
  const touched = (id: string, title: string, kind: string, at: string): DocumentsHomeDoc => ({
    id,
    workspaceId: 'ws-1',
    title,
    format: 'docx',
    updatedAt: at,
    kind: 'file',
    parentId: null,
    lastActivity: { kind, at },
  })
  const two = () => [
    touched('d-1', 'Kế hoạch.docx', 'edited', '2026-10-01T01:00:00.000Z'),
    touched('d-2', 'Biên bản.docx', 'opened', '2026-10-02T01:00:00.000Z'),
  ]
  const strip = () => host.querySelector<HTMLElement>('.dh-continue')

  it('shows compact cards, newest first, above the filter row', async () => {
    api.uniworkListDocuments!.mockImplementation(async () => page(two()))
    await mount()
    expect(strip()!.querySelector('h2')!.textContent).toBe('Tiếp tục')
    const cards = [...strip()!.querySelectorAll('.dh-continue-card')]
    expect(cards.map((c) => c.getAttribute('data-continue-id'))).toEqual(['d-2', 'd-1'])
    expect(cards[0]!.querySelector('.dh-continue-preview')).toBeNull()
    expect(cards[0]!.querySelector('.dh-continue-when')!.textContent).toMatch(/^Bạn mở · /)
    expect(cards[1]!.querySelector('.dh-continue-when')!.textContent).toMatch(/^Bạn sửa · /)
    const bar = host.querySelector('.dh-filter-bar')!
    expect(strip()!.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('"Gần đây" opens the Recent screen', async () => {
    api.uniworkListDocuments!.mockImplementation(async () => page(two()))
    await mount()
    await click(strip()!.querySelector('.dh-continue-all'))
    expect(nav('recent')!.getAttribute('aria-current')).toBe('page')
  })

  it('draws nothing when there is nothing to continue, or the read fails', async () => {
    await mount()
    expect(strip()).toBeNull()
    await act(async () => {
      root.unmount()
    })
    root = createRoot(host)
    api.uniworkListDocuments!.mockRejectedValue(new Error('offline'))
    await mount()
    expect(strip()).toBeNull()
  })

  it('is on the root only', async () => {
    api.uniworkListDocuments!.mockImplementation(async () => page(two()))
    await mount('my-folder')
    expect(strip()).toBeNull()
    await click(nav('starred'))
    expect(strip()).toBeNull()
  })
})

describe('the faces and the path, as the web draws them', () => {
  const row = (): DocumentsHomeDoc => ({
    id: 'd-1',
    workspaceId: 'ws-1',
    title: 'Kế hoạch.docx',
    format: 'docx',
    updatedAt: '2026-10-01T01:00:00.000Z',
    updatedById: 'u2',
    updatedByName: 'Trần Hà',
    kind: 'file',
    parentId: null,
    lastActivity: { kind: 'opened', at: '2026-10-01T01:00:00.000Z' },
  })

  it('an editor has two initials and the colour of their id (web PersonAvatar)', async () => {
    api.uniworkListDocuments!.mockImplementation(async () => page([row()]))
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({ items: [row()], nextCursor: null }),
    )
    await mount()
    const face = host.querySelector('.dh-doc-row .dh-avatar')!
    expect(face.textContent).toBe('TH')
    expect(face.getAttribute('data-tint')).toBe('pink')
  })

  it('a Tiếp tục card says who by the face alone', async () => {
    api.uniworkListDocuments!.mockImplementation(async () => page([row()]))
    await mount('workspace', { viewerName: 'Lan', viewerId: 'u1' })
    const when = host.querySelector('.dh-continue-when')!
    expect(when.querySelector('.dh-avatar')!.getAttribute('data-tint')).toBe('blue')
    expect(when.querySelector('.dh-person-name')).toBeNull()
  })

  it('Tạo mới carries the plus alone, no chevron', async () => {
    await mount()
    expect(host.querySelectorAll('.dh-btn-create svg')).toHaveLength(1)
  })

  it('a folder path starts at the home, by its title', async () => {
    api.uniworkFolderTree!.mockImplementation(async () =>
      ok([{ id: 'f-1', parentId: null, title: 'Giáo án', position: 0, children: [] }]),
    )
    await mount('workspace', { initialFolderId: 'f-1' })
    expect(host.querySelector('.uwf-crumb-root')!.textContent).toContain('Tài liệu của workspace')
    const glyph = sidebarSlot.querySelector('.uwf-tree .uwf-glyph:not(.uwf-glyph-my-folder)')!
    expect(glyph.getAttribute('fill')).toBe('none')
  })
})

describe('the table (web docListSpec): Tên, Ai thấy, Sửa gần nhất', () => {
  const row = (id: string, at: string): DocumentsHomeDoc => ({
    id,
    workspaceId: 'ws-1',
    title: `${id}.docx`,
    format: 'docx',
    updatedAt: at,
    updatedById: 'u2',
    updatedByName: 'Trần Hà',
    sizeBytes: 2048,
    visibility: 'workspace',
    myLevel: 'manage',
    kind: 'file',
    parentId: null,
  })
  const serve = () => {
    api.uniworkListDocuments!.mockImplementation(async () =>
      page([row('a', '2026-10-01T01:00:00.000Z'), row('b', '2026-10-03T01:00:00.000Z')]),
    )
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({
        items: [row('a', '2026-10-01T01:00:00.000Z'), row('b', '2026-10-03T01:00:00.000Z')],
        nextCursor: null,
      }),
    )
  }
  const headers = () =>
    [...host.querySelectorAll('.dh-doc-head [role="columnheader"]')].map((h) =>
      h.getAttribute('data-col'),
    )
  const ids = () =>
    [...host.querySelectorAll('.dh-doc-row')].map((r) => r.getAttribute('data-doc-id'))

  it('has no Cập nhật or Dung lượng column: who and when share one, named Sửa gần nhất', async () => {
    serve()
    await mount()
    expect(headers()).toEqual(['select', 'name', 'access', 'updated', 'actions'])
    const head = host.querySelector('.dh-doc-head')!
    expect(head.querySelector('[data-col="access"]')!.textContent).toBe('Ai thấy')
    expect(head.querySelector('[data-col="updated"]')!.textContent).toBe('Sửa gần nhất')
    const cell = host.querySelector('.dh-doc-row [data-col="updated"]')!
    expect(cell.querySelector('.dh-person-name')!.textContent).toBe('Trần Hà')
    expect(cell.querySelector('.dh-edit-when')!.textContent).toMatch(/03\/10|3 thg 10|3\/10/)
  })

  it('sorts by the time of the edit, newest first until the header is pressed', async () => {
    serve()
    await mount()
    const header = () => host.querySelector('.dh-doc-head [data-col="updated"]')!
    expect(header().getAttribute('aria-sort')).toBe('descending')
    expect(ids()).toEqual(['b', 'a'])
    await click(header().querySelector('button'))
    expect(header().getAttribute('aria-sort')).toBe('ascending')
    expect(ids()).toEqual(['a', 'b'])
  })

  it('keeps the size and my level on the row, not in a column', async () => {
    serve()
    await mount()
    const line = host.querySelector('.dh-doc-row')!
    const name = line.querySelector('.dh-doc-open')!
    expect(name.getAttribute('title')).toContain('2 KB')
    expect(name.getAttribute('title')).toContain('Quản lý')
    expect(line.querySelector('.dh-level-sub')).toBeNull()
  })
})

describe('the folder cards (web documents-folders-grid)', () => {
  const folder = (id: string, over: Partial<DocumentsHomeDoc> = {}): DocumentsHomeDoc => ({
    id,
    workspaceId: 'ws-1',
    title: id,
    kind: 'folder',
    parentId: null,
    updatedAt: '2026-10-03T01:00:00.000Z',
    ...over,
  })
  const serve = (items: DocumentsHomeDoc[]) =>
    api.uniworkListChildren!.mockImplementation(async () => ok({ items, nextCursor: null }))
  const meta = (id: string) =>
    host.querySelector(`.dh-folder-card[data-folder-id="${id}"] .dh-folder-meta`)?.textContent

  it('says who last changed a folder and when, under its name', async () => {
    serve([folder('plans', { updatedByName: 'Trần Hà' })])
    await mount()
    expect(meta('plans')).toMatch(/^Trần Hà · .*(03\/10|3\/10|3 thg 10)/)
  })

  it('counts the folders inside, from the tree', async () => {
    api.uniworkFolderTree!.mockImplementation(async () =>
      ok(
        ['one', 'two'].reduce(
          (nodes, id) => {
            nodes[0]!.children.push({
              id,
              title: id,
              kind: 'folder',
              parentId: 'plans',
              children: [],
            })
            return nodes
          },
          [
            {
              id: 'plans',
              title: 'plans',
              kind: 'folder',
              parentId: null,
              children: [] as object[],
            },
          ],
        ),
      ),
    )
    serve([folder('plans', { updatedByName: 'Trần Hà' })])
    await mount()
    expect(meta('plans')).toMatch(/^2 thư mục · Trần Hà · /)
  })

  it('stands in the order of the folder tree, whatever the header sorts by', async () => {
    api.uniworkFolderTree!.mockImplementation(async () =>
      ok(
        ['Hợp đồng', 'Báo cáo'].map((id) => ({
          id,
          title: id,
          kind: 'folder',
          parentId: null,
          children: [],
        })),
      ),
    )
    // the children route sends no position: the cards must not fall back to the names
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({
        items: [folder('Báo cáo'), folder('Hợp đồng'), folder('d-1', { kind: 'file' })],
        nextCursor: null,
      }),
    )
    const cards = () =>
      Array.from(host.querySelectorAll('.dh-folder-card')).map((el) =>
        el.getAttribute('data-folder-id'),
      )
    await mount()
    expect(cards()).toEqual(['Hợp đồng', 'Báo cáo'])
    await act(async () => {
      host.querySelector<HTMLElement>('[role="columnheader"][data-col="name"] button')!.click()
    })
    await flush()
    expect(cards()).toEqual(['Hợp đồng', 'Báo cáo'])
  })

  it('puts Trống first, and says only what the server sent', async () => {
    serve([folder('empty', { isEmpty: true, updatedByName: 'Lan', updatedAt: '' })])
    await mount()
    expect(meta('empty')).toBe('Trống · Lan')
  })
})

describe('the empty, loading and drop states (web documents-empty-copy, documents-library-list)', () => {
  const folderTree = [
    { id: 'plans', title: 'Giáo án', kind: 'folder', parentId: null, children: [] },
  ]
  const title = () => host.querySelector('.dh-empty-state .dh-empty')?.textContent
  const hint = () => host.querySelector('.dh-empty-state .dh-empty-desc')?.textContent
  const folder = (id: string): DocumentsHomeDoc => ({
    id,
    workspaceId: 'ws-1',
    title: id,
    kind: 'folder',
    parentId: null,
    updatedAt: '2026-10-03T01:00:00.000Z',
  })

  it('an empty folder says so as the web does and offers a new folder', async () => {
    api.uniworkFolderTree!.mockImplementation(async () => ok(folderTree))
    await mount('workspace', { initialFolderId: 'plans' })
    expect(title()).toBe('Thư mục này chưa có gì')
    expect(hint()).toBe('Bấm Tạo mới phía trên, hoặc kéo thả tệp vào đây để tải lên.')
    expect(host.querySelector('.dh-empty-state svg')).not.toBeNull()
    expect(host.querySelector('.dh-empty-state button')?.textContent).toBe('Thư mục mới')
  })

  it('an empty workspace root says it has no documents, with no button', async () => {
    await mount()
    expect(title()).toBe('Workspace chưa có tài liệu')
    expect(host.querySelector('.dh-empty-state button')).toBeNull()
  })

  it('a root with folders only says nothing sits outside them', async () => {
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({ items: [folder('plans')], nextCursor: null }),
    )
    await mount()
    expect(title()).toBe('Không có tài liệu nào ngoài thư mục')
  })

  it('a collection screen says its title and what will show there', async () => {
    await mount('starred')
    expect(title()).toBe('Chưa gắn sao tài liệu nào')
    expect(hint()).toBe('Gắn sao từ menu ⋯ của một dòng để tìm lại nhanh.')
  })

  it('loads as six bars', async () => {
    api.uniworkListChildren!.mockImplementation(() => new Promise(() => {}))
    await mount()
    expect(host.querySelectorAll('.uw-pick-skel-row')).toHaveLength(6)
  })

  it('says under the table that files can be dropped', async () => {
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({
        items: [{ ...folder('a'), title: 'a.docx', kind: 'file', format: 'docx' }],
        nextCursor: null,
      }),
    )
    await mount()
    expect(host.querySelector('.dh-drop-hint')?.textContent).toBe(
      'Kéo thả tệp vào bảng để tải lên.',
    )
  })

  it('offers to choose files under a folder with a few items', async () => {
    api.uniworkFolderTree!.mockImplementation(async () => ok(folderTree))
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({
        items: [{ ...folder('a'), title: 'a.docx', kind: 'file', format: 'docx' }],
        nextCursor: null,
      }),
    )
    await mount('workspace', { initialFolderId: 'plans' })
    const row = host.querySelector('.dh-drop-row')!
    expect(row.textContent).toBe('Thả tệp hoặc thư mục vào đây·Chọn tệp')
    expect(row.querySelector('button')?.textContent).toBe('Chọn tệp')
    expect(host.querySelector('.dh-drop-hint')).toBeNull()
  })
})

describe('Danh sách or Lưới (web documents-grid, library-layout)', () => {
  const file = (id: string, day = '03'): DocumentsHomeDoc => ({
    id,
    workspaceId: 'ws-1',
    title: `${id}.docx`,
    kind: 'file',
    format: 'docx',
    parentId: null,
    updatedAt: `2026-10-${day}T01:00:00.000Z`,
    updatedByName: 'Trần Hà',
  })
  const serve = () =>
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({ items: [file('b', '02'), file('a', '05')], nextCursor: null }),
    )
  const layoutButton = (id: 'list' | 'grid') =>
    host.querySelector<HTMLButtonElement>(`.dh-layout [data-layout="${id}"]`)
  const cards = () => Array.from(host.querySelectorAll('.dh-grid-card'))

  it('the home and folders have the switch, a collection screen has none, the list is first', async () => {
    serve()
    await mount()
    expect(layoutButton('list')?.getAttribute('aria-pressed')).toBe('true')
    expect(layoutButton('grid')?.getAttribute('aria-label')).toBe('Lưới')
    expect(host.querySelector('.dh-doc-table')).not.toBeNull()
    await click(nav('recent'))
    expect(host.querySelector('.dh-layout')).toBeNull()
  })

  it("Lưới draws one card per document in the list's order, with its editor and date", async () => {
    serve()
    await mount()
    await click(layoutButton('grid'))
    expect(host.querySelector('.dh-doc-table')).toBeNull()
    expect(cards().map((c) => c.getAttribute('data-doc-id'))).toEqual(['a', 'b'])
    expect(cards()[0]!.querySelector('.dh-grid-name')?.textContent).toBe('a.docx')
    expect(cards()[0]!.querySelector('.dh-continue-by')?.textContent).toMatch(/^Trần Hà · /)
    expect(cards()[0]!.querySelector('button[aria-label="Thao tác cho a.docx"]')).not.toBeNull()
  })

  it('a card is selected from its box and the bulk bar counts it', async () => {
    serve()
    await mount()
    await click(layoutButton('grid'))
    await click(cards()[0]!.querySelector('input[type="checkbox"]'))
    expect(cards()[0]!.getAttribute('data-selected')).toBe('true')
    expect(host.querySelector('.dh-bulk-bar, [data-bulk-bar]')).not.toBeNull()
  })

  it('remembers the choice for this workspace', async () => {
    serve()
    await mount()
    await click(layoutButton('grid'))
    await act(async () => {
      root.unmount()
    })
    root = createRoot(host)
    await mount()
    expect(cards()).toHaveLength(2)
    await click(layoutButton('list'))
    expect(host.querySelector('.dh-doc-table')).not.toBeNull()
  })
})

describe('the folder header (web folder-view-parts FolderMeta)', () => {
  const tree = [{ id: 'plans', title: 'Giáo án', kind: 'folder', parentId: null, children: [] }]
  const file = (id: string, day: string, by: string): DocumentsHomeDoc => ({
    id,
    workspaceId: 'ws-1',
    title: `${id}.docx`,
    kind: 'file',
    format: 'docx',
    parentId: 'plans',
    updatedAt: `2026-10-${day}T01:00:00.000Z`,
    updatedByName: by,
    updatedById: by,
  })

  it('shows the latest editors once each and how many items the folder holds', async () => {
    api.uniworkFolderTree!.mockImplementation(async () => ok(tree))
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({
        items: [file('a', '01', 'Lan'), file('b', '05', 'Trần Hà'), file('c', '03', 'Lan')],
        nextCursor: null,
      }),
    )
    await mount('workspace', { initialFolderId: 'plans' })
    const meta = host.querySelector('.dh-head-meta')!
    expect(meta.querySelector('.dh-head-count')?.textContent).toBe('3 mục')
    expect(meta.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(
      'Người sửa gần đây: Trần Hà, Lan',
    )
  })

  it('is not on the workspace root', async () => {
    await mount()
    expect(host.querySelector('.dh-head-meta')).toBeNull()
  })
})

// web documents-library-row.tsx: only Chia sẻ, the star and ⋯ wait for the pointer
describe('a row under no pointer', () => {
  it('hides its ⋯ and the empty star, so Khôi phục, Bỏ lưu trữ and a filled star stay', () => {
    const css = readFileSync(
      resolve(__dirname, '../src/renderer/src/uniwork-home/documents-home.css'),
      'utf8',
    )
    const rules = [...css.matchAll(/([^{}]*dh-cell-actions[^{}]*)\{[^}]*opacity: 0;/g)]
    expect(rules).toHaveLength(1)
    expect(rules[0]![1]!.trim().endsWith(':is(.uw-row-menu, .dh-star-add, .dh-share-add)')).toBe(
      true,
    )
  })
})

describe('Gắn sao on the lists (web useDocumentFavorites, DocStarAction)', () => {
  const doc = (id: string): DocumentsHomeDoc => ({
    id,
    workspaceId: 'ws-1',
    title: `${id}.docx`,
    kind: 'file',
    parentId: null,
    updatedAt: '2026-10-03T01:00:00.000Z',
    myLevel: 'manage',
    canEdit: true,
    canManage: true,
  })
  const q = (sel: string) => host.querySelector<HTMLElement>(sel)
  const row = (id: string) => q(`.dh-doc-row[data-doc-id="${id}"]`)!
  const count = () =>
    sidebarSlot.querySelector('[data-nav="starred"] .dh-nav-count')?.textContent ?? null
  beforeEach(() => {
    // the lists carry no star: only the favorites route says which documents have one
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({ items: [doc('a'), doc('b')], nextCursor: null }),
    )
    // the server's stars: a star or unstar changes what the next read answers
    const starred = new Set(['a'])
    api.uniworkListFavorites!.mockImplementation(async () =>
      page([...starred].map((id) => ({ ...doc(id), favoritedAt: '2026-10-02T01:00:00.000Z' }))),
    )
    api.uniworkFavoriteDocument = vi.fn(async (id: string) => {
      starred.add(id)
      return ok({ favoritedAt: '2026-10-04T01:00:00.000Z' })
    })
    api.uniworkUnfavoriteDocument = vi.fn(async (id: string) => {
      starred.delete(id)
      return ok({})
    })
  })

  it('a starred row keeps its star, the others offer one, and the sidebar counts them', async () => {
    await mount()
    expect(row('a').querySelector('.dh-star-btn')!.getAttribute('aria-label')).toBe(
      'Bỏ gắn sao a.docx',
    )
    expect(row('b').querySelector('.dh-star-btn')).toBeNull()
    expect(row('b').querySelector('.dh-star-add')!.getAttribute('aria-label')).toBe(
      'Gắn sao b.docx',
    )
    expect(count()).toBe('1')
  })

  it('the two buttons star and unstar, and the count follows', async () => {
    await mount()
    await click(row('b').querySelector('.dh-star-add'))
    expect(api.uniworkFavoriteDocument).toHaveBeenCalledWith('b')
    expect(row('b').querySelector('.dh-star-btn')).not.toBeNull()
    expect(count()).toBe('2')
    await click(row('a').querySelector('.dh-star-btn'))
    expect(api.uniworkUnfavoriteDocument).toHaveBeenCalledWith('a')
    expect(row('a').querySelector('.dh-star-btn')).toBeNull()
    expect(count()).toBe('1')
  })

  // a read sent before the star was saved says the old stars: it must not win
  it('drops a read of the stars that a new star has overtaken', async () => {
    const stars = (ids: string[]) =>
      page(ids.map((id) => ({ ...doc(id), favoritedAt: '2026-10-02T01:00:00.000Z' })))
    let answer: (value: unknown) => void = () => {}
    api.uniworkListFavorites!.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    api.uniworkListFavorites!.mockImplementation(async () => stars(['a', 'b']))
    await mount()
    await click(row('b').querySelector('.dh-star-add'))
    await act(async () => {
      answer(stars(['a']))
    })
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve()
    })
    expect(row('b').querySelector('.dh-star-btn')).not.toBeNull()
    expect(count()).toBe('2')
  })

  // jsdom has no default action: a button is pressed only when no handler on the way up took the key
  // (Enter presses on keydown, Space on keyup, as a browser does)
  const press = async (key: 'Enter' | ' ') => {
    const target = document.activeElement as HTMLElement
    const send = (type: string) =>
      target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }))
    await act(async () => {
      const down = send('keydown')
      if (down && key === 'Enter') target.click()
      const up = send('keyup')
      if (down && up && key === ' ') target.click()
    })
    await flush()
  }

  // the same button, so the keyboard stays where it was
  it('keeps the focus on the star it was pressed on, in the list and on a card', async () => {
    for (const [layout, at] of [
      ['list', (id: string) => row(id)],
      ['grid', (id: string) => q(`.dh-grid-card[data-doc-id="${id}"]`)!],
    ] as const) {
      writeLayout('ws-1', layout)
      await mount()
      const button = at('b').querySelector<HTMLButtonElement>('.dh-star-add')!
      expect(button.getAttribute('aria-pressed')).toBe('false')
      button.focus()
      await press('Enter')
      expect(document.activeElement).toBe(button)
      expect(button.getAttribute('aria-pressed')).toBe('true')
      expect(button.getAttribute('aria-label')).toBe('Bỏ gắn sao b.docx')
      await press(' ')
      expect(document.activeElement).toBe(button)
      expect(button.getAttribute('aria-pressed')).toBe('false')
      await act(async () => {
        root.unmount()
      })
      root = createRoot(host)
    }
  })

  it('a folder card is starred from its menu and then carries the mark', async () => {
    api.uniworkListChildren!.mockImplementation(async () =>
      ok({
        items: [
          { ...doc('f'), title: 'Kế hoạch', kind: 'folder', canEdit: false, canManage: false },
        ],
        nextCursor: null,
      }),
    )
    const starred = new Set<string>()
    api.uniworkListFavorites!.mockImplementation(async () =>
      page([...starred].map((id) => ({ ...doc(id), favoritedAt: '2026-10-02T01:00:00.000Z' }))),
    )
    api.uniworkFavoriteDocument!.mockImplementation(async (id: string) => {
      starred.add(id)
      return ok({ favoritedAt: '2026-10-04T01:00:00.000Z' })
    })
    await mount()
    const card = () => q('.dh-folder-card[data-folder-id="f"]')!
    const entry = (id: string) =>
      document.querySelector<HTMLElement>(`[data-folder-action="${id}"]`)
    expect(card().querySelector('.dh-folder-star')).toBeNull()
    await click(card().querySelector('.uw-row-menu-btn'))
    await click(entry('star'))
    expect(api.uniworkFavoriteDocument).toHaveBeenCalledWith('f')
    expect(card().querySelector('.dh-folder-star')?.getAttribute('aria-label')).toBe('Đã gắn sao')
    await click(card().querySelector('.uw-row-menu-btn'))
    expect(entry('unstar')?.textContent).toBe('Bỏ gắn sao')
  })

  it('the row menu of a starred document offers to take the star off', async () => {
    await mount()
    await click(row('a').querySelector('.uw-row-menu-btn'))
    const items = Array.from(document.querySelectorAll('[role="menuitem"]')).map(
      (el) => el.textContent,
    )
    expect(items).toContain('Bỏ gắn sao')
    expect(items).not.toContain('Gắn sao')
  })

  it('the grid cards carry the star too', async () => {
    writeLayout('ws-1', 'grid')
    await mount()
    const card = (id: string) => q(`.dh-grid-card[data-doc-id="${id}"]`)!
    expect(card('a').querySelector('.dh-grid-menu .dh-star-btn')).not.toBeNull()
    expect(card('b').querySelector('.dh-grid-menu .dh-star-add')).not.toBeNull()
  })
})

describe('Tiếp tục keeps the server order for touches of the same moment (web continueCards)', () => {
  it('does not reorder them by id', () => {
    const touched = (id: string, at: string): DocumentsHomeDoc => ({
      id,
      workspaceId: 'ws-1',
      title: id,
      kind: 'file',
      parentId: null,
      updatedAt: at,
      lastActivity: { kind: 'opened', at },
    })
    const docs = [
      touched('c', '2026-10-03T01:00:00.000Z'),
      touched('a', '2026-10-03T01:00:00.000Z'),
      touched('b', '2026-10-04T01:00:00.000Z'),
    ]
    expect(continueDocsOf(docs).map((d) => d.id)).toEqual(['b', 'c', 'a'])
  })
})
