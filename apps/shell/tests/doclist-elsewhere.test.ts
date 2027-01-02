/**
 * @vitest-environment jsdom
 *
 * UNI-2047 B4: "Từ nơi khác" (the web's sidebar "From elsewhere") as its own sub-nav page. The page
 * is the shared DocList over the source files of the other modules (`uniworkListSources`): no
 * Chọn column (a source file cannot be selected) and no screen column (the app shows one workspace),
 * the type chips that apply to files, Người sửa = the file's owner, paging with Tải thêm, and the
 * loading / empty / error states. The workspace root lists them with the documents, as the web (UNI-3045, replacing UNI-2047 F-14).
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  UniworkResult,
  UniworkSourceFile,
  UniworkSourceListPage,
  UniworkWorkspaceRef,
} from '../src/shared/home-api'
import { LocaleProvider } from '../src/renderer/src/locale'
import { DocumentsHome } from '../src/renderer/src/uniwork-home/DocumentsHome'
import { sourceLocationOf } from '../src/renderer/src/uniwork-home/source-open-model'
import {
  fetchDocumentsHomePage,
  getDocumentsHomeNavEntry,
  sourceAuthorsOf,
  visibleDocumentsHomeNavEntries,
  type DocumentsHomeApiAdapter,
  type DocumentsHomeDoc,
  type DocumentsHomeSubViewId,
} from '../src/renderer/src/uniwork-home/documents-home-model'
import { columnsFor, defaultSort, isSortable } from '../src/renderer/src/doclist/columns'
import { DOCLIST_SORT_KEY, writeLayout } from '../src/renderer/src/doclist/persist'
import { screenOfSubView } from '../src/renderer/src/doclist/table-model'
import { openMore, pickType, typeChip } from './doclist-type-filter-fixture'
import { nobodyOnScreen, onScreen } from './uniwork-write-owner-person'

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

// Wednesday 2026-10-21 12:00 local
const NOW = new Date(2026, 9, 21, 12, 0, 0)
const iso = (y: number, m: number, d: number, h: number, min: number) =>
  new Date(y, m - 1, d, h, min, 0).toISOString()
const ok = <T>(value: T): UniworkResult<T> => ({ ok: true, value })

const source = (partial: Partial<UniworkSourceFile> & { id: string }): UniworkSourceFile => ({
  source: 'chat',
  parent: { kind: 'chat_channel', id: 'room-1', title: 'Phòng dự án' },
  name: `${partial.id}.pdf`,
  mimeType: 'application/pdf',
  extension: 'pdf',
  sizeBytes: 120_000,
  updatedAt: iso(2026, 10, 21, 9, 5),
  owner: { id: 'u-minh', name: 'Minh Trần' },
  canOpenInApp: false,
  canSave: true,
  ...partial,
})

const SOURCES = [
  source({ id: 's-new', updatedAt: iso(2026, 10, 21, 9, 5) }),
  source({
    id: 's-old',
    name: 'bao-cao.docx',
    extension: 'docx',
    updatedAt: iso(2026, 10, 18, 10, 0),
    sizeBytes: 5_000,
    owner: { id: 'u-lan', name: 'Lan Nguyễn' },
  }),
]

describe('the model: the Từ nơi khác page', () => {
  it('is a nav entry of the sources route, listed last, in the web wording', () => {
    const entry = getDocumentsHomeNavEntry('elsewhere')
    expect(entry.id).toBe('elsewhere')
    expect(entry.available).toBe(true)
    expect(entry.source).toBe('sources')
    expect(entry.labelKey).toBe('dlNavElsewhere')
    const ids = visibleDocumentsHomeNavEntries().map((e) => e.id)
    expect(ids[ids.length - 1]).toBe('elsewhere')
  })

  it('has its own screen with the workspace columns minus Chọn: no screen column, nothing to select', () => {
    expect(screenOfSubView('elsewhere')).toBe('elsewhere')
    expect(columnsFor('elsewhere')).toEqual(['name', 'access', 'updated', 'actions'])
    // narrow: Ai thấy hides, as on the workspace list
    expect(columnsFor('elsewhere', 500)).toEqual(['name', 'updated', 'actions'])
    expect(defaultSort('elsewhere')).toEqual({ column: 'updated', dir: 'desc' })
    expect(isSortable('elsewhere', 'name')).toBe(true)
    expect(isSortable('elsewhere', 'updated')).toBe(true)
    expect(isSortable('elsewhere', 'size')).toBe(false)
    expect(isSortable('elsewhere', 'editor')).toBe(false)
    expect(isSortable('elsewhere', 'starred')).toBe(false)
  })

  it('reads no document route (the page lists source files only)', async () => {
    const api = {
      uniworkListChildren: vi.fn(),
      uniworkListDocuments: vi.fn(),
      uniworkListSources: vi.fn(),
    }
    const res = await fetchDocumentsHomePage(api as unknown as DocumentsHomeApiAdapter, {
      workspaceId: 'ws-1',
      subView: 'elsewhere',
      folderId: null,
      filters: {},
    })
    expect(res.result).toEqual({ ok: true, value: { items: [], nextCursor: null } })
    expect(api.uniworkListChildren).not.toHaveBeenCalled()
    expect(api.uniworkListDocuments).not.toHaveBeenCalled()
    expect(api.uniworkListSources).not.toHaveBeenCalled()
  })

  it('names the Người sửa options after the file owners, once each, never an id', () => {
    expect(
      sourceAuthorsOf([
        ...SOURCES,
        source({ id: 'again', owner: { id: 'u-minh', name: 'Minh Trần' } }),
        source({ id: 'nobody', owner: null }),
        source({ id: 'blank', owner: { id: 'u-x', name: '  ' } }),
      ]),
    ).toEqual([
      { id: 'u-minh', name: 'Minh Trần' },
      { id: 'u-lan', name: 'Lan Nguyễn' },
    ])
  })
})

describe('DocumentsHome: the Từ nơi khác screen', () => {
  let host: HTMLDivElement
  let sidebarSlot: HTMLDivElement
  let root: Root
  let api: Record<string, ReturnType<typeof vi.fn>>
  let sources: (q: Record<string, unknown>) => Promise<UniworkResult<UniworkSourceListPage>>
  const workspaces: UniworkWorkspaceRef[] = [{ id: 'ws-1', name: 'Công ty', slug: 'uniwork' }]

  async function flush(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await Promise.resolve()
      })
    }
  }

  const baseApi = (): Record<string, ReturnType<typeof vi.fn>> => {
    const empty = () => ok({ documents: [], nextCursor: null })
    return {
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
      uniworkListFavorites: vi.fn(async () => empty()),
      uniworkListSharedWithMe: vi.fn(async () => empty()),
      uniworkListSharedByMe: vi.fn(async () => empty()),
      uniworkListTrash: vi.fn(async () => empty()),
      uniworkListShelved: vi.fn(async () => empty()),
      uniworkListSources: vi.fn((q: Record<string, unknown>) => sources(q)),
      uniworkSaveSource: vi.fn(async () => ok({ id: 'd-new' })),
      uniworkSearchDocuments: vi.fn(async () => ok({ items: [], nextCursor: null })),
      onUniworkTreeChanged: vi.fn(() => () => {}),
      onUniworkDocRenamed: vi.fn(() => () => {}),
      onUniworkUploadProgress: vi.fn(() => () => {}),
    }
  }

  let onOpenDocument: ReturnType<typeof vi.fn>

  const install = (next: Record<string, ReturnType<typeof vi.fn>>) => {
    api = next
    ;(window as unknown as { aiOffice: unknown; home: unknown }).aiOffice = api
    ;(window as unknown as { aiOffice: unknown; home: unknown }).home = api
  }

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('genoffice.lang', 'vi')
    document.documentElement.lang = 'vi'
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    sources = async () => ok({ items: SOURCES, nextCursor: null })
    onOpenDocument = vi.fn()
    install(baseApi())
    host = document.createElement('div')
    sidebarSlot = document.createElement('div')
    document.body.appendChild(sidebarSlot)
    document.body.appendChild(host)
    root = createRoot(host)
    onScreen('acc_1', 'org_a')
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    nobodyOnScreen()
    host.remove()
    sidebarSlot.remove()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  async function mount(subView: DocumentsHomeSubViewId = 'elsewhere', lang: 'vi' | 'en' = 'vi') {
    await act(async () => {
      root.render(
        createElement(
          LocaleProvider,
          { initial: lang },
          createElement(DocumentsHome, {
            workspaceId: 'ws-1',
            workspaces,
            onOpenDocument,
            sidebarHost: sidebarSlot,
            initialSubView: subView,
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
  const lastCall = (fn: string) => {
    const calls = api[fn]!.mock.calls
    return calls[calls.length - 1]?.[0] as Record<string, unknown>
  }
  const sourceIds = () =>
    Array.from(host.querySelectorAll('[role="row"][data-source-id]')).map((el) =>
      el.getAttribute('data-source-id'),
    )
  const navLabels = () =>
    Array.from(sidebarSlot.querySelectorAll('.dh-nav-label')).map((el) => el.textContent)
  const headers = () =>
    Array.from(host.querySelectorAll('[role="columnheader"]')).map((el) =>
      el.getAttribute('data-col'),
    )
  const pick = async (name: string, value: string) => {
    await openMore(host)
    const el = host.querySelector<HTMLSelectElement>(`select[data-filter="${name}"]`)!
    await act(async () => {
      el.value = value
      el.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await flush()
  }

  it('opens Từ nơi khác from its sidebar section (From elsewhere in English), no longer a sub-nav item', async () => {
    await mount('workspace')
    expect(navLabels()).not.toContain('Từ nơi khác')
    expect(sidebarSlot.querySelector('[data-nav="elsewhere"]')).toBeNull()
    const entry = sidebarSlot.querySelector('.dl-side-sources [data-source="chat"]')
    await click(entry)
    expect(lastCall('uniworkListSources')).toEqual({ workspaceId: 'ws-1', source: 'chat' })
    expect(sourceIds()).toEqual(['s-new', 's-old'])
    // one module picked names the page (web)
    expect(host.querySelector('.dh-title')?.textContent).toBe('Trò chuyện')

    await act(async () => {
      root.unmount()
    })
    root = createRoot(host)
    localStorage.setItem('genoffice.lang', 'en')
    await mount('elsewhere', 'en')
    expect(host.querySelector('.dh-title')?.textContent).toBe('From elsewhere')
    expect(host.querySelector('.dh-subtitle')?.textContent).toBe(
      'Files sent in Chat, Meetings, Email and Tasks of this workspace',
    )
  })

  it('reads the sources route only: no document list, no children, the workspace and nothing else at first', async () => {
    await mount('elsewhere')
    expect(api.uniworkListSources).toHaveBeenCalledTimes(1)
    expect(lastCall('uniworkListSources')).toEqual({ workspaceId: 'ws-1' })
    expect(api.uniworkListChildren).not.toHaveBeenCalled()
    expect(api.uniworkListDocuments).not.toHaveBeenCalled()
    expect(sourceIds()).toEqual(['s-new', 's-old'])
  })

  it('draws the web table: Tên · Ai thấy (a dash) · Sửa gần nhất (who and when) · Thao tác, no Chọn', async () => {
    await mount('elsewhere')
    expect(host.querySelector('[role="table"]')).not.toBeNull()
    expect(headers()).toEqual(['name', 'access', 'updated', 'actions'])
    expect(
      host.querySelector('[data-source-id="s-old"] .dh-cell-access')?.textContent?.trim(),
    ).toBe('—')
    expect(host.querySelector('input[type="checkbox"]')).toBeNull()
    expect(host.querySelector('.dh-subtitle')?.textContent).toBe(
      'Tệp được gửi trong Trò chuyện, Cuộc họp, Email và Công việc của workspace này',
    )
    const row = host.querySelector('[data-source-id="s-old"]')!
    expect(row.textContent).toContain('bao-cao.docx')
    expect(row.textContent).toContain('Lan Nguyễn')
  })

  it('sorts by the header on the loaded rows (Tên) and keeps the sort apart from the workspace list', async () => {
    await mount('elsewhere')
    // default: Cập nhật newest first
    expect(sourceIds()).toEqual(['s-new', 's-old'])
    const name = host.querySelector('[role="columnheader"][data-col="name"] button')
    await click(name)
    // ascending by name: "bao-cao.docx" before "s-new.pdf"
    expect(sourceIds()).toEqual(['s-old', 's-new'])
    // and the server is asked again, for the files it has not sent yet
    expect(api.uniworkListSources).toHaveBeenCalledTimes(2)
    expect(localStorage.getItem(DOCLIST_SORT_KEY) ?? '').not.toContain('"workspace"')
  })

  it('a type pick goes to the server as `types`, every chip as the web; Người sửa and Cập nhật narrow the loaded rows', async () => {
    await mount('elsewhere')
    await pickType(host, 'pdf')
    expect(typeChip(host, 'page')).not.toBeNull()
    expect(typeChip(host, 'docx')).not.toBeNull()
    expect(lastCall('uniworkListSources')).toMatchObject({ workspaceId: 'ws-1', types: ['pdf'] })
    // the authors are the file owners
    await openMore(host)
    const options = Array.from(
      host.querySelectorAll<HTMLOptionElement>('select[data-filter="updatedBy"] option'),
    ).map((o) => o.textContent)
    expect(options).toEqual(expect.arrayContaining(['Minh Trần', 'Lan Nguyễn']))
    await pickType(host, 'all')
    await pick('updatedBy', 'u-lan')
    expect(sourceIds()).toEqual(['s-old'])
    expect(lastCall('uniworkListSources')).not.toHaveProperty('updatedBy')
    await pick('updatedBy', '')
    await pick('updatedFrom', '24h')
    expect(sourceIds()).toEqual(['s-new'])
  })

  it('takes the module as its title when one tile is picked, as the web', async () => {
    await mount('elsewhere')
    expect(host.querySelector('.dh-title')?.textContent).toBe('Từ nơi khác')
    await click(sidebarSlot.querySelector('.dl-side-tile[data-tone="blue"]'))
    expect(host.querySelector('.dh-title')?.textContent).toBe('Trò chuyện')
    await click(sidebarSlot.querySelector('.dl-side-tile[data-tone="violet"]'))
    expect(host.querySelector('.dh-title')?.textContent).toBe('Cuộc họp')
  })

  it('pages: Tải thêm asks for the next cursor and appends', async () => {
    sources = async (q) =>
      q.cursor
        ? ok({
            items: [source({ id: 's-more', updatedAt: iso(2026, 10, 1, 8, 0) })],
            nextCursor: null,
          })
        : ok({ items: SOURCES, nextCursor: 'cur-1' })
    await mount('elsewhere')
    expect(sourceIds()).toEqual(['s-new', 's-old'])
    const more = host.querySelector<HTMLButtonElement>('.uw-pick-more')
    expect(more).not.toBeNull()
    await click(more)
    expect(lastCall('uniworkListSources')).toMatchObject({ cursor: 'cur-1' })
    expect(sourceIds()).toEqual(['s-new', 's-old', 's-more'])
    expect(host.querySelector('.uw-pick-more')).toBeNull()
  })

  it('shows a loading state, then an empty one in words', async () => {
    let release: (v: UniworkResult<UniworkSourceListPage>) => void = () => {}
    sources = () => new Promise((resolve) => (release = resolve))
    await mount('elsewhere')
    expect(host.querySelector('[role="status"][aria-busy="true"]')).not.toBeNull()
    expect(sourceIds()).toEqual([])
    await act(async () => {
      release(ok({ items: [], nextCursor: null }))
    })
    await flush()
    expect(host.querySelector('[aria-busy="true"]')).toBeNull()
    expect(host.textContent).toContain('Chưa có file nào')
    expect(host.textContent).not.toMatch(/undefined|NaN/)
  })

  it('an empty list under a filter says nothing matches, not that there are no files', async () => {
    sources = async () => ok({ items: [], nextCursor: null })
    await mount('elsewhere')
    await pickType(host, 'pdf')
    expect(host.textContent).toContain('Không có tài liệu nào khớp bộ lọc')
  })

  it('an error answer (an older server) is the list error state with Thử lại, which asks again', async () => {
    sources = async () => ({ ok: false, error: 'not_found' })
    await mount('elsewhere')
    const alert = host.querySelector('[role="alert"]')
    expect(alert).not.toBeNull()
    expect(alert!.textContent).toMatch(/\S/)
    expect(sourceIds()).toEqual([])
    // UNI-2047 sidebar: the section is hidden while the route is not there, and back once it answers
    expect(sidebarSlot.querySelector('.dl-side-sources')).toBeNull()
    sources = async () => ok({ items: SOURCES, nextCursor: null })
    const retry = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Thử lại'),
    )
    if (retry) {
      await click(retry)
      expect(sourceIds()).toEqual(['s-new', 's-old'])
      expect(sidebarSlot.querySelector('.dl-side-sources')).not.toBeNull()
    }
  })

  it('a call that throws is the network error state, not a crash', async () => {
    sources = async () => {
      throw new Error('boom')
    }
    await mount('elsewhere')
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
    expect(sourceIds()).toEqual([])
  })

  it('has no Tạo nhanh row (nothing created here would show up in the list)', async () => {
    await mount('elsewhere')
    expect(host.querySelector('.dh-quick-row')).toBeNull()
  })

  it('a search lists the workspace hits as on every other screen, without the sources', async () => {
    await mount('elsewhere')
    const input = host.querySelector<HTMLInputElement>('.dh-search-input')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, 'hop dong')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await flush()
    expect(api.uniworkSearchDocuments).toHaveBeenCalled()
    expect(sourceIds()).toEqual([])
  })

  const doc = (id: string, updatedAt: string): DocumentsHomeDoc => ({
    id,
    workspaceId: 'ws-1',
    title: `${id}.docx`,
    format: 'docx',
    updatedAt,
    kind: 'file',
    parentId: null,
    myLevel: 'manage',
    canEdit: true,
    canManage: true,
  })
  const rowIds = () =>
    Array.from(host.querySelectorAll('.dh-doc-row[data-doc-id], .dh-doc-row[data-source-id]')).map(
      (el) => el.getAttribute('data-doc-id') ?? el.getAttribute('data-source-id'),
    )
  const children = (items: DocumentsHomeDoc[], nextCursor: string | null = null) =>
    api.uniworkListChildren!.mockImplementation(async () => ok({ items, nextCursor }))

  it('the workspace root lists them with the documents, newest first, as the web', async () => {
    children([doc('d-mid', iso(2026, 10, 20, 8, 0))])
    await mount('workspace')
    expect(api.uniworkListSources.mock.calls.map((c) => c[0])).toEqual([{ workspaceId: 'ws-1' }])
    expect(rowIds()).toEqual(['s-new', 'd-mid', 's-old'])
    expect(host.querySelector('.dh-docs-section .dh-section-count')!.textContent).toBe('3')
  })

  it('a row that is already a document is not listed twice', async () => {
    sources = async () =>
      ok({
        items: [source({ id: 's-minutes', documentId: 'd-minutes' }), SOURCES[0]!],
        nextCursor: null,
      })
    await mount('workspace')
    expect(sourceIds()).toEqual(['s-new'])
  })

  it('holds a file back until the documents that old are loaded, and Tải thêm asks both', async () => {
    api.uniworkListChildren!.mockImplementation(async (q: { cursor?: string }) =>
      q.cursor
        ? ok({ items: [doc('d-last', iso(2026, 10, 17, 8, 0))], nextCursor: null })
        : ok({ items: [doc('d-mid', iso(2026, 10, 20, 8, 0))], nextCursor: 'c1' }),
    )
    await mount('workspace')
    expect(rowIds()).toEqual(['s-new', 'd-mid'])
    await click(host.querySelector('.uw-pick-more'))
    expect(rowIds()).toEqual(['s-new', 'd-mid', 's-old', 'd-last'])
  })

  it('a header sort goes to the sources route too', async () => {
    children([doc('d-mid', iso(2026, 10, 20, 8, 0))])
    await mount('workspace')
    await click(host.querySelector('[role="columnheader"][data-col="name"] button'))
    expect(lastCall('uniworkListSources')).toMatchObject({ sort: 'name', order: 'asc' })
    expect(rowIds()).toEqual(['s-old', 'd-mid', 's-new'])
  })

  it('the files stay while the list is read again', async () => {
    let told: ((ev: { workspaceId: string }) => void) | undefined
    api.onUniworkTreeChanged!.mockImplementation((cb: typeof told) => {
      told = cb
      return () => {}
    })
    await mount('workspace')
    sources = () => new Promise(() => {})
    await act(async () => told!({ workspaceId: 'ws-1' }))
    await flush()
    expect(sourceIds()).toEqual(['s-new', 's-old'])
  })

  it('a sources read that fails leaves the documents as they are', async () => {
    sources = async () => ({ ok: false, error: 'server_error' })
    children([doc('d-mid', iso(2026, 10, 20, 8, 0))])
    await mount('workspace')
    expect(rowIds()).toEqual(['d-mid'])
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('a UniNote pick asks for no files', async () => {
    await mount('workspace')
    api.uniworkListSources.mockClear()
    await pickType(host, 'page')
    await flush()
    expect(api.uniworkListSources).not.toHaveBeenCalled()
    expect(sourceIds()).toEqual([])
  })

  it('an open folder lists none of them', async () => {
    await mount('my-folder')
    expect(sourceIds()).toEqual([])
  })

  // a meeting's minutes are a page and a document sent into chat is that document (web
  // `sourceOpenAction`): each is opened by its id, there are no bytes of the module to take
  const asDocuments = () => {
    sources = async () =>
      ok({
        items: [
          source({
            id: 's-minutes',
            source: 'meeting',
            name: 'Biên bản họp tuần',
            extension: '',
            mimeType: '',
            sizeBytes: 0,
            documentId: 'd-minutes',
            kind: 'page',
            canSave: false,
          }),
          source({
            id: 's-shared',
            name: 'ke-hoach.docx',
            extension: 'docx',
            updatedAt: iso(2026, 10, 18, 10, 0),
            documentId: 'd-shared',
            canOpenInApp: true,
            canSave: false,
          }),
        ],
        nextCursor: null,
      })
    api.uniworkOpenNote = vi.fn(async () => true)
    api.uniworkDocumentProperties = vi.fn(async (documentId: string) =>
      ok({ documentId, workspaceId: 'ws-1', title: 'Biên bản họp tuần' }),
    )
    api.uniworkOpenSource = vi.fn(async () => ok({}))
    api.uniworkDownloadSource = vi.fn(async () => ok({ path: null }))
  }
  const nameButton = (id: string) =>
    host.querySelector<HTMLButtonElement>(`[data-source-id="${id}"] .dh-doc-open`)
  const menuOf = async (id: string) => {
    await click(host.querySelector(`[data-source-id="${id}"] .uw-row-menu-btn`))
    return Array.from(document.querySelectorAll('[data-folder-action]')).map((el) => [
      el.getAttribute('data-folder-action'),
      el.textContent,
    ])
  }

  it('a row that is a document opens it by its id, and offers no download', async () => {
    asDocuments()
    await mount()
    await click(nameButton('s-minutes'))
    expect(api.uniworkOpenNote).toHaveBeenCalledWith('ws-1', 'd-minutes')
    await click(nameButton('s-shared'))
    expect(onOpenDocument.mock.calls.map((c) => [c[0].id, c[0].title])).toEqual([
      ['d-shared', 'ke-hoach.docx'],
    ])
    expect(api.uniworkDownloadSource).not.toHaveBeenCalled()
    expect(api.uniworkOpenSource).not.toHaveBeenCalled()
    expect(await menuOf('s-minutes')).toEqual([['open', 'Mở']])
  })

  // the source row names no workspace, and main opens a page only in its own
  it('opens a page of another workspace in that workspace', async () => {
    asDocuments()
    api.uniworkDocumentProperties!.mockImplementation(async (documentId: string) =>
      ok({ documentId, workspaceId: 'ws-2', title: 'Biên bản họp tuần' }),
    )
    await mount()
    await click(nameButton('s-minutes'))
    expect(api.uniworkDocumentProperties).toHaveBeenCalledWith('d-minutes')
    expect(api.uniworkOpenNote.mock.calls).toEqual([['ws-2', 'd-minutes']])
  })

  it('says so when the page cannot be read, and opens nothing', async () => {
    asDocuments()
    api.uniworkDocumentProperties!.mockImplementation(async () => ({
      ok: false,
      error: 'not_found',
    }))
    await mount()
    await click(nameButton('s-minutes'))
    expect(api.uniworkOpenNote).not.toHaveBeenCalled()
    expect(document.querySelector('[role="alert"]')).not.toBeNull()
  })

  // two pages of files under a person filter: the bound comes from the files loaded, matching or
  // not, and Tải thêm follows the cursor of the list on screen
  it('keeps the order over two source pages with a person filter on', async () => {
    const hoa = (id: string, at: string) => ({
      ...doc(id, at),
      updatedById: 'u-hoa',
      updatedByName: 'Hoa Lê',
    })
    const byHoa = (id: string, at: string) =>
      source({ id, updatedAt: at, owner: { id: 'u-hoa', name: 'Hoa Lê' } })
    // d-mid lies between the last file loaded (18th) and the last one of hers (19th)
    children([
      hoa('d-new', iso(2026, 10, 20, 8, 0)),
      hoa('d-mid', iso(2026, 10, 18, 12, 0)),
      hoa('d-last', iso(2026, 10, 15, 9, 0)),
    ])
    sources = async () =>
      lastCall('uniworkListSources').cursor === 'files-2'
        ? ok({ items: [byHoa('s-older', iso(2026, 10, 14, 9, 0))], nextCursor: null })
        : ok({
            items: [byHoa('s-hoa', iso(2026, 10, 19, 9, 0)), SOURCES[1]!],
            nextCursor: 'files-2',
          })
    await mount('workspace')
    await pick('updatedBy', 'u-hoa')
    // d-last is older than the last file loaded (bao-cao.docx, not hers): it waits
    expect(rowIds()).toEqual(['d-new', 's-hoa', 'd-mid'])
    await click(host.querySelector('.uw-pick-more'))
    expect(lastCall('uniworkListSources')).toMatchObject({ cursor: 'files-2' })
    expect(rowIds()).toEqual(['d-new', 's-hoa', 'd-mid', 'd-last', 's-older'])
  })

  it('the grid shows them as cards that open or download, with nothing to select', async () => {
    writeLayout('ws-1', 'grid')
    children([doc('d-mid', iso(2026, 10, 20, 8, 0))])
    await mount('workspace')
    const cards = Array.from(host.querySelectorAll('.dh-grid-card'))
    expect(
      cards.map((el) => el.getAttribute('data-doc-id') ?? el.getAttribute('data-source-id')),
    ).toEqual(['s-new', 'd-mid', 's-old'])
    const card = cards[0]!
    expect(card.querySelector('.dh-grid-name')!.textContent).toBe('s-new.pdf')
    expect(card.querySelector('.dh-continue-by')!.textContent).toContain('Minh Trần')
    expect(card.querySelector('input[type="checkbox"]')).toBeNull()
    expect(card.querySelector('.dh-grid-menu button')).not.toBeNull()
  })
  // a later page may hold the file that sorts first: the sort is the server's (web sourcesSortParams)
  it('sends a header sort on Từ nơi khác to the server too', async () => {
    await mount()
    await click(host.querySelector('[role="columnheader"][data-col="name"] button'))
    expect(lastCall('uniworkListSources')).toMatchObject({ sort: 'name', order: 'asc' })
    await click(host.querySelector('[role="columnheader"][data-col="updated"] button'))
    expect(lastCall('uniworkListSources')).toMatchObject({ sort: 'updated', order: 'desc' })
  })

  // the bound is the last file loaded, matching or not (web mergeSorted, then the filters)
  it('holds old documents back under a person who has no file on the first page', async () => {
    const hoa = (id: string, at: string) => ({
      ...doc(id, at),
      updatedById: 'u-hoa',
      updatedByName: 'Hoa Lê',
    })
    children([hoa('d-new', iso(2026, 10, 20, 8, 0)), hoa('d-last', iso(2026, 10, 15, 9, 0))])
    sources = async () => ok({ items: SOURCES, nextCursor: 'more-files' })
    await mount('workspace')
    expect(rowIds()).toEqual(['s-new', 'd-new', 's-old'])
    await pick('updatedBy', 'u-hoa')
    expect(rowIds()).toEqual(['d-new'])
  })

  // the cursor on screen is the old list's while the first page is read again
  it('asks for no further files while the list is read again', async () => {
    let told: ((ev: { workspaceId: string }) => void) | undefined
    api.onUniworkTreeChanged!.mockImplementation((cb: (ev: { workspaceId: string }) => void) => {
      told = cb
      return () => {}
    })
    children([doc('d-mid', iso(2026, 10, 20, 8, 0))])
    sources = async () => ok({ items: SOURCES, nextCursor: 'more-files' })
    await mount('workspace')
    sources = () => new Promise(() => {})
    await act(async () => {
      told!({ workspaceId: 'ws-1' })
    })
    await flush()
    const more = host.querySelector<HTMLButtonElement>('.uw-pick-more')
    if (more) await click(more)
    expect(api.uniworkListSources.mock.calls.some((c) => 'cursor' in (c[0] as object))).toBe(false)
  })
  // the table has no size column there: the name says it (web documents-library-row)
  // the web's line under the name: a channel or a person's messages first, else the other unit
  it('names the other unit of a file of a task given between two units', () => {
    const unit = { id: 'unit-1', name: 'Ban Điều hành' }
    const task = { kind: 'task', id: 't-1', title: 'Rà soát hồ sơ' }
    expect(sourceLocationOf(source({ id: 'a', source: 'task', parent: task, unit }))).toBe(
      'Ban Điều hành',
    )
    expect(sourceLocationOf(source({ id: 'b', source: 'task', parent: task }))).toBeNull()
    expect(sourceLocationOf(source({ id: 'c', unit }))).toBe('#Phòng dự án')
    const dm = { kind: 'chat_dm', id: 'dm-1', title: '' }
    expect(sourceLocationOf(source({ id: 'd', parent: dm, unit }))).toBeNull()
  })

  it('says the size with the name, for the pointer and for a screen reader', async () => {
    await mount()
    const button = host.querySelector<HTMLButtonElement>('[data-source-id="s-old"] .dh-doc-open')!
    expect(button.title).toBe('bao-cao.docx\n4,9 KB')
    const hint = document.getElementById(button.getAttribute('aria-describedby') ?? '')
    expect(hint?.textContent).toBe('4,9 KB')
  })

  describe('Lưu vào thư mục (UNI-3045)', () => {
    const FILES = [
      source({ id: 's-yes' }),
      source({ id: 's-no', canSave: false }),
      // an older server says nothing
      source({ id: 's-absent', canSave: undefined as unknown as boolean }),
    ]
    beforeEach(() => {
      sources = async () => ok({ items: FILES, nextCursor: null })
      api.uniworkFolderTree!.mockImplementation(async () =>
        ok([
          {
            id: 'f-hd',
            parentId: null,
            title: 'Hợp đồng',
            position: 1,
            kind: 'folder',
            isSystem: false,
            children: [],
          },
        ]),
      )
    })
    const actions = async (id: string) => {
      await click(host.querySelector(`[data-source-id="${id}"] .uw-row-menu-btn`))
      const ids = Array.from(document.querySelectorAll('[data-folder-action]'), (el) =>
        el.getAttribute('data-folder-action'),
      )
      await click(document.body)
      return ids
    }
    const openPicker = async (id = 's-yes') => {
      await click(host.querySelector(`[data-source-id="${id}"] .uw-row-menu-btn`))
      await click(document.querySelector('[data-folder-action="save"]'))
    }
    const confirm = () => document.querySelector<HTMLButtonElement>('.uwf-picker-confirm')

    it('is offered only for a file the server says it can copy', async () => {
      await mount()
      expect(await actions('s-yes')).toContain('save')
      expect(await actions('s-no')).not.toContain('save')
      expect(await actions('s-absent')).not.toContain('save')
    })

    // Từ nơi khác is a list only: the grid of the same files is the workspace root's
    it('is offered on the grid cards by the same rule', async () => {
      writeLayout('ws-1', 'grid')
      await mount('workspace')
      expect(await actions('s-yes')).toContain('save')
      expect(await actions('s-no')).not.toContain('save')
      await click(host.querySelector('.uw-row-menu-btn'))
    })

    it('puts the copy in the folder picked, says so and reads the list again', async () => {
      await mount()
      const reads = api.uniworkListSources!.mock.calls.length
      await openPicker()
      const dialog = document.querySelector('.uwf-picker')!
      expect(dialog.textContent).toContain('Lưu vào thư mục')
      expect(dialog.textContent).toContain(
        'Tạo bản sao của s-yes.pdf trong Tài liệu. File gốc vẫn ở chỗ cũ.',
      )
      await click(
        Array.from(dialog.querySelectorAll('[role="treeitem"]'))
          .find((row) => row.textContent?.includes('Hợp đồng'))!
          .querySelector('.uwf-tree-row') ??
          Array.from(dialog.querySelectorAll('[role="treeitem"]')).find((row) =>
            row.textContent?.includes('Hợp đồng'),
          ),
      )
      expect(confirm()!.textContent).toBe('Lưu')
      await click(confirm())
      expect(api.uniworkSaveSource!.mock.calls).toEqual([
        [
          {
            workspaceId: 'ws-1',
            sourceId: 's-yes',
            folderId: 'f-hd',
            idempotencyKey: expect.any(String),
            accountId: 'acc_1',
            organizationId: 'org_a',
          },
        ],
      ])
      expect(document.querySelector('.uwf-picker')).toBeNull()
      expect(host.textContent).toContain('Đã lưu bản sao vào Tài liệu.')
      expect(api.uniworkListSources!.mock.calls.length).toBeGreaterThan(reads)
    })

    it('saves once however often it is pressed while it runs', async () => {
      let answer!: (value: unknown) => void
      api.uniworkSaveSource!.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
      await mount()
      await openPicker()
      const button = confirm()!
      await act(async () => {
        button.click()
        button.click()
      })
      await flush()
      await openPicker()
      if (confirm()) await click(confirm())
      expect(api.uniworkSaveSource).toHaveBeenCalledTimes(1)
      await act(async () => {
        answer(ok({ id: 'd-new' }))
      })
      await flush()
    })

    it.each([
      ['source_not_saveable', 'File này không thể lưu bản sao vào Tài liệu.'],
      ['permission_revoked', 'Bạn không có quyền thực hiện thao tác này.'],
      ['server_error', 'Không thể lưu file vào thư mục. Thử lại.'],
    ])('says why the server refused: %s', async (error, words) => {
      api.uniworkSaveSource!.mockImplementation(async () => ({ ok: false, error }))
      await mount()
      await openPicker()
      await click(confirm())
      expect(host.textContent).toContain(words)
      expect(host.textContent).not.toContain('Đã lưu bản sao')
      // the same request tried again carries the same key
      await openPicker()
      await click(confirm())
      const keys = api.uniworkSaveSource!.mock.calls.map((c) => c[0].idempotencyKey)
      expect(keys).toHaveLength(2)
      expect(keys[1]).toBe(keys[0])
    })

    it('says nothing of a save that ends after another workspace is on screen', async () => {
      let answer!: (value: unknown) => void
      api.uniworkSaveSource!.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
      await mount()
      await openPicker()
      await click(confirm())
      await act(async () => {
        root.render(
          createElement(
            LocaleProvider,
            { initial: 'vi' },
            createElement(DocumentsHome, {
              workspaceId: 'ws-2',
              workspaces,
              onOpenDocument,
              sidebarHost: sidebarSlot,
              initialSubView: 'elsewhere',
            }),
          ),
        )
      })
      await flush()
      await act(async () => {
        answer(ok({ id: 'd-new' }))
      })
      await flush()
      expect(host.textContent).not.toContain('Đã lưu bản sao')
    })

    it('is not offered by a shell without the call', async () => {
      delete api.uniworkSaveSource
      await mount()
      expect(await actions('s-yes')).not.toContain('save')
    })
  })
})
