/**
 * @vitest-environment jsdom
 *
 * UNI-3045 (owner's order 31/12): the app's Documents home has the web's parts, in the web's order
 * and names (packages/views/documents). This file holds the header and the parts of the home.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UniworkResult, UniworkWorkspaceRef } from '../src/shared/home-api'
import { LocaleProvider } from '../src/renderer/src/locale'
import { DocumentsHome } from '../src/renderer/src/uniwork-home/DocumentsHome'
import type { DocumentsHomeSubViewId } from '../src/renderer/src/uniwork-home/documents-home-model'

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

async function mount(subView: DocumentsHomeSubViewId = 'workspace') {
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
