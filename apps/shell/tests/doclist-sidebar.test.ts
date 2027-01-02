/**
 * @vitest-environment jsdom
 *
 * UNI-2047 sidebar (USER order 2026-10-21): the Documents sidebar draws what the web's
 * documents-sidebar.tsx draws.
 * 1. The Thư mục tree has no root row: the top-level folders sit at the first level, My Folder
 *    first (the web DocumentTree folders mode); the "Tài liệu của workspace" nav item is the root.
 *    The folder picker keeps its root row (it needs a root target).
 * 2. "Từ nơi khác" is a section of four module buttons, Chat · Họp · Email · Công việc, each a
 *    tile alone (the name is its tooltip and accessible name), each opening the Từ nơi khác page
 *    filtered to that source. The section shows once the sources route has answered for the
 *    workspace and is hidden when it is not deployed.
 * 3. UNI-3045: the order is the web's: Tài liệu của workspace, Gần đây, Gắn sao, Chia sẻ (one
 *    row for both shared lists), Thư mục, Từ nơi khác, and a footer dock of Lưu trữ and Thùng rác.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  UniworkFolderNode,
  UniworkResult,
  UniworkSourceFile,
  UniworkSourceListPage,
  UniworkWorkspaceRef,
} from '../src/shared/home-api'
import { LocaleProvider } from '../src/renderer/src/locale'
import { DocumentsHome } from '../src/renderer/src/uniwork-home/DocumentsHome'
import type { DocumentsHomeSubViewId } from '../src/renderer/src/uniwork-home/documents-home-model'
import {
  TREE_PAD,
  TREE_STEP,
  treeRowPadding,
  UniworkFolderTree,
} from '../src/renderer/src/uniwork-folders/UniworkFolderTree'
import { UniworkFolderPicker } from '../src/renderer/src/uniwork-folders/UniworkFolderPicker'
import { ROOT_KEY } from '../src/renderer/src/uniwork-folders/uniwork-folders-model'
import { pickType } from './doclist-type-filter-fixture'

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

const ok = <T>(value: T): UniworkResult<T> => ({ ok: true, value })

const folder = (
  id: string,
  title: string,
  children: UniworkFolderNode[] = [],
  extra: Partial<UniworkFolderNode> = {},
): UniworkFolderNode => ({ id, parentId: null, title, position: 0, children, ...extra })

// the server order puts My Folder last: the tree still draws it first
const NODES: UniworkFolderNode[] = [
  folder('f-alpha', 'Alpha', [folder('f-beta', 'Beta')]),
  folder('f-gamma', 'Gamma'),
  folder('f-mine', 'My Folder', [], { systemKind: 'my_folder' }),
]

// My Folder shows its localized label, never the stored title
const MY_FOLDER = 'Thư mục của tôi'

const SOURCE: UniworkSourceFile = {
  id: 's-1',
  source: 'meeting',
  parent: { kind: 'meeting', id: 'm-1', title: 'Giao ban' },
  name: 'bien-ban.pdf',
  mimeType: 'application/pdf',
  extension: 'pdf',
  sizeBytes: 1_000,
  updatedAt: new Date(2026, 9, 21, 9, 0).toISOString(),
  owner: { id: 'u-1', name: 'Minh Trần' },
  canOpenInApp: false,
  canSave: true,
}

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
    uniworkFolderTree: vi.fn(async () => ok(NODES)),
    uniworkListChildren: vi.fn(async () => ok({ items: [], nextCursor: null })),
    uniworkListDocuments: vi.fn(async () => empty()),
    uniworkListFavorites: vi.fn(async () => empty()),
    uniworkListSharedWithMe: vi.fn(async () => empty()),
    uniworkListSharedByMe: vi.fn(async () => empty()),
    uniworkListTrash: vi.fn(async () => empty()),
    uniworkListShelved: vi.fn(async () => empty()),
    uniworkListSources: vi.fn((q: Record<string, unknown>) => sources(q)),
    uniworkSearchDocuments: vi.fn(async () => ok({ items: [], nextCursor: null })),
    onUniworkTreeChanged: vi.fn(() => () => {}),
    onUniworkDocRenamed: vi.fn(() => () => {}),
    onUniworkUploadProgress: vi.fn(() => () => {}),
  }
}

const install = (next: Record<string, ReturnType<typeof vi.fn>>) => {
  api = next
  ;(window as unknown as { aiOffice: unknown; home: unknown }).aiOffice = api
  ;(window as unknown as { aiOffice: unknown; home: unknown }).home = api
}

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('genoffice.lang', 'vi')
  document.documentElement.lang = 'vi'
  sources = async () => ok({ items: [SOURCE], nextCursor: null })
  install(baseApi())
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
  lang: 'vi' | 'en' = 'vi',
  extra: Record<string, unknown> = {},
) {
  localStorage.setItem('genoffice.lang', lang)
  await act(async () => {
    root.render(
      createElement(
        LocaleProvider,
        { initial: lang },
        createElement(DocumentsHome, {
          workspaceId: 'ws-1',
          workspaces,
          onOpenDocument: vi.fn(),
          sidebarHost: sidebarSlot,
          initialSubView: subView,
          ...extra,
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
const key = async (el: Element | null | undefined, k: string) => {
  expect(el).toBeTruthy()
  await act(async () => {
    el!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
  })
  await flush()
}
const calls = (fn: string) => api[fn]!.mock.calls.map((c) => c[0] as Record<string, unknown>)
const lastCall = (fn: string) => calls(fn)[calls(fn).length - 1]

const sideTree = () => sidebarSlot.querySelector<HTMLElement>('[role="tree"]')
const treeRows = () =>
  Array.from(sideTree()?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])
const rowTitles = () => treeRows().map((r) => r.querySelector('.uwf-tree-title')?.textContent)
const rowOf = (title: string) =>
  treeRows().find((r) => r.querySelector('.uwf-tree-title')?.textContent === title)
const workspaceNav = () => sidebarSlot.querySelector<HTMLElement>('[data-nav="workspace"]')
const sourceSection = () => sidebarSlot.querySelector<HTMLElement>('.dl-side-sources')
const sourceRows = () =>
  Array.from(sidebarSlot.querySelectorAll<HTMLElement>('.dl-side-sources [data-source]'))

/** the display-only workspace folder node (UNI-2509): it wraps every top-level folder but My Folder */
const WORKSPACE_FOLDER = 'Thư mục của workspace'

describe('the Thư mục tree in the sidebar has no root row (web DocumentTree folders mode)', () => {
  it('draws My Folder and the workspace folder node at the first level, the node holding the other folders, and no root row', async () => {
    await mount('workspace')
    expect(sideTree()).not.toBeNull()
    expect(sideTree()!.querySelector(`[role="treeitem"][data-key="${ROOT_KEY}"]`)).toBeNull()
    expect(rowTitles()).toEqual([MY_FOLDER, WORKSPACE_FOLDER, 'Alpha', 'Gamma'])
    expect(treeRows().map((r) => r.getAttribute('aria-level'))).toEqual(['1', '1', '2', '2'])
    expect(treeRows().map((r) => r.getAttribute('aria-posinset'))).toEqual(['1', '2', '1', '2'])
    expect(treeRows().map((r) => r.getAttribute('aria-setsize'))).toEqual(['2', '2', '2', '2'])
    expect(sidebarSlot.textContent).not.toContain('Tài liệu (gốc)')
  })

  it('no folder open: the workspace nav item is current and no tree row is selected', async () => {
    await mount('workspace')
    expect(workspaceNav()?.getAttribute('aria-current')).toBe('page')
    expect(treeRows().filter((r) => r.getAttribute('aria-selected') === 'true')).toEqual([])
    // the tab stop is on a drawn row, never on the hidden root
    const tabStops = treeRows().filter((r) => r.tabIndex === 0)
    expect(tabStops.map((r) => r.dataset.key)).toEqual(['f-mine'])
  })

  it('keys walk the tree: arrows move, ArrowRight expands, ArrowLeft collapses then goes to the parent, Enter opens a folder and folds the node', async () => {
    await mount('workspace')
    const first = rowOf(MY_FOLDER)!
    await act(async () => first.focus())
    await key(first, 'ArrowUp')
    // nothing above the first row: focus stays on it, never on a hidden root
    expect(document.activeElement).toBe(rowOf(MY_FOLDER))
    await key(document.activeElement, 'ArrowDown')
    expect(document.activeElement).toBe(rowOf(WORKSPACE_FOLDER))
    await key(document.activeElement, 'ArrowDown')
    expect(document.activeElement).toBe(rowOf('Alpha'))
    await key(document.activeElement, 'ArrowRight')
    expect(rowOf('Alpha')!.getAttribute('aria-expanded')).toBe('true')
    expect(rowOf('Beta')!.getAttribute('aria-level')).toBe('3')
    await key(document.activeElement, 'ArrowRight')
    expect(document.activeElement).toBe(rowOf('Beta'))
    await key(document.activeElement, 'ArrowLeft')
    expect(document.activeElement).toBe(rowOf('Alpha'))
    await key(document.activeElement, 'ArrowLeft')
    expect(rowOf('Alpha')!.getAttribute('aria-expanded')).toBe('false')
    expect(rowOf('Beta')).toBeUndefined()
    // a folder under the node goes to the node, which is its parent row
    await key(document.activeElement, 'ArrowLeft')
    expect(document.activeElement).toBe(rowOf(WORKSPACE_FOLDER))
    await key(document.activeElement, 'End')
    expect(document.activeElement).toBe(rowOf('Gamma'))
    await key(document.activeElement, 'Home')
    expect(document.activeElement).toBe(rowOf(MY_FOLDER))
    await key(rowOf('Gamma'), 'Enter')
    expect(lastCall('uniworkListChildren')).toMatchObject({ parentId: 'f-gamma' })
    expect(rowOf('Gamma')!.getAttribute('aria-selected')).toBe('true')
    expect(workspaceNav()?.getAttribute('aria-current')).toBeNull()
    // the workspace nav item is the root again
    await click(workspaceNav())
    expect(workspaceNav()?.getAttribute('aria-current')).toBe('page')
    expect(treeRows().filter((r) => r.getAttribute('aria-selected') === 'true')).toEqual([])
  })
})

describe('UniworkFolderTree: the root row is opt-out', () => {
  const render = async (props: Record<string, unknown>) => {
    await act(async () => {
      root.render(
        createElement(
          LocaleProvider,
          { initial: 'vi' },
          createElement(UniworkFolderTree, {
            nodes: NODES,
            label: 'Cây thư mục',
            expanded: new Set([ROOT_KEY]),
            onExpandedChange: vi.fn(),
            selectedKey: ROOT_KEY,
            onOpen: vi.fn(),
            ...props,
          }),
        ),
      )
    })
    await flush()
  }
  const keys = () =>
    Array.from(host.querySelectorAll<HTMLElement>('[role="treeitem"]')).map((r) => r.dataset.key)

  it('keeps the root row by default (the picker and the dialogs need a root target)', async () => {
    await render({})
    expect(keys()).toEqual([ROOT_KEY, 'f-mine', 'f-alpha', 'f-gamma'])
    expect(host.querySelector('[role="treeitem"]')?.getAttribute('aria-level')).toBe('1')
  })

  it('hideRoot draws the folders from the first level even when the root is collapsed', async () => {
    await render({ hideRoot: true, expanded: new Set() })
    expect(keys()).toEqual(['f-mine', 'f-alpha', 'f-gamma'])
    expect(host.querySelector(`[data-key="${ROOT_KEY}"]`)).toBeNull()
  })

  it('the folder picker still offers the root', async () => {
    await act(async () => {
      root.render(
        createElement(
          LocaleProvider,
          { initial: 'vi' },
          createElement(UniworkFolderPicker, {
            title: 'Di chuyển',
            confirmLabel: 'Di chuyển',
            workspaceId: 'ws-1',
            loadTree: vi.fn(async () => ok(NODES)),
            nodes: NODES,
            initialFolderId: null,
            onPick: vi.fn(),
            onCancel: vi.fn(),
          }),
        ),
      )
    })
    await flush()
    const rootRow = document.querySelector(`[role="treeitem"][data-key="${ROOT_KEY}"]`)
    expect(rootRow).not.toBeNull()
    expect(rootRow!.textContent).toContain('Tài liệu (gốc)')
  })
})

const navIds = (scope: string) =>
  Array.from(sidebarSlot.querySelectorAll<HTMLElement>(`${scope} .nav-item`)).map(
    (el) => el.dataset.nav,
  )
const navLabels = (scope: string) =>
  Array.from(sidebarSlot.querySelectorAll<HTMLElement>(`${scope} .nav-item`)).map((el) =>
    el.textContent?.trim(),
  )
const navRow = (id: string) => sidebarSlot.querySelector<HTMLElement>(`[data-nav="${id}"]`)

describe('the sidebar is ordered as the web documents-sidebar.tsx (UNI-3045)', () => {
  it('the collections: workspace, Gần đây, Gắn sao, one Chia sẻ row', async () => {
    await mount('workspace')
    expect(navIds('.dh-subnav')).toEqual(['workspace', 'recent', 'starred', 'shared-with-me'])
    expect(navLabels('.dh-subnav')).toEqual([
      'Tài liệu của workspace',
      'Gần đây',
      'Gắn sao',
      'Chia sẻ',
    ])
    expect(navRow('shared-by-me')).toBeNull()
  })

  it('Lưu trữ and Thùng rác are a footer dock below the scrolling column', async () => {
    await mount('workspace')
    const dock = sidebarSlot.querySelector<HTMLElement>('.dh-dock')!
    expect(dock.getAttribute('role')).toBe('group')
    expect(dock.getAttribute('aria-label')).toBe('Lưu trữ và thùng rác')
    expect(navIds('.dh-dock')).toEqual(['archive', 'trash'])
    expect(navLabels('.dh-dock')).toEqual(['Lưu trữ', 'Thùng rác'])
    const wrap = sidebarSlot.querySelector('.dh-sidebar-wrap')!
    expect(wrap.contains(dock)).toBe(false)
    expect(Boolean(wrap.compareDocumentPosition(dock) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true,
    )

    await click(navRow('trash'))
    expect(navRow('trash')!.getAttribute('aria-current')).toBe('page')
    expect(host.querySelector('.dh-title')?.textContent).toBe('Thùng rác')
  })

  it('Chia sẻ opens Với tôi and stays current on Bởi tôi', async () => {
    await mount('workspace')
    await click(navRow('shared-with-me'))
    expect(api.uniworkListSharedWithMe).toHaveBeenCalled()
    expect(navRow('shared-with-me')!.getAttribute('aria-current')).toBe('page')

    await act(async () => {
      root.unmount()
    })
    root = createRoot(host)
    await mount('shared-by-me')
    expect(navRow('shared-with-me')!.getAttribute('aria-current')).toBe('page')
  })
})

describe('Chia sẻ is one screen with two tabs (web SharedTabs, UNI-3045)', () => {
  const tabs = () => Array.from(host.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"]'))

  it('titles the screen Chia sẻ, counts both lists and switches between them', async () => {
    const shared = { id: 'd-1', workspaceId: 'ws-1', title: 'Hợp đồng', format: 'docx' }
    api.uniworkListSharedWithMe = vi.fn(async () =>
      ok({ documents: [{ ...shared, updatedAt: SOURCE.updatedAt }], nextCursor: 'c-2' }),
    )
    await mount('shared-with-me')
    expect(host.querySelector('.dh-title')?.textContent).toBe('Chia sẻ')
    expect(host.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Chia sẻ')
    expect(tabs().map((t) => t.textContent)).toEqual(['Với tôi · 1+', 'Bởi tôi · 0'])
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false'])
    // the other list is read once, for its count
    expect(api.uniworkListSharedByMe).toHaveBeenCalledTimes(1)

    await click(tabs()[1])
    expect(host.querySelector('.dh-title')?.textContent).toBe('Chia sẻ')
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'true'])
    expect(tabs().map((t) => t.textContent)).toEqual(['Với tôi · 1+', 'Bởi tôi · 0'])

    await key(tabs()[1], 'ArrowLeft')
    expect(tabs()[0]!.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tabs()[0])
  })

  it('no other screen has the tabs', async () => {
    await mount('workspace')
    expect(tabs()).toEqual([])
  })
})

describe('the Từ nơi khác section: four module buttons (web SOURCE_KINDS)', () => {
  it.each([
    ['vi', 'Từ nơi khác', ['Trò chuyện', 'Cuộc họp', 'Email', 'Công việc']],
    ['en', 'From elsewhere', ['Chat', 'Meetings', 'Email', 'Tasks']],
  ] as const)(
    '%s: a section labelled %s holding the rows in the web order',
    async (lang, title, labels) => {
      await mount('workspace', lang)
      const section = sourceSection()
      expect(section, 'the sources section').not.toBeNull()
      expect(section!.querySelector('.dh-sidebar-label')?.textContent).toBe(title)
      expect(sourceRows().map((r) => r.dataset.source)).toEqual([
        'chat',
        'meeting',
        'email',
        'task',
      ])
      // the web's ModuleButton: the tile alone, named by its tooltip and accessible name
      expect(sourceRows().map((r) => r.getAttribute('aria-label'))).toEqual(labels)
      expect(sourceRows().map((r) => r.getAttribute('title'))).toEqual(labels)
      expect(sourceRows().map((r) => r.textContent)).toEqual(['', '', '', ''])
      // the single nav item is gone: the section replaces it
      expect(sidebarSlot.querySelector('[data-nav="elsewhere"]')).toBeNull()
      expect(
        Array.from(sidebarSlot.querySelectorAll('.dh-nav-label')).map((el) => el.textContent),
      ).not.toContain(title)
    },
  )

  it('draws each row with its module tile and tint, as the web app sidebar draws the module', async () => {
    await mount('workspace')
    const tiles = sourceRows().map((r) => r.querySelector<HTMLElement>('.dl-side-tile'))
    expect(tiles.every(Boolean)).toBe(true)
    expect(tiles.map((t) => t!.dataset.tone)).toEqual(['blue', 'violet', 'orange', 'green'])
    expect(tiles.map((t) => t!.classList.contains(`tone-${t!.dataset.tone}`))).toEqual([
      true,
      true,
      true,
      true,
    ])
    expect(tiles.map((t) => t!.querySelector('svg')?.dataset.icon)).toEqual([
      'message-square',
      'video',
      'mail',
      'square-check-big',
    ])
    expect(tiles.every((t) => t!.getAttribute('aria-hidden') === 'true')).toBe(true)
  })

  it('a row opens Từ nơi khác filtered to that source and is the current row', async () => {
    await mount('workspace')
    const meeting = sourceRows().find((r) => r.dataset.source === 'meeting')
    await click(meeting)
    expect(lastCall('uniworkListSources')).toEqual({ workspaceId: 'ws-1', source: 'meeting' })
    expect(host.querySelector('.dh-title')?.textContent).toBe('Cuộc họp')
    expect(host.textContent).toContain('bien-ban.pdf')
    expect(sourceRows().map((r) => r.getAttribute('aria-current'))).toEqual([
      null,
      'page',
      null,
      null,
    ])
    expect(workspaceNav()?.getAttribute('aria-current')).toBeNull()

    await click(sourceRows().find((r) => r.dataset.source === 'chat'))
    expect(lastCall('uniworkListSources')).toEqual({ workspaceId: 'ws-1', source: 'chat' })
    expect(sourceRows().map((r) => r.getAttribute('aria-current'))).toEqual([
      'page',
      null,
      null,
      null,
    ])

    // the page's type chip and the source travel together
    await pickType(host, 'pdf')
    expect(lastCall('uniworkListSources')).toEqual({
      workspaceId: 'ws-1',
      source: 'chat',
      types: ['pdf'],
    })

    // another nav item: no source row is current
    await click(workspaceNav())
    expect(sourceRows().every((r) => r.getAttribute('aria-current') === null)).toBe(true)
  })

  it('probes the sources route once (limit 1) off the pages that list it; those read it without a probe', async () => {
    await mount('recent')
    expect(calls('uniworkListSources')).toEqual([{ workspaceId: 'ws-1', limit: 1 }])
    expect(host.querySelector('[data-source-id]')).toBeNull()

    await act(async () => {
      root.unmount()
    })
    root = createRoot(host)
    install(baseApi())
    await mount('workspace')
    expect(calls('uniworkListSources')).toEqual([{ workspaceId: 'ws-1' }])
    expect(sourceSection()).not.toBeNull()

    await act(async () => {
      root.unmount()
    })
    root = createRoot(host)
    install(baseApi())
    await mount('elsewhere')
    expect(calls('uniworkListSources')).toEqual([{ workspaceId: 'ws-1' }])
    expect(sourceSection()).not.toBeNull()
  })
})

describe('the Từ nơi khác section is hidden when the sources route is not there', () => {
  it('sources 404 (not deployed): no section', async () => {
    sources = async () => ({ ok: false, error: 'not_found' })
    await mount('workspace')
    expect(api.uniworkListSources).toHaveBeenCalledTimes(1)
    expect(sourceSection()).toBeNull()
    expect(sidebarSlot.querySelector('[data-nav="elsewhere"]')).toBeNull()
  })

  it('a bridge without the sources call: no section', async () => {
    const next = baseApi()
    delete next.uniworkListSources
    install(next)
    await mount('workspace')
    expect(sourceSection()).toBeNull()
  })

  it('before the route has answered: no section', async () => {
    sources = () => new Promise(() => {})
    await mount('workspace')
    expect(sourceSection()).toBeNull()
  })

  it('a 404 on the page itself hides the section beside the "not available" state (RV-1)', async () => {
    sources = async () => ({ ok: false, error: 'not_found' })
    await mount('elsewhere')
    expect(host.querySelector('.dl-state-title')?.textContent).toBe(
      'Từ nơi khác chưa dùng được trên máy chủ này',
    )
    expect(sourceSection()).toBeNull()
  })
})

// ---- fix3 (sidebar review r4): RV-13 .. RV-17 ----

const readSrc = (rel: string) =>
  readFileSync(resolve(__dirname, '../src/renderer/src', rel), 'utf8').replace(/\r\n/g, '\n')
const sidebarCss = readSrc('uniwork-home/doclist-sidebar.css')

type CssRule = { selectors: string[]; body: string }
/** the flat rules of a stylesheet (no @media nesting needed here): selector list + declaration text */
function cssRules(css: string): CssRule[] {
  const out: CssRule[] = []
  const re = /([^{}]+)\{([^}]*)\}/g
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(re)) {
    out.push({
      selectors: m[1]!
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
      body: m[2]!,
    })
  }
  return out
}
/** specificity as a comparable number: ids, then classes / attributes / pseudo-classes, then elements */
function specificity(selector: string): number {
  const ids = (selector.match(/#[\w-]+/g) ?? []).length
  const cls =
    (selector.match(/\.[\w-]+/g) ?? []).length +
    (selector.match(/\[[^\]]*\]/g) ?? []).length +
    (selector.match(/(?<!:):[a-z-]+/g) ?? []).length
  const els = (selector.replace(/[.#:[][^\s.#:[>+~]*/g, '').match(/[a-z][\w-]*/gi) ?? []).length
  return ids * 10000 + cls * 100 + els
}

describe('RV-13: the module glyph keeps its tone at rest, on hover and on the current button', () => {
  it('the buttons are not .nav-item rows, so home.css cannot recolour the glyph', async () => {
    await mount('workspace')
    await click(sourceRows().find((r) => r.dataset.source === 'chat'))
    const row = sourceRows().find((r) => r.dataset.source === 'chat')!
    expect(row.getAttribute('aria-current')).toBe('page')
    expect(row.querySelector('.dl-side-tile svg')!.closest('.nav-item')).toBeNull()
  })

  it('each tile is the soft tile of its module tint: pale fill, saturated glyph', () => {
    const rules = cssRules(sidebarCss)
    for (const tone of ['blue', 'violet', 'orange', 'green']) {
      const body = rules.find((r) => r.selectors.includes(`.dl-side-tile.tone-${tone}`))?.body ?? ''
      expect(body, tone).toMatch(new RegExp(`background:\\s*var\\(--tint-${tone}\\)`))
      expect(body, tone).toMatch(new RegExp(`(^|[;\\s])color:\\s*var\\(--tint-${tone}-fg\\)`))
    }
  })
})

describe('RV-14 / VS-9: the whole Documents sidebar is one scrolling column (nav + tree + sources)', () => {
  // the web's documents-sidebar.tsx is one `<nav class="flex min-h-0 flex-col overflow-y-auto">` around the
  // nav rows, the folder tree and the sources section: a short window scrolls the nav away, the tree and
  // the sources keep a normal-height viewport. A scroller only around the tree + sources left them 16px.
  it('the sub-nav, the folders and the sources section all sit inside .dh-sidebar-wrap, with no scroller between', async () => {
    await mount('workspace')
    const wrap = sourceSection()!.closest<HTMLElement>('.dh-sidebar-wrap')
    expect(wrap, 'the sidebar wrap around the section').not.toBeNull()
    expect(wrap!.contains(sidebarSlot.querySelector('.dh-subnav'))).toBe(true)
    expect(wrap!.contains(sidebarSlot.querySelector('.dh-sidebar-folders'))).toBe(true)
    expect(wrap!.contains(sideTree())).toBe(true)
    // the old inner column is gone: nothing between the wrap and its blocks is a scroller of its own
    expect(sidebarSlot.querySelector('.dl-side-scroll')).toBeNull()
    expect(sourceSection()!.parentElement).toBe(wrap)
    expect(sidebarSlot.querySelector('.dh-sidebar-folders')!.parentElement).toBe(wrap)
    expect(sidebarSlot.querySelector('.dh-subnav')!.parentElement).toBe(wrap)
  })

  it('the sources section comes after the folder tree, which comes after the nav', async () => {
    await mount('workspace')
    const nav = sidebarSlot.querySelector('.dh-subnav')!
    const folders = sidebarSlot.querySelector('.dh-sidebar-folders')!
    const follows = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(follows(nav, folders)).toBe(true)
    expect(follows(folders, sourceSection()!)).toBe(true)
  })

  it('the css makes the wrap the only scroller; the blocks keep their natural height', () => {
    const rules = cssRules(sidebarCss)
    const body = (selector: string) => rules.find((r) => r.selectors.includes(selector))?.body ?? ''
    expect(body('.dh-sidebar-wrap')).toMatch(/overflow-y:\s*auto/)
    expect(body('.dh-sidebar-wrap')).toMatch(/min-height:\s*0/)
    // the sub-nav, the folders block and the tree no longer squeeze or clip themselves inside it
    expect(body('.dh-sidebar-wrap > .dh-subnav')).toMatch(/flex:\s*none/)
    expect(body('.dh-sidebar-wrap > .dh-sidebar-folders')).toMatch(/flex:\s*none/)
    expect(body('.dh-sidebar-wrap .dh-sidebar-tree')).toMatch(/flex:\s*none/)
    expect(body('.dh-sidebar-wrap .dh-sidebar-tree')).toMatch(/overflow(-y)?:\s*visible/)
    // exactly one overflow scroller declared for the sidebar by this sheet
    const scrollers = rules.filter((r) => /overflow(-y)?:\s*(auto|scroll)/.test(r.body))
    expect(scrollers.flatMap((r) => r.selectors)).toEqual(['.dh-sidebar-wrap'])
  })
})

describe('RV-15: a transient probe error does not hide the section for the whole mount', () => {
  const later = () => ok({ items: [], nextCursor: null })
  const transient = { ok: false, error: 'network_error' } as never

  // the root reads the route for its rows; Gần đây only probes it
  it.each(['workspace', 'recent'] as const)(
    'a non-404 error leaves it hidden, then the next pass (sidebar visible again) asks once more and shows it (%s)',
    async (view) => {
      let n = 0
      sources = async () => (++n === 1 ? transient : later())
      await mount(view)
      expect(sourceSection()).toBeNull()
      expect(api.uniworkListSources).toHaveBeenCalledTimes(1)
      // no retry loop: more passes without a trigger never call again
      await flush()
      expect(api.uniworkListSources).toHaveBeenCalledTimes(1)

      await mount(view, 'vi', { sidebarIdle: true })
      await mount(view, 'vi', { sidebarIdle: false })
      expect(api.uniworkListSources).toHaveBeenCalledTimes(2)
      expect(sourceSection()).not.toBeNull()
    },
  )

  it.each(['workspace', 'recent'] as const)(
    'a rejected read retries the same way (%s)',
    async (view) => {
      let n = 0
      sources = async () => {
        if (++n === 1) throw new Error('offline')
        return later()
      }
      await mount(view)
      expect(sourceSection()).toBeNull()
      await mount(view, 'vi', { sidebarIdle: true })
      await mount(view, 'vi', { sidebarIdle: false })
      expect(sourceSection()).not.toBeNull()
    },
  )

  it('a 404 is final: it is not probed again on the next pass', async () => {
    sources = async () => ({ ok: false, error: 'not_found' })
    await mount('workspace')
    await mount('workspace', 'vi', { sidebarIdle: true })
    await mount('workspace', 'vi', { sidebarIdle: false })
    expect(api.uniworkListSources).toHaveBeenCalledTimes(1)
    expect(sourceSection()).toBeNull()
  })

  it('an OK answer is not probed again either', async () => {
    await mount('workspace')
    await mount('workspace', 'vi', { sidebarIdle: true })
    await mount('workspace', 'vi', { sidebarIdle: false })
    expect(api.uniworkListSources).toHaveBeenCalledTimes(1)
  })

  it('a failed first page read on Từ nơi khác does not block the probe once the page is left', async () => {
    let n = 0
    sources = async () => (++n === 1 ? transient : later())
    await mount('elsewhere')
    expect(sourceSection()).toBeNull()
    await click(workspaceNav())
    expect(sourceSection()).not.toBeNull()
  })
})

describe('RV-16: the picked source is kept with the sub-view by the host', () => {
  it('mounts on the kept source: the page is filtered and its row is current', async () => {
    await mount('elsewhere', 'vi', { initialElsewhereSource: 'meeting' })
    expect(lastCall('uniworkListSources')).toEqual({ workspaceId: 'ws-1', source: 'meeting' })
    expect(sourceRows().map((r) => r.getAttribute('aria-current'))).toEqual([
      null,
      'page',
      null,
      null,
    ])
  })

  it('a kept source is ignored when the kept sub-view is not Từ nơi khác', async () => {
    await mount('workspace', 'vi', { initialElsewhereSource: 'meeting' })
    expect(sourceRows().every((r) => r.getAttribute('aria-current') === null)).toBe(true)
  })

  it('reports each pick to the host', async () => {
    const seen: Array<string | null> = []
    await mount('workspace', 'vi', {
      onElsewhereSourceChange: (s: string | null) => seen.push(s),
    })
    await click(sourceRows().find((r) => r.dataset.source === 'email'))
    expect(seen[seen.length - 1]).toBe('email')
    await click(sourceRows().find((r) => r.dataset.source === 'chat'))
    expect(seen[seen.length - 1]).toBe('chat')
  })
})

describe('RV-17: with no root row, the sidebar "+" creates at the workspace root (as the web)', () => {
  it('inside an open folder, "+" still creates a top-level folder', async () => {
    const createFolder = vi.fn(async (i: { parentId: string | null; title: string }) =>
      ok(folder('f-new', i.title)),
    )
    api.uniworkCreateFolder = createFolder
    await mount('workspace')
    await click(rowOf('Alpha'))
    expect(workspaceNav()?.getAttribute('aria-current')).toBeNull()

    await click(sidebarSlot.querySelector('.dh-sidebar-add'))
    const input = document.querySelector<HTMLInputElement>('.modal input')!
    expect(input).toBeTruthy()
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      set.call(input, 'Hợp đồng')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click(document.querySelector('.modal button[type="submit"]'))
    expect(createFolder).toHaveBeenLastCalledWith({
      accountId: '',
      organizationId: '',
      workspaceId: 'ws-1',
      parentId: null,
      title: 'Hợp đồng',
    })
  })

  /** the display id of the workspace folder node: it must never leave the tree */
  const NODE_ID = 'ui:workspace-root'
  const submitNewFolder = async (title: string) => {
    const input = document.querySelector<HTMLInputElement>('.modal input')!
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      set.call(input, title)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click(document.querySelector('.modal button[type="submit"]'))
  }
  const openNodeMenu = async () => {
    await act(async () => {
      rowOf(WORKSPACE_FOLDER)!.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
      )
    })
    return Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
  }

  it('driving the workspace folder node (fold, unfold, New folder) never sends or stores its id and creates at the root', async () => {
    const createFolder = vi.fn(async (i: { parentId: string | null; title: string }) =>
      ok(folder('f-new', i.title)),
    )
    api.uniworkCreateFolder = createFolder
    await mount('workspace')
    const asked = api.uniworkListChildren.mock.calls.length

    await key(rowOf(WORKSPACE_FOLDER), 'Enter')
    expect(rowOf(WORKSPACE_FOLDER)!.getAttribute('aria-expanded')).toBe('false')
    expect(rowOf('Alpha')).toBeUndefined()
    await click(rowOf(WORKSPACE_FOLDER))
    expect(rowOf('Alpha')).toBeDefined()
    // folding opens no page: the root stays the current folder
    expect(workspaceNav()?.getAttribute('aria-current')).toBe('page')
    expect(api.uniworkListChildren.mock.calls.length).toBe(asked)

    const entries = await openNodeMenu()
    expect(entries.map((e) => e.dataset.folderAction)).toEqual(['new'])
    expect(entries[0]!.textContent).toContain('Tạo thư mục')
    await click(entries[0])
    await submitNewFolder('Hợp đồng')
    expect(createFolder).toHaveBeenLastCalledWith({
      accountId: '',
      organizationId: '',
      workspaceId: 'ws-1',
      parentId: null,
      title: 'Hợp đồng',
    })

    // no bridge call, stored value, URL or history entry carries the display id
    for (const [name, fn] of Object.entries(api)) {
      expect(JSON.stringify(fn.mock.calls), name).not.toContain(NODE_ID)
    }
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i)!
        expect(k).not.toContain(NODE_ID)
        expect(store.getItem(k)).not.toContain(NODE_ID)
      }
    }
    expect(location.href).not.toContain(NODE_ID)
    expect(JSON.stringify(history.state)).not.toContain(NODE_ID)
  })

  it('creating from the workspace folder node names the root in the title and hints the name, and still posts a null parent', async () => {
    const createFolder = vi.fn(async (i: { parentId: string | null; title: string }) =>
      ok(folder('f-new', i.title)),
    )
    api.uniworkCreateFolder = createFolder
    await mount('workspace')

    const entries = await openNodeMenu()
    await click(entries[0])
    expect(document.querySelector('.modal .uw-act-heading')?.textContent).toBe(
      'Thư mục mới ở Tài liệu (gốc)',
    )
    expect(document.querySelector<HTMLInputElement>('.modal input')!.placeholder).toBe(
      'Ví dụ: Hợp đồng 2026',
    )
    await submitNewFolder('Hợp đồng')
    expect(createFolder).toHaveBeenLastCalledWith({
      accountId: '',
      organizationId: '',
      workspaceId: 'ws-1',
      parentId: null,
      title: 'Hợp đồng',
    })
  })

  it('the workspace folder node offers New folder to every role that sees the "+" beside it', async () => {
    for (const myRole of ['viewer', 'guest', 'owner']) {
      await mount('workspace', 'vi', { workspaces: [{ ...workspaces[0]!, myRole }] })
      expect(sidebarSlot.querySelector('.dh-sidebar-add'), myRole).not.toBeNull()
      const entries = await openNodeMenu()
      expect(
        entries.map((e) => e.dataset.folderAction),
        myRole,
      ).toEqual(['new'])
      await key(document.activeElement, 'Escape')
    }
  })
})

// ---- VS-8: My Folder stand-in lines up with the top-level folder rows ----

describe('VS-8: the My Folder stand-in lines up with the top-level rows when the root row is hidden', () => {
  const standIn = () => sidebarSlot.querySelector<HTMLElement>('[data-my-folder-standin]')
  const standInRules = () =>
    cssRules(sidebarCss).filter((r) => r.selectors.some((s) => s.includes('.dh-my-folder-standin')))
  const FIRST_LEVEL_INDENT = '4px'

  it('the hideRoot tree carries a rootless class; the default tree (picker, Save dialog) does not', async () => {
    await mount('workspace')
    expect(sideTree()?.classList.contains('uwf-tree-rootless')).toBe(true)

    await act(async () => {
      root.render(
        createElement(
          LocaleProvider,
          { initial: 'vi' },
          createElement(UniworkFolderTree, {
            nodes: NODES,
            label: 'Cây thư mục',
            expanded: new Set([ROOT_KEY]),
            onExpandedChange: vi.fn(),
            selectedKey: ROOT_KEY,
            onOpen: vi.fn(),
          }),
        ),
      )
    })
    await flush()
    expect(host.querySelector('[role="tree"]')?.classList.contains('uwf-tree-rootless')).toBe(false)
  })

  it('the stand-in keeps its twisty slot and sits inside the sidebar tree container', async () => {
    api.uniworkFolderTree.mockImplementation(async () => ok(NODES.filter((n) => !n.systemKind)))
    await mount('workspace')
    const row = standIn()
    expect(row).not.toBeNull()
    expect(row!.querySelector('.uwf-twisty')).not.toBeNull()
    expect(row!.closest('.dh-sidebar-tree')).not.toBeNull()
  })

  it('the sidebar css gives the stand-in the first-level indent of a tree row, scoped to the sidebar tree', async () => {
    const rule = standInRules().find((r) => /padding-inline-start/.test(r.body))
    expect(rule).toBeDefined()
    expect(rule!.selectors).toEqual(['.dh-sidebar-tree .dh-my-folder-standin'])
    expect(rule!.body).toContain(`padding-inline-start: ${FIRST_LEVEL_INDENT};`)
    // that is exactly the inline indent the tree draws on a level-1 row
    await mount('workspace')
    expect(rowOf(WORKSPACE_FOLDER)?.style.paddingInlineStart).toBe(FIRST_LEVEL_INDENT)
    // it must out-rank documents-home.css's own (reserved) 18px rule
    const base = cssRules(readSrc('uniwork-home/documents-home.css')).find((r) =>
      r.selectors.includes('.dh-my-folder-standin'),
    )
    expect(base?.body).toMatch(/padding-inline-start:\s*18px/)
    expect(specificity(rule!.selectors[0]!)).toBeGreaterThan(specificity('.dh-my-folder-standin'))
  })
})

describe('tree grid numbers: TS and CSS cannot drift (D4BF-R3-3)', () => {
  const homeVars = readSrc('uniwork-home/documents-home.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const px = (name: string) => {
    const m = homeVars.match(new RegExp(`${name}:\\s*(\\d+)px;`))
    expect(m, `${name} is a px custom property`).not.toBeNull()
    return Number(m![1])
  }

  it('TREE_PAD is --dh-tree-pad and TREE_STEP is --dh-tree-slot + --dh-tree-gap - --dh-tree-pull', () => {
    expect(TREE_PAD).toBe(px('--dh-tree-pad'))
    expect(TREE_STEP).toBe(px('--dh-tree-slot') + px('--dh-tree-gap') - px('--dh-tree-pull'))
    // the web's 20px step; the pull is the twisty's negative end margin (the web's -mr-1)
    expect(TREE_STEP).toBe(20)
    const twisty = cssRules(readSrc('uniwork-folders/uniwork-folders.css')).find((r) =>
      r.selectors.includes('.uwf-twisty'),
    )
    expect(twisty?.body).toContain(`margin-inline-end: -${px('--dh-tree-pull')}px;`)
  })

  it('a lost account row shows the icon with sr-only words, and the node keeps the row hover', () => {
    const css = sidebarCss.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toMatch(
      /\.dh-drive-node:hover > \.dh-drive-nav-root:not\(\.active\)\s*\{\s*background:\s*var\(--hover\)/,
    )
    expect(css).not.toMatch(/\.dh-drive-nav-lost\s*\{[^}]*background/)
  })

  it('an account chevron sits under the Drive icon and a folder icon is on the icon column of a level-2 tree row (UNI-2223, UNI-2192)', () => {
    const css = sidebarCss.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toMatch(
      /\.dh-drive-twisty-account\s*\{\s*inset-inline-start:\s*calc\(var\(--dh-tree-pad\) \+ var\(--dh-tree-slot\) \+ var\(--dh-tree-gap\)\);/,
    )
    // the folder row's padding is the tree's own formula: first-level padding plus two steps
    const folderRule =
      /\.dh-sidebar-tree \.dh-drive-nav-folder\s*\{\s*padding-inline-start:\s*calc\(\s*([^;]*?)\s*\);/.exec(
        css,
      )
    expect(folderRule?.[1]).toBe(
      'var(--dh-tree-pad) + 2 * (var(--dh-tree-slot) + var(--dh-tree-gap) - var(--dh-tree-pull))',
    )
    // a folder of an account has no raw colour of its own: the row reuses the nav-item states
    expect(css).not.toMatch(/\.dh-drive-nav-folder[^{]*\{[^}]*#[0-9a-f]{3,8}/i)
  })

  it('a Drive folder icon starts where a level-2 tree row draws its icon: padding + one step (UNI-2192)', () => {
    const step = px('--dh-tree-slot') + px('--dh-tree-gap') - px('--dh-tree-pull')
    // the Drive folder rule's value: --dh-tree-pad + 2 * step
    const driveFolderIcon = px('--dh-tree-pad') + 2 * step
    // a tree row's icon column is its inline padding plus one step (slot + gap - pull)
    expect(driveFolderIcon).toBe(treeRowPadding(2) + TREE_STEP)
    expect(driveFolderIcon).toBe(44)
  })

  it('the Drive folder note text starts on the folder name column (UNI-2192)', () => {
    const css = sidebarCss.replace(/\/\*[\s\S]*?\*\//g, '')
    const rule =
      /\.dh-drive-folders-note\s*\{[^}]*?padding-inline-start:\s*calc\(\s*([^;]*?)\s*\);/.exec(css)
    // folder icon column (the folder rule's padding) + icon + gap
    expect(rule?.[1].replace(/\s+/g, ' ')).toBe(
      'var(--dh-tree-pad) + 2 * (var(--dh-tree-slot) + var(--dh-tree-gap) - var(--dh-tree-pull)) + var(--dh-tree-icon) + var(--dh-tree-gap)',
    )
    const step = px('--dh-tree-slot') + px('--dh-tree-gap') - px('--dh-tree-pull')
    expect(px('--dh-tree-pad') + 2 * step + px('--dh-tree-icon') + px('--dh-tree-gap')).toBe(70)
  })

  it('the Name from Drive action overlays the count column and shows on hover or focus only (UNI-2223 v3)', () => {
    const css = sidebarCss.replace(/\/\*[\s\S]*?\*\//g, '')
    const rule = /\.dh-drive-name-folder\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(rule).toMatch(/position:\s*absolute/)
    expect(rule).toMatch(/inset-inline-end:\s*var\(--dh-tree-end\);/)
    expect(rule).toMatch(/opacity:\s*0/)
    expect(css).toMatch(
      /\.dh-drive-folder-node:hover > \.dh-drive-name-folder,\s*\.dh-drive-folder-node:focus-within > \.dh-drive-name-folder\s*\{\s*opacity:\s*1;/,
    )
    // the count hides while the action shows, so the action reserves no label width
    expect(css).toMatch(
      /\.dh-drive-folder-node:hover:has\(> \.dh-drive-name-folder\) \.dh-drive-nav-count,\s*\.dh-drive-folder-node:focus-within:has\(> \.dh-drive-name-folder\) \.dh-drive-nav-count\s*\{\s*visibility:\s*hidden;/,
    )
    // chrome colours come from tokens, never a raw value
    expect(rule).not.toMatch(/#[0-9a-f]{3,8}|rgb\(/i)
  })
})
