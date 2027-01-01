/**
 * @vitest-environment jsdom
 *
 * UNI-3045: "Gần đây" keeps what one opened in other workspaces. Such a row says its own
 * workspace, names it only when the person is in it, and has no folder.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UniworkResult, UniworkWorkspaceRef } from '../src/shared/home-api'
import { LocaleProvider } from '../src/renderer/src/locale'
import { bulkActionsFor, bulkRowsFor } from '../src/renderer/src/doclist/bulk'
import { DocumentsHome } from '../src/renderer/src/uniwork-home/DocumentsHome'
import { resetZipDownloadStore } from '../src/renderer/src/uniwork-zip-download/zip-download-store'
import { fakeZipBridge } from './uniwork-zip-fake-bridge'
import type { DocumentsHomeDoc } from '../src/renderer/src/uniwork-home/documents-home-model'
import {
  onDocumentsIntentRoute,
  resetDocumentsIntentBusForTests,
  type DocumentsIntent,
} from '../src/renderer/src/documents-intent-bus'

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

const NOW = new Date(2026, 9, 21, 12, 0, 0)
const iso = (h: number) => new Date(2026, 9, 21, h, 0, 0).toISOString()
const ok = <T>(value: T): UniworkResult<T> => ({ ok: true, value })

const doc = (partial: Partial<DocumentsHomeDoc> & { id: string }): DocumentsHomeDoc => ({
  workspaceId: 'ws-1',
  title: `${partial.id}.docx`,
  format: 'docx',
  updatedAt: iso(9),
  kind: 'file',
  parentId: null,
  myLevel: 'manage',
  canEdit: true,
  canManage: true,
  ...partial,
})

const OWN = doc({
  id: 'r-own',
  parentId: 'f-plan',
  lastActivity: { kind: 'opened', at: iso(11) },
})
// of a workspace the person is in: the server names it
const NAMED = doc({
  id: 'r-named',
  workspaceId: 'ws-2',
  workspaceName: 'Phòng Tài chính',
  workspaceSlug: 'finance',
  lastActivity: { kind: 'opened', at: iso(10) },
})
// shared from a workspace the person is not in: no name
const UNNAMED = doc({
  id: 'r-unnamed',
  workspaceId: 'ws-9',
  myLevel: 'edit',
  canManage: false,
  lastActivity: { kind: 'opened', at: iso(8) },
})

describe('DocumentsHome: Recent across workspaces (UNI-3045)', () => {
  let host: HTMLDivElement
  let sidebarSlot: HTMLDivElement
  let root: Root
  let api: Record<string, ReturnType<typeof vi.fn>>
  let webUrl: ReturnType<typeof vi.fn>
  let onOpenDocument: ReturnType<typeof vi.fn>
  const workspaces: UniworkWorkspaceRef[] = [
    { id: 'ws-1', name: 'Công ty', slug: 'company', orgSlug: 'acme' },
    { id: 'ws-2', name: 'Phòng Tài chính', slug: 'finance', orgSlug: 'acme' },
  ]

  async function flush(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await Promise.resolve()
      })
    }
  }

  beforeEach(() => {
    localStorage.clear()
    resetDocumentsIntentBusForTests()
    localStorage.setItem('genoffice.lang', 'vi')
    document.documentElement.lang = 'vi'
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    onOpenDocument = vi.fn()
    const empty = () => ok({ documents: [], nextCursor: null })
    api = {
      uniworkFolderTree: vi.fn(async () =>
        ok([{ id: 'f-plan', parentId: null, title: 'Kế hoạch', position: 0, children: [] }]),
      ),
      uniworkListChildren: vi.fn(async () => ok({ items: [], nextCursor: null })),
      uniworkListDocuments: vi.fn(async () =>
        ok({ documents: [OWN, NAMED, UNNAMED], nextCursor: null }),
      ),
      uniworkListSharedWithMe: vi.fn(async () => empty()),
      uniworkListSharedByMe: vi.fn(async () => empty()),
      uniworkListTrash: vi.fn(async () => empty()),
      uniworkListShelved: vi.fn(async () => empty()),
      uniworkListSources: vi.fn(async () => ok({ items: [], nextCursor: null })),
      uniworkSearchDocuments: vi.fn(async () => ok({ items: [], nextCursor: null })),
      uniworkMoveDocument: vi.fn(async () => ok({})),
      uniworkCopyDocument: vi.fn(async () => ok({})),
      uniworkOpenNote: vi.fn(async () => true),
      onUniworkTreeChanged: vi.fn(() => () => {}),
      onUniworkDocRenamed: vi.fn(() => () => {}),
      onUniworkUploadProgress: vi.fn(() => () => {}),
    }
    webUrl = vi.fn(async () => 'https://app.example.com/link')
    const w = window as unknown as { aiOffice: unknown; home: unknown; uniworkWork: unknown }
    w.aiOffice = api
    w.home = api
    w.uniworkWork = { webUrl }
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => {}) },
    })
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

  async function mount(
    subView: 'recent' | 'workspace' = 'recent',
    onReadWorkspaces?: () => Promise<void>,
  ) {
    await act(async () => {
      root.render(
        createElement(
          LocaleProvider,
          { initial: 'vi' },
          createElement(DocumentsHome, {
            workspaceId: 'ws-1',
            workspaces,
            onOpenDocument,
            sidebarHost: sidebarSlot,
            initialSubView: subView,
            onReadWorkspaces,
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
  const row = (id: string) => host.querySelector<HTMLElement>(`[role="row"][data-doc-id="${id}"]`)!
  const secondLine = (id: string) => row(id).querySelector('.dh-doc-subpath')?.textContent ?? null
  const card = (id: string) =>
    host.querySelector<HTMLElement>(`.dh-continue-card[data-continue-id="${id}"]`)!
  const menuOf = async (id: string) => {
    await click(row(id).querySelector('.uw-row-menu-btn'))
    return Array.from(
      document.querySelectorAll<HTMLButtonElement>('.uw-row-menu-list [role="menuitem"]'),
    )
  }
  const labels = (items: HTMLButtonElement[]) => items.map((item) => item.textContent?.trim())

  it("shows a row's own workspace where the folder stands, and nothing when unnamed", async () => {
    await mount()
    expect(secondLine('r-own')).toBe('Kế hoạch')
    expect(secondLine('r-named')).toBe('Phòng Tài chính')
    expect(secondLine('r-unnamed')).toBeNull()
  })

  it('names the workspace on the Continue card too, after what happened', async () => {
    await mount()
    const when = (id: string) => card(id).querySelector('.dh-continue-by')?.textContent
    expect(when('r-named')).toBe('Bạn mở · 10:00 · Phòng Tài chính')
    expect(when('r-own')).toBe('Bạn mở · 11:00')
    expect(when('r-unnamed')).toBe('Bạn mở · 08:00')
  })

  it('names it on the strip of the workspace screen as well', async () => {
    await mount('workspace')
    expect(card('r-named').querySelector('.dh-continue-by')?.textContent).toBe(
      'Bạn mở · 10:00 · Phòng Tài chính',
    )
  })

  it('opens a row of another workspace with its own workspace', async () => {
    await mount()
    await click(card('r-unnamed'))
    expect(onOpenDocument).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'r-unnamed', workspaceId: 'ws-9' }),
    )
  })

  it('links to the workspace of the row when the person is in it', async () => {
    await mount()
    const items = await menuOf('r-named')
    await click(items.find((item) => item.textContent?.trim() === 'Sao chép link'))
    expect(webUrl).toHaveBeenCalledWith(
      expect.objectContaining({ wsSlug: 'finance', id: 'r-named' }),
    )
  })

  it('links through this workspace when the person is not in that one', async () => {
    await mount()
    const items = await menuOf('r-unnamed')
    await click(items.find((item) => item.textContent?.trim() === 'Sao chép link'))
    expect(webUrl).toHaveBeenCalledWith(
      expect.objectContaining({ wsSlug: 'company', id: 'r-unnamed' }),
    )
  })

  it('offers no move and no copy where the person has no place in that workspace', async () => {
    await mount()
    const unnamed = labels(await menuOf('r-unnamed'))
    expect(unnamed).toContain('Đổi tên')
    expect(unnamed).not.toContain('Di chuyển')
    expect(unnamed).not.toContain('Tạo bản sao')
  })

  it('offers a copy but no move on a row of another workspace one is in, as the web', async () => {
    await mount()
    const named = labels(await menuOf('r-named'))
    expect(named).toContain('Đổi tên')
    expect(named).toContain('Tạo bản sao')
    expect(named).not.toContain('Di chuyển')
  })

  it('keeps move on a row of the chosen workspace', async () => {
    await mount()
    expect(labels(await menuOf('r-own'))).toContain('Di chuyển')
  })

  it('draws the time under what happened in the monospaced face, as the web', async () => {
    await mount()
    const time = row('r-own').querySelector('.dh-special-sub')
    expect(time?.textContent).toBe('11:00')
    expect(time?.classList.contains('dh-special-mono')).toBe(true)
  })

  it('opens a folder of another workspace in that workspace, and makes nothing in it here', async () => {
    const folder = doc({
      id: 'r-folder',
      title: 'Hợp đồng',
      kind: 'folder',
      format: null,
      workspaceId: 'ws-2',
      workspaceName: 'Phòng Tài chính',
    })
    api.uniworkListDocuments.mockImplementation(async () =>
      ok({ documents: [folder], nextCursor: null }),
    )
    const asked: DocumentsIntent[] = []
    const stop = onDocumentsIntentRoute((intent) => asked.push(intent))
    await mount()
    expect(labels(await menuOf('r-folder'))).not.toContain('Thư mục con mới')
    await click(row('r-folder').querySelector('.dh-doc-open'))
    stop()
    expect(asked).toContainEqual({ kind: 'folder', folderId: 'r-folder', workspaceId: 'ws-2' })
  })

  it("takes a seat from the answer of Recent, not from the shell's list", async () => {
    // the shell's list is old: it still holds ws-2 (left since) and not ws-3 (joined since)
    const left = doc({ id: 'r-left', workspaceId: 'ws-2' })
    const joined = doc({
      id: 'r-joined',
      workspaceId: 'ws-3',
      workspaceName: 'Khối Kho',
      workspaceSlug: 'kho',
    })
    // the row's own slug stands before a list that still has the old one
    const renamed = doc({
      id: 'r-renamed',
      workspaceId: 'ws-2',
      workspaceName: 'Phòng Tài chính',
      workspaceSlug: 'tai-chinh',
    })
    api.uniworkListDocuments.mockImplementation(async () =>
      ok({ documents: [left, joined, renamed], nextCursor: null }),
    )
    await mount()
    const gone = await menuOf('r-left')
    expect(labels(gone)).not.toContain('Tạo bản sao')
    await click(gone.find((item) => item.textContent?.trim() === 'Sao chép link'))
    expect(webUrl).toHaveBeenLastCalledWith(
      expect.objectContaining({ wsSlug: 'company', id: 'r-left' }),
    )
    const held = await menuOf('r-joined')
    expect(labels(held)).toContain('Tạo bản sao')
    await click(held.find((item) => item.textContent?.trim() === 'Sao chép link'))
    expect(webUrl).toHaveBeenLastCalledWith(
      expect.objectContaining({ orgSlug: 'acme', wsSlug: 'kho', id: 'r-joined' }),
    )
    const fresh = await menuOf('r-renamed')
    await click(fresh.find((item) => item.textContent?.trim() === 'Sao chép link'))
    expect(webUrl).toHaveBeenLastCalledWith(
      expect.objectContaining({ wsSlug: 'tai-chinh', id: 'r-renamed' }),
    )
  })

  describe("a folder of a workspace the shell's list does not have yet", () => {
    const folder = doc({
      id: 'r-new-folder',
      title: 'Kho mới',
      kind: 'folder',
      format: null,
      workspaceId: 'ws-3',
      workspaceName: 'Khối Kho',
      workspaceSlug: 'kho',
      lastActivity: { kind: 'opened', at: iso(11) },
    })
    let asked: DocumentsIntent[]
    let stop: () => void
    let answer: () => Promise<void>
    let read: ReturnType<typeof vi.fn>

    beforeEach(() => {
      api.uniworkListDocuments.mockImplementation(async () =>
        ok({ documents: [folder], nextCursor: null }),
      )
      asked = []
      stop = onDocumentsIntentRoute((intent) => asked.push(intent))
      let done!: () => void
      const held = new Promise<void>((resolve) => {
        done = resolve
      })
      read = vi.fn(() => held)
      answer = async () => {
        done()
        await flush()
      }
    })
    afterEach(() => stop())

    const openRow = () => click(row('r-new-folder').querySelector('.dh-doc-open'))
    const there = { kind: 'folder', folderId: 'r-new-folder', workspaceId: 'ws-3' }

    it('reads the list again once for several presses, then opens there', async () => {
      await mount('recent', read)
      await openRow()
      await click(card('r-new-folder'))
      expect(asked).toEqual([])
      expect(read).toHaveBeenCalledTimes(1)
      await answer()
      expect(asked).toEqual([there])
    })

    it('drops the press when the person went elsewhere meanwhile', async () => {
      await mount('recent', read)
      await openRow()
      await click(
        Array.from(sidebarSlot.querySelectorAll('button')).find((button) =>
          button.textContent?.includes('Tài liệu của workspace'),
        ),
      )
      await answer()
      expect(asked).toEqual([])
    })

    it('opens at once when the list has it', async () => {
      workspaces.push({ id: 'ws-3', name: 'Khối Kho', slug: 'kho', orgSlug: 'acme' })
      await mount('recent', read)
      await openRow()
      workspaces.pop()
      expect(read).not.toHaveBeenCalled()
      expect(asked).toEqual([there])
    })
  })

  it.each(['recent', 'workspace'] as const)(
    'marks the Continue cards of the %s screen as it marks the rows',
    async (screen) => {
      const folder = doc({
        id: 'r-shared-folder',
        title: 'Hồ sơ',
        kind: 'folder',
        format: null,
        workspaceId: 'ws-9',
        lastActivity: { kind: 'opened', at: iso(11) },
      })
      api.uniworkListDocuments.mockImplementation(async () =>
        ok({ documents: [folder], nextCursor: null }),
      )
      const asked: DocumentsIntent[] = []
      const stop = onDocumentsIntentRoute((intent) => asked.push(intent))
      await mount(screen)
      await click(card('r-shared-folder'))
      stop()
      // no seat there: never that workspace's folder view
      expect(asked).toEqual([])
    },
  )

  it('keeps what a cancelled save dialog left behind selected', async () => {
    const bridge = fakeZipBridge()
    const save = bridge.downloadFile.bind(bridge)
    // the second dialog is cancelled
    bridge.downloadFile = async (input) => {
      const saved = await save(input)
      return bridge.files.length === 2 ? { ok: false, path: null, code: 'dialog_canceled' } : saved
    }
    api.zipDownload = bridge as unknown as ReturnType<typeof vi.fn>
    await mount()
    const box = (id: string) => row(id).querySelector<HTMLInputElement>('input[type="checkbox"]')!
    for (const id of ['r-own', 'r-named', 'r-unnamed']) await click(box(id))
    await click(host.querySelector('[data-bulk-action="download"]'))
    expect(bridge.files.map((f) => f.documentId)).toEqual(['r-own', 'r-named'])
    expect(['r-own', 'r-named', 'r-unnamed'].map((id) => box(id).checked)).toEqual([
      false,
      true,
      true,
    ])
    resetZipDownloadStore()
  })

  it('offers the next page of a short one that has a cursor', async () => {
    api.uniworkListDocuments.mockImplementation(async (q: { cursor?: string }) =>
      q.cursor
        ? ok({ documents: [NAMED], nextCursor: null })
        : ok({ documents: [OWN], nextCursor: 'c2' }),
    )
    await mount()
    await click(
      Array.from(host.querySelectorAll('button')).find(
        (button) => button.textContent?.trim() === 'Tải thêm',
      ),
    )
    expect(api.uniworkListDocuments).toHaveBeenCalledWith(expect.objectContaining({ cursor: 'c2' }))
    expect(row('r-named')).toBeTruthy()
  })
})

describe('the bulk bar over rows of "Gần đây" (UNI-3045)', () => {
  const five = ['share', 'move', 'download', 'shelve', 'trash']
  const away = doc({ id: 'b-away', workspaceId: 'ws-2', elsewhere: true })

  it("has the web's five actions, in its order, for rows one manages", () => {
    expect(bulkActionsFor('recent', [OWN], true, true)).toEqual(five)
    expect(bulkActionsFor('recent', [OWN, away], true, true)).toEqual(five)
  })

  it('moves the rows of the chosen workspace only, as the web', () => {
    const picked = bulkRowsFor('move', 'recent', [OWN, away])
    expect(picked.docs.map((d) => d.id)).toEqual(['r-own'])
    expect(picked.skipped.map((d) => d.id)).toEqual(['b-away'])
    expect(bulkActionsFor('recent', [away], true, true)).toEqual(five.filter((id) => id !== 'move'))
  })
})
