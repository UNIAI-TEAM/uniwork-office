/**
 * @vitest-environment jsdom
 *
 * UNI-3045: what the app drew apart from the web in the side-by-side pictures: My Folder as a
 * row, the line under a name on a collection screen, which rows take a checkbox, and the small
 * marks (one-letter faces, the plain folder card, the Restore mark).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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
  updatedByName: 'Nguyễn Lan Anh',
  sizeBytes: 2_969,
  canEdit: true,
  canManage: true,
  ...partial,
})
const folder = (id: string, extra: Partial<DocumentsHomeDoc> = {}) =>
  doc({ id, title: id, kind: 'folder', format: '', sizeBytes: undefined, ...extra })
const node = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
  id,
  parentId: null,
  title,
  position: 0,
  kind: 'folder',
  isSystem: false,
  children: [],
  ...extra,
})
const mine = () => folder('f-mine', { title: 'My Folder', systemKind: 'my_folder' })
const opened = { kind: 'opened' as const, at: iso(21, 8) }

describe('DocumentsHome: rows and marks as the web', () => {
  let host: HTMLDivElement
  let sidebarSlot: HTMLDivElement
  let root: Root
  let api: Record<string, ReturnType<typeof vi.fn>>
  let lists: { recent: DocumentsHomeDoc[]; shared: DocumentsHomeDoc[]; trash: DocumentsHomeDoc[] }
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
    localStorage.setItem('uniwork.wb.doclist.layout', JSON.stringify({ 'ws-1:shared': 'list' }))
    document.documentElement.lang = 'vi'
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    lists = { recent: [], shared: [], trash: [] }
    const page = (documents: DocumentsHomeDoc[]) => ok({ documents, nextCursor: null })
    api = {
      uniworkFolderTree: vi.fn(async () =>
        ok([
          node('f-mine', 'My Folder', { kind: 'my_folder', isSystem: true }),
          node('f-deals', 'Hợp đồng'),
        ]),
      ),
      uniworkEnsureMyFolder: vi.fn(async () =>
        ok(node('f-mine', 'My Folder', { kind: 'my_folder', isSystem: true })),
      ),
      uniworkListChildren: vi.fn(async () => ok({ items: [], nextCursor: null })),
      uniworkListDocuments: vi.fn(async () => page(lists.recent)),
      uniworkListSharedWithMe: vi.fn(async () => page(lists.shared)),
      uniworkListSharedByMe: vi.fn(async () => page([])),
      uniworkListFavorites: vi.fn(async () => page([])),
      uniworkListTrash: vi.fn(async () => page(lists.trash)),
      uniworkListShelved: vi.fn(async () => page([])),
      uniworkRestoreDocument: vi.fn(async () => ok({})),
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
    host.remove()
    sidebarSlot.remove()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  async function mount(subView: DocumentsHomeSubViewId) {
    await act(async () => {
      root.render(
        createElement(
          LocaleProvider,
          { initial: 'vi' },
          createElement(DocumentsHome, {
            workspaceId: 'ws-1',
            workspaces,
            viewerName: 'Nguyễn Lan Anh',
            onOpenDocument: vi.fn(),
            sidebarHost: sidebarSlot,
            initialSubView: subView,
          }),
        ),
      )
    })
    await flush()
  }
  const row = (id: string) => host.querySelector<HTMLElement>(`.dh-doc-row[data-doc-id="${id}"]`)!
  const nameOf = (id: string) => row(id).querySelector('.dh-cell-name')!.textContent
  const sublineOf = (id: string) => row(id).querySelector('.dh-doc-subpath')?.textContent ?? null

  it('My Folder as a row has its local name, no checkbox and no Move or Trash', async () => {
    lists.recent = [{ ...mine(), lastActivity: opened }, doc({ id: 'd1', lastActivity: opened })]
    await mount('recent')
    expect(nameOf('f-mine')).toContain('Thư mục của tôi')
    expect(nameOf('f-mine')).not.toContain('My Folder')
    expect(row('f-mine').querySelector('input.dh-check')).toBeNull()
    expect(row('d1').querySelector('input.dh-check')).not.toBeNull()
    await act(async () => {
      row('f-mine').querySelector<HTMLButtonElement>('.uw-row-menu-btn')!.click()
    })
    await flush()
    const actions = Array.from(document.querySelectorAll('[data-folder-action]')).map((el) =>
      el.getAttribute('data-folder-action'),
    )
    for (const id of ['rename', 'move', 'trash', 'copy-link', 'shelve']) {
      expect(actions).not.toContain(id)
    }
  })

  it('says the folder under a name on Chia sẻ, and nothing for the root or an unknown one', async () => {
    const by = { byId: 'u', byKind: 'human', byName: 'Tú', at: iso(21, 8) }
    lists.shared = [
      doc({ id: 'in', parentId: 'f-deals', shared: by, workspaceName: 'Công ty' }),
      doc({ id: 'top', shared: by, workspaceName: 'Công ty' }),
      doc({ id: 'far', workspaceId: 'ws-2', parentId: 'f-x', shared: by, workspaceName: 'Kho' }),
    ]
    await mount('shared-with-me')
    expect(sublineOf('in')).toBe('Hợp đồng')
    expect(sublineOf('top')).toBeNull()
    expect(sublineOf('far')).toBeNull()
  })

  it('says it in Thùng rác too, with a mark on Khôi phục', async () => {
    lists.trash = [
      doc({
        id: 'gone',
        parentId: 'f-deals',
        archived: true,
        archivedAt: iso(20, 9),
        archivedByName: 'Tú',
      }),
    ]
    await mount('trash')
    expect(sublineOf('gone')).toBe('Hợp đồng')
    expect(row('gone').querySelector('.dh-trash-restore svg')).not.toBeNull()
  })

  it('draws a one-letter face on a Tiếp tục card, as the web', async () => {
    lists.recent = [doc({ id: 'd1', lastActivity: opened })]
    await mount('recent')
    const face = host.querySelector('.dh-continue-when .dh-avatar-initials')
    expect(face?.textContent?.length).toBe(1)
  })
  it('finds My Folder on Gần đây by the name it shows', async () => {
    lists.recent = [{ ...mine(), lastActivity: opened }, doc({ id: 'd1', lastActivity: opened })]
    await mount('recent')
    const input = host.querySelector<HTMLInputElement>('.dh-search-input')!
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setValue.call(input, 'thu muc cua toi')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await flush()
    expect(row('f-mine')).not.toBeNull()
    expect(row('d1')).toBeNull()
  })
})

describe('documents-home.css as the web', () => {
  const css = readFileSync(
    resolve(__dirname, '../src/renderer/src/uniwork-home/documents-home.css'),
    'utf8',
  ).replace(/\r\n/g, '\n')
  const rule = (selector: string) => {
    const at = css.indexOf(`\n${selector} {`)
    expect(at, selector).toBeGreaterThan(-1)
    return css.slice(at, css.indexOf('\n}', at))
  }

  it('the star is the accent colour', () => {
    expect(rule('.dh-star-btn')).toContain('color: var(--accent)')
  })

  it('Trống is not heavier than the line it sits in', () => {
    expect(rule('.dh-folder-empty')).toContain('font-weight: 400')
  })

  it('a folder preview is tinted yellow', () => {
    expect(rule(".dh-continue-preview[data-type='folder']")).toContain('var(--tint-yellow)')
  })

  it('the level and Mới stand at the right of a shared card', () => {
    expect(rule('.dh-shared-aside')).toContain('margin-left: auto')
  })

  it('a deleted cell stacks the date over the days left', () => {
    expect(rule('.dh-deleted-sub')).toContain('flex-direction: column')
  })
  it('a slide deck preview is tinted yellow', () => {
    expect(rule(".dh-continue-preview[data-type='pptx']")).toContain('var(--tint-yellow)')
  })

  it('Khôi phục is a soft button without a border, over the shared button style', () => {
    const css = rule('.dh-trash-restore.btn-secondary')
    expect(css).toContain('border-color: transparent')
    expect(css).toContain('box-shadow: none')
  })

  it('the line under a page title wraps in a narrow window, as the web', () => {
    const css = rule('.dh-subtitle')
    expect(css).not.toContain('nowrap')
    expect(css).not.toContain('ellipsis')
  })

  it("a folder's mark on a Tiếp tục card takes the card's colour, amber in the preview", () => {
    // .uwf-glyph sets its own colour, so the card has to hand its colour on
    expect(rule('.dh-card-folder .uwf-glyph')).toContain('color: inherit')
    expect(rule('.dh-card-folder')).toContain('color: var(--text);')
  })
})
