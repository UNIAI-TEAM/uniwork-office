/**
 * @vitest-environment jsdom
 *
 * UNI-3045: "Từ workspace khác" as on the web: four cards on the Documents home and the full list
 * with its source segment, type chips and five columns. A server without the route, an error or
 * nothing to show draws no strip.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createUniworkDocsClient } from '../src/main/uniwork-docs/client'
import type { UniworkDocError } from '../src/main/uniwork-docs/errors'
import type {
  UniworkOtherItem,
  UniworkOtherPage,
  UniworkResult,
  UniworkWorkspaceRef,
} from '../src/shared/home-api'
import { LocaleProvider } from '../src/renderer/src/locale'
import { DocumentsHome } from '../src/renderer/src/uniwork-home/DocumentsHome'
import { fakeZipBridge } from './uniwork-zip-fake-bridge'
import type { DocumentsHomeDoc } from '../src/renderer/src/uniwork-home/documents-home-model'
import { resetZipDownloadStore } from '../src/renderer/src/uniwork-zip-download/zip-download-store'
import { nobodyOnScreen, onScreen } from './uniwork-write-owner-person'
import { DOC_SHARE_CHANGED_EVENT } from '../src/renderer/src/uniwork-folders/first-save-share'

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

const NOW = new Date(2026, 9, 21, 12, 0, 0)
const iso = (day: number, hour = 8) => new Date(2026, 9, day, hour, 0, 0).toISOString()
const ok = <T>(value: T): UniworkResult<T> => ({ ok: true, value })

const doc = (partial: Partial<DocumentsHomeDoc> & { id: string }): DocumentsHomeDoc => ({
  workspaceId: 'ws-2',
  title: `${partial.id}.docx`,
  format: 'docx',
  updatedAt: iso(1),
  kind: 'file',
  parentId: null,
  myLevel: 'view',
  canEdit: false,
  canManage: false,
  ...partial,
})

const chatFile: UniworkOtherItem = {
  kind: 'file',
  facts: {
    source: 'chat',
    title: 'khoi-kho',
    sentBy: { id: 'u-2', name: 'Trần Hà' },
    sentAt: iso(21),
    level: 'view',
  },
  file: {
    id: 'chat:att-1',
    source: 'chat',
    parent: { kind: 'chat_channel', id: 'room-1', title: 'khoi-kho' },
    name: 'bang-cong.xlsx',
    mimeType: '',
    extension: 'xlsx',
    sizeBytes: 100,
    updatedAt: iso(21),
    owner: { id: 'u-2', name: 'Trần Hà' },
    canOpenInApp: true,
    canSave: true,
  },
}
const meetingDoc: UniworkOtherItem = {
  kind: 'document',
  document: doc({ id: 'o-meet', title: 'Biên bản.docx', myLevel: 'comment' }),
  facts: {
    source: 'meeting',
    title: 'Giao ban tuần',
    sentBy: { id: 'u-3', name: 'Lê An' },
    sentAt: iso(20),
    level: 'comment',
  },
}
const sharedDoc: UniworkOtherItem = {
  kind: 'document',
  document: doc({
    id: 'o-share',
    title: 'Quy chế.docx',
    workspaceId: 'ws-9',
    myLevel: 'manage',
    canEdit: true,
    canManage: true,
  }),
  facts: { source: 'share', title: '', sentBy: null, sentAt: iso(14), level: 'manage' },
}
const taskFile: UniworkOtherItem = {
  ...chatFile,
  kind: 'file',
  facts: { ...chatFile.facts, source: 'task', title: 'KHO-12', sentAt: iso(2) },
  file: {
    ...(chatFile as Extract<UniworkOtherItem, { kind: 'file' }>).file,
    id: 'task:att-2',
    source: 'task',
    parent: { kind: 'task', id: 't-1', title: 'KHO-12' },
    name: 'phieu-nhap.pdf',
    extension: 'pdf',
    canSave: false,
  },
}
const FOUR = [chatFile, meetingDoc, sharedDoc, taskFile]
const pageOf = (items: UniworkOtherItem[], more: Partial<UniworkOtherPage> = {}) =>
  ok<UniworkOtherPage>({ items, nextCursor: null, searchable: false, ...more })

/** the bridge as main answers an HTTP refusal: the real client over that status */
const overHttp = async (status: number, body: unknown = {}) => {
  const client = createUniworkDocsClient({
    apiOrigin: 'https://uniwork.example',
    authorized: <T>(call: (t: string) => Promise<T>) => call('tok'),
    isSignedIn: () => true,
    fetch: async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
  })
  try {
    return ok(await client.listOtherWorkspaces({ workspaceId: 'ws-1' }))
  } catch (error) {
    return { ok: false as const, error: (error as UniworkDocError).code }
  }
}

describe('DocumentsHome: Từ workspace khác (UNI-3045)', () => {
  let host: HTMLDivElement
  let sidebarSlot: HTMLDivElement
  let root: Root
  let api: Record<string, ReturnType<typeof vi.fn>>
  let onOpenDocument: ReturnType<typeof vi.fn>
  const workspaces: UniworkWorkspaceRef[] = [
    { id: 'ws-1', name: 'Công ty', slug: 'company', orgSlug: 'acme' },
  ]

  async function flush(): Promise<void> {
    for (let i = 0; i < 8; i++) {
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
    onOpenDocument = vi.fn()
    const empty = () => ok({ documents: [], nextCursor: null })
    api = {
      uniworkFolderTree: vi.fn(async () => ok([])),
      uniworkListChildren: vi.fn(async () => ok({ items: [], nextCursor: null })),
      uniworkListDocuments: vi.fn(async () => empty()),
      uniworkListSharedWithMe: vi.fn(async () => empty()),
      uniworkListSharedByMe: vi.fn(async () => empty()),
      uniworkListTrash: vi.fn(async () => empty()),
      uniworkListShelved: vi.fn(async () => empty()),
      uniworkListSources: vi.fn(async () => ok({ items: [], nextCursor: null })),
      uniworkListOtherWorkspaces: vi.fn(async () => pageOf(FOUR)),
      uniworkOpenSource: vi.fn(async () => ok({})),
      uniworkDownloadSource: vi.fn(async () => ok({ path: null })),
      uniworkSaveSource: vi.fn(async () => ok({ id: 'd-new' })),
      uniworkSearchDocuments: vi.fn(async () => ok({ items: [], nextCursor: null })),
      uniworkOpenNote: vi.fn(async () => true),
      onUniworkTreeChanged: vi.fn(() => () => {}),
      onUniworkDocRenamed: vi.fn(() => () => {}),
      onUniworkUploadProgress: vi.fn(() => () => {}),
    }
    const w = window as unknown as { aiOffice: unknown; home: unknown }
    w.aiOffice = api
    w.home = api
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

  async function mount(
    subView: 'workspace' | 'other-workspaces' = 'workspace',
    props: {
      workspaceId?: string
      ownerEpoch?: number
    } = {},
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
  const strip = () => host.querySelector<HTMLElement>('[data-other-strip]')
  const cards = () => Array.from(strip()?.querySelectorAll<HTMLElement>('.dh-continue-card') ?? [])
  const rows = () => Array.from(host.querySelectorAll<HTMLElement>('.dh-doc-table .dh-doc-row'))
  const rowOf = (id: string) =>
    host.querySelector<HTMLElement>(
      `.dh-doc-row[data-doc-id="${id}"], .dh-doc-row[data-source-id="${id}"]`,
    )!
  const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim()
  const cell = (id: string, col: string) => text(rowOf(id).querySelector(`[data-col="${col}"]`))
  const lastQuery = () => api.uniworkListOtherWorkspaces!.mock.calls.at(-1)![0]
  const menuOf = async (id: string) => {
    await click(rowOf(id).querySelector('.uw-row-menu-btn'))
    return Array.from(
      document.querySelectorAll<HTMLButtonElement>('.uw-row-menu-list [role="menuitem"]'),
    ).map((item) => item.textContent?.trim())
  }

  const box = () => host.querySelector<HTMLInputElement>('.dh-search-input')!
  const type = async (value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), value)
      box().dispatchEvent(new Event('input', { bubbles: true }))
    })
    await flush()
  }
  /** the server is asked once the typing pauses */
  const pause = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    await flush()
  }
  const skeleton = () => host.querySelector('.uw-pick-skeleton')
  const words = () =>
    api.uniworkListOtherWorkspaces!.mock.calls.flatMap(([query]) => (query.q ? [query.q] : []))

  describe('the strip on the home', () => {
    it('shows four cards with their source and day, from its own request', async () => {
      await mount()
      expect(text(strip()!.querySelector('h2'))).toBe('Từ workspace khác')
      expect(api.uniworkListOtherWorkspaces).toHaveBeenCalledWith({ workspaceId: 'ws-1', limit: 4 })
      expect(cards().map((card) => text(card.querySelector('.dh-continue-name')))).toEqual([
        'bang-cong.xlsx',
        'Biên bản.docx',
        'Quy chế.docx',
        'phieu-nhap.pdf',
      ])
      expect(cards().map((card) => text(card.querySelector('.dh-continue-when')))).toEqual([
        'khoi-kho· Hôm nay',
        'Giao ban tuần· Hôm qua',
        'Chia sẻ· 14/10',
        'KHO-12· 02/10',
      ])
    })

    it('opens a document with its own workspace and a file through its source', async () => {
      await mount()
      await click(cards()[1])
      expect(onOpenDocument).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'o-meet', workspaceId: 'ws-2' }),
      )
      await click(cards()[0])
      expect(api.uniworkOpenSource).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: 'ws-1', sourceId: 'chat:att-1', origin: 'chat' }),
      )
    })

    it('"Xem tất cả" opens the list', async () => {
      await mount()
      await click(strip()!.querySelector('.dh-continue-all'))
      expect(text(host.querySelector('.uwf-crumbs'))).toBe(
        'Tài liệu của workspace›Từ workspace khác',
      )
      expect(rows()).toHaveLength(4)
    })

    it('draws nothing when there is nothing', async () => {
      api.uniworkListOtherWorkspaces!.mockResolvedValue(pageOf([]))
      await mount()
      expect(strip()).toBeNull()
    })

    it('draws nothing and says nothing when the read fails', async () => {
      api.uniworkListOtherWorkspaces!.mockResolvedValue({ ok: false, error: 'network' })
      await mount()
      expect(strip()).toBeNull()
      expect(host.querySelector('[role="alert"]')).toBeNull()
    })

    it('draws nothing when the bridge has no such call', async () => {
      delete api.uniworkListOtherWorkspaces
      await mount()
      expect(strip()).toBeNull()
    })
  })

  // as the web under 40rem, where the column Từ is gone
  it('draws no header row on the narrowest window', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 600,
    } as DOMRect)
    await mount('other-workspaces')
    expect(rows()).toHaveLength(4)
    expect(host.querySelector('.dh-doc-head')).toBeNull()
  })

  // jsdom lays nothing out: these are the rules that drop the day out of sight on a narrow card.
  it('lets the day of a narrow strip card give way to the source', () => {
    const css = readFileSync(
      resolve(__dirname, '../src/renderer/src/doclist/from-other.css'),
      'utf8',
    )
    expect(css).toMatch(
      /\[data-other-strip\] \.dh-continue-card \{\s*container: other-card \/ inline-size;/,
    )
    expect(css).toMatch(
      /@container other-card \(max-width: 224px\) \{\s*\.dh-continue-when \{\s*flex-wrap: wrap;\s*height: 1lh;\s*overflow: hidden;/,
    )
  })

  // the tracks are the web's; with more padding than the web's 8px the names in them are cut
  it('pads its four columns as the web does', () => {
    const css = readFileSync(
      resolve(__dirname, '../src/renderer/src/doclist/from-other.css'),
      'utf8',
    )
    expect(css).toMatch(
      /\.dh-doc-head > :is\(\[data-col='from'\], \[data-col='sender'\], \[data-col='level'\], \[data-col='sent'\]\),\s*\.dh-doc-row > :is\(\[data-col='from'\], \[data-col='sender'\], \[data-col='level'\], \[data-col='sent'\]\) \{\s*padding-inline: 8px;/,
    )
  })

  // as the web on a phone: the five words scroll, and no bar is drawn under them
  it('scrolls the source segment without a bar', () => {
    const css = readFileSync(
      resolve(__dirname, '../src/renderer/src/doclist/from-other.css'),
      'utf8',
    )
    expect(css).toMatch(
      /\.dh-other-segment \{\s*max-width: 100%;\s*overflow-x: auto;\s*scrollbar-width: none;/,
    )
  })

  describe('the list', () => {
    it("lists the server's rows in its order with the five columns", async () => {
      await mount('other-workspaces')
      expect(
        Array.from(host.querySelectorAll('.dh-doc-head [role="columnheader"]'), text).filter(
          Boolean,
        ),
      ).toEqual(['Tên', 'Từ', 'Người gửi', 'Quyền của tôi', 'Ngày gửi'])
      expect(rows().map((row) => row.dataset.docId ?? row.dataset.sourceId)).toEqual([
        'chat:att-1',
        'o-meet',
        'o-share',
        'task:att-2',
      ])
      expect(cell('chat:att-1', 'from')).toBe('khoi-kho')
      expect(cell('chat:att-1', 'sender')).toContain('Trần Hà')
      expect(cell('chat:att-1', 'level')).toBe('Chỉ xem')
      expect(cell('chat:att-1', 'sent')).toBe('Hôm nay')
      expect(cell('o-meet', 'level')).toBe('Nhận xét')
      expect(cell('o-share', 'from')).toBe('Chia sẻ')
      expect(cell('o-share', 'sender')).toBe('—')
      expect(cell('o-share', 'level')).toBe('Quản lý')
    })

    it('keeps "Tài liệu của workspace" lit in the side list', async () => {
      await mount('other-workspaces')
      expect(
        sidebarSlot.querySelector('[data-nav="workspace"]')?.getAttribute('aria-current'),
      ).toBe('page')
    })

    it('goes back to the home from the breadcrumb', async () => {
      await mount('other-workspaces')
      await click(host.querySelector('.uwf-crumbs .uwf-crumb-btn'))
      expect(host.querySelector('.uwf-crumbs')).toBeNull()
      expect(strip()).not.toBeNull()
    })

    it('asks the server for the source and the types picked', async () => {
      await mount('other-workspaces')
      const segment = Array.from(
        host.querySelectorAll<HTMLButtonElement>('[data-other-source] button'),
      )
      expect(segment.map(text)).toEqual([
        'Tất cả',
        'Trò chuyện',
        'Cuộc họp',
        'Công việc',
        'Chia sẻ',
      ])
      await click(segment[2])
      expect(lastQuery()).toEqual({ workspaceId: 'ws-1', source: 'meeting' })
      await click(host.querySelector('.dh-chip[data-type="pdf"]'))
      expect(lastQuery()).toEqual({ workspaceId: 'ws-1', source: 'meeting', types: ['pdf'] })
    })

    it('has no Người sửa or Cập nhật filter: the route takes neither', async () => {
      await mount('other-workspaces')
      await click(host.querySelector('.dh-filter-more'))
      expect(host.querySelector('select[data-filter]')).toBeNull()
    })

    it('reads the next page by the cursor, also after a short page', async () => {
      api.uniworkListOtherWorkspaces!.mockImplementation(async (q: { cursor?: string }) =>
        q.cursor ? pageOf([taskFile]) : pageOf([chatFile], { nextCursor: 'c2' }),
      )
      await mount('other-workspaces')
      expect(rows()).toHaveLength(1)
      await click(host.querySelector('.dh-load-more-row button'))
      expect(lastQuery()).toEqual({ workspaceId: 'ws-1', cursor: 'c2' })
      expect(rows()).toHaveLength(2)
      expect(host.querySelector('.dh-load-more-row')).toBeNull()
    })

    it('offers by the level: no rename or trash on a row one may only view, never a move', async () => {
      await mount('other-workspaces')
      const view = await menuOf('o-meet')
      expect(view).toContain('Mở')
      expect(view).not.toContain('Đổi tên')
      expect(view).not.toContain('Chuyển vào thùng rác')
      await click(document.body)
      const manage = await menuOf('o-share')
      expect(manage).toContain('Đổi tên')
      expect(manage).not.toContain('Di chuyển')
    })

    it('a file row offers what the server vouches for', async () => {
      await mount('other-workspaces')
      expect(await menuOf('chat:att-1')).toEqual(['Mở (chỉ xem)', 'Tải xuống', 'Lưu vào thư mục'])
      await click(document.body)
      // the task file says can_save false
      expect(await menuOf('task:att-2')).toEqual(['Mở (chỉ xem)', 'Tải xuống'])
    })

    it('has a search box only when the server said it can search', async () => {
      await mount('other-workspaces')
      expect(host.querySelector('.dh-search-input')).toBeNull()
    })

    it('sends the words to the server that can search, once the typing pauses', async () => {
      api.uniworkListOtherWorkspaces!.mockResolvedValue(pageOf(FOUR, { searchable: true }))
      await mount('other-workspaces')
      expect(box().maxLength).toBe(200)
      await type('bi')
      await type('biên bản')
      await pause()
      expect(words()).toEqual(['biên bản'])
      expect(lastQuery()).toEqual({ workspaceId: 'ws-1', q: 'biên bản' })
      expect(api.uniworkSearchDocuments).not.toHaveBeenCalled()
    })

    it('shows that it is searching, and a late answer of older words changes nothing', async () => {
      let answerFirst: (value: unknown) => void = () => {}
      api.uniworkListOtherWorkspaces!.mockImplementation((query: { q?: string }) => {
        if (query.q === 'một') return new Promise((resolve) => (answerFirst = resolve))
        return Promise.resolve(pageOf(query.q === 'hai' ? [chatFile] : FOUR, { searchable: true }))
      })
      await mount('other-workspaces')
      await type('một')
      await pause()
      expect(skeleton()).not.toBeNull()
      expect(rows()).toHaveLength(0)

      await type('hai')
      await pause()
      expect(skeleton()).toBeNull()
      expect(rows()).toHaveLength(1)
      await act(async () => {
        answerFirst(pageOf([taskFile], { searchable: true }))
      })
      await flush()
      expect(rows().map((row) => row.dataset.sourceId)).toEqual(['chat:att-1'])
    })

    it('starts a new search from the first page', async () => {
      api.uniworkListOtherWorkspaces!.mockImplementation(async (query: { cursor?: string }) =>
        query.cursor
          ? pageOf([taskFile], { searchable: true })
          : pageOf([chatFile], { nextCursor: 'c2', searchable: true }),
      )
      await mount('other-workspaces')
      await click(host.querySelector('.dh-load-more-row button'))
      await type('phiếu')
      await pause()
      expect(lastQuery()).toEqual({ workspaceId: 'ws-1', q: 'phiếu' })
      expect(rows()).toHaveLength(1)
    })

    it('names the box for what it searches: the names', async () => {
      api.uniworkListOtherWorkspaces!.mockResolvedValue(pageOf(FOUR, { searchable: true }))
      await mount('other-workspaces')
      expect(box().placeholder).toBe('Tìm theo tên')
      expect(box().getAttribute('aria-label')).toBe('Tìm theo tên')
    })

    it('closes the box after one answer without searchable, until the list is opened again', async () => {
      let searchable = true
      api.uniworkListOtherWorkspaces!.mockImplementation(async (query: { q?: string }) =>
        pageOf(FOUR, { searchable: query.q ? false : searchable }),
      )
      await mount('other-workspaces')
      await type('biên')
      await pause()
      expect(box()).toBeNull()
      expect(lastQuery()).toEqual({ workspaceId: 'ws-1' })

      // a later answer that has it again does not flip the box back
      searchable = true
      await click(host.querySelectorAll('[data-other-source] button')[2])
      expect(box()).toBeNull()

      await click(host.querySelector('.uwf-crumbs .uwf-crumb-btn'))
      await click(strip()!.querySelector('.dh-continue-all'))
      expect(box().value).toBe('')
      expect(lastQuery()).toEqual({ workspaceId: 'ws-1' })
    })

    it('keeps the rows when a further page only fails on the network', async () => {
      api.uniworkListOtherWorkspaces!.mockImplementation(async (query: { cursor?: string }) =>
        query.cursor ? { ok: false, error: 'network' } : pageOf(FOUR, { nextCursor: 'c2' }),
      )
      await mount('other-workspaces')
      await click(host.querySelector('.dh-load-more-row button'))
      expect(rows()).toHaveLength(4)
    })

    const reread = async () => {
      await act(async () => {
        window.dispatchEvent(new Event(DOC_SHARE_CHANGED_EVENT))
      })
      await flush()
    }
    const alert = () => host.querySelector<HTMLElement>('[role="alert"]')
    const retry = () =>
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => text(button) === 'Thử lại',
      )
    const more = () => host.querySelector<HTMLButtonElement>('.dh-load-more-row button')

    /** 404 and 501 show the empty list, as the web; 403 and 410 say no access and offer again */
    const expectRefused = (status: number) => {
      expect(rows()).toHaveLength(0)
      expect(more()).toBeNull()
      if (status === 404 || status === 501) {
        expect(alert()).toBeNull()
        expect(text(host.querySelector('.dh-empty-state .dh-empty'))).toBe(
          'Chưa có gì từ workspace khác',
        )
      } else {
        expect(text(alert())).toContain('Bạn không có quyền')
        expect(retry()).toBeTruthy()
      }
    }

    it.each([403, 404, 410, 501])(
      'takes the rows off when the list read again answers %i',
      async (status) => {
        await mount('other-workspaces')
        expect(rows()).toHaveLength(4)
        api.uniworkListOtherWorkspaces!.mockImplementation(() => overHttp(status))
        await reread()
        expectRefused(status)
      },
    )

    it.each([403, 404, 410, 501])(
      'takes the rows off when a further page answers %i',
      async (status) => {
        api.uniworkListOtherWorkspaces!.mockImplementation(async (query: { cursor?: string }) =>
          query.cursor ? overHttp(status) : pageOf(FOUR, { nextCursor: 'c2' }),
        )
        await mount('other-workspaces')
        expect(rows()).toHaveLength(4)
        await click(more())
        expectRefused(status)
      },
    )

    it.each([
      [403, { error: { code: 'member_deactivated' } }],
      [403, { error: { code: 'organization_suspended' } }],
    ])('takes the rows off for a %i of the whole account (%o)', async (status, body) => {
      await mount('other-workspaces')
      api.uniworkListOtherWorkspaces!.mockImplementation(() => overHttp(status, body))
      await reread()
      expect(rows()).toHaveLength(0)
      expect(retry()).toBeTruthy()
    })

    it('keeps a refusal: a later server fault brings no row back', async () => {
      await mount('other-workspaces')
      api.uniworkListOtherWorkspaces!.mockImplementation(() => overHttp(403))
      await reread()
      api.uniworkListOtherWorkspaces!.mockImplementation(() => overHttp(500))
      await reread()
      expect(rows()).toHaveLength(0)
      expect(retry()).toBeTruthy()

      api.uniworkListOtherWorkspaces!.mockResolvedValue(pageOf(FOUR))
      await click(retry())
      expect(rows()).toHaveLength(4)
      expect(alert()).toBeNull()
    })

    it('keeps its rows and cursor when reading again fails on the way, and offers again', async () => {
      api.uniworkListOtherWorkspaces!.mockResolvedValue(pageOf(FOUR, { nextCursor: 'c2' }))
      await mount('other-workspaces')
      api.uniworkListOtherWorkspaces!.mockImplementation(() => overHttp(500))
      await reread()
      expect(rows()).toHaveLength(4)
      expect(alert()).not.toBeNull()
      expect(retry()).toBeTruthy()

      api.uniworkListOtherWorkspaces!.mockResolvedValue(pageOf([taskFile]))
      await click(more())
      expect(lastQuery()).toEqual({ workspaceId: 'ws-1', cursor: 'c2' })
      expect(rows()).toHaveLength(5)
    })

    it('Thử lại over the kept rows reads the list again', async () => {
      await mount('other-workspaces')
      api.uniworkListOtherWorkspaces!.mockResolvedValue({ ok: false, error: 'network' })
      await reread()
      api.uniworkListOtherWorkspaces!.mockResolvedValue(pageOf([chatFile]))
      await click(retry())
      expect(rows()).toHaveLength(1)
      expect(alert()).toBeNull()
    })

    it('keeps nothing of another filter when its read fails', async () => {
      await mount('other-workspaces')
      api.uniworkListOtherWorkspaces!.mockResolvedValue({ ok: false, error: 'network' })
      await click(host.querySelectorAll('[data-other-source] button')[1])
      expect(rows()).toHaveLength(0)
      expect(retry()).toBeTruthy()
    })

    it('takes no further page while the list is read again', async () => {
      api.uniworkListOtherWorkspaces!.mockResolvedValue(pageOf(FOUR, { nextCursor: 'c2' }))
      await mount('other-workspaces')
      api.uniworkListOtherWorkspaces!.mockImplementation(() => new Promise(() => {}))
      await reread()
      expect(more()).toBeNull()
    })

    it('a late answer changes nothing once Google Drive is open, also not its words', async () => {
      Reflect.set(window, 'uniworkDrive', {
        isAvailable: vi.fn(async () => true),
        listConnections: vi.fn(async () =>
          ok([
            {
              id: 'dc-1',
              provider: 'google',
              googleEmail: 'minh@company.vn',
              status: 'active',
              needsReconnect: false,
              linkedFileCount: 0,
              connectedAt: iso(1),
              updatedAt: iso(1),
            },
          ]),
        ),
        listFiles: vi.fn(async () => ok({ files: [], totalCount: 0, nextCursor: null })),
        getFile: vi.fn(),
        getHistory: vi.fn(),
        unlink: vi.fn(),
        openOnGoogle: vi.fn(),
      })
      try {
        let late: (value: unknown) => void = () => {}
        api.uniworkListOtherWorkspaces!.mockImplementation((query: { q?: string }) =>
          query.q
            ? new Promise((resolve) => (late = resolve))
            : Promise.resolve(pageOf(FOUR, { searchable: true })),
        )
        await mount('other-workspaces')
        await type('biên')
        await pause()
        await click(sidebarSlot.querySelector('[data-nav="google-drive"]'))
        await type('hợp đồng')
        await act(async () => {
          late(pageOf(FOUR))
        })
        await flush()
        expect(box().value).toBe('hợp đồng')
      } finally {
        Reflect.deleteProperty(window, 'uniworkDrive')
      }
    })

    it.each([
      ['a type', async () => click(host.querySelector('.dh-chip[data-type="pdf"]')), null],
      [
        'words',
        async () => {
          await type('xyz')
          await pause()
        },
        'xyz',
      ],
    ])('empty after %s: one button clears both and keeps the source', async (_n, narrow, q) => {
      api.uniworkListOtherWorkspaces!.mockImplementation(
        async (query: { q?: string; types?: string[] }) =>
          pageOf(query.q || query.types ? [] : FOUR, { searchable: true }),
      )
      await mount('other-workspaces')
      await click(host.querySelectorAll('[data-other-source] button')[2])
      await narrow()
      if (q) await click(host.querySelector('.dh-chip[data-type="pdf"]'))
      const shown = text(host.querySelector('.dl-state'))
      if (q) {
        expect(shown).toContain('Không có kết quả cho “xyz”')
        expect(shown).toContain('Không có tên nào khớp. Thử từ khác hoặc bỏ lọc.')
      } else {
        expect(shown).toContain('Không có tài liệu khớp bộ lọc')
        expect(shown).toContain('Không có tệp loại này. Bỏ lọc để xem tất cả.')
      }
      const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('.dl-state button'))
      expect(buttons.map(text)).toEqual(['Bỏ bộ lọc'])
      await click(buttons[0])
      await pause()
      expect(box().value).toBe('')
      expect(lastQuery()).toEqual({ workspaceId: 'ws-1', source: 'meeting' })
      expect(rows()).toHaveLength(4)
    })

    it('offers Tải xuống for a document file, not for a page', async () => {
      const page: UniworkOtherItem = {
        ...meetingDoc,
        kind: 'document',
        document: doc({ id: 'o-page', title: 'Ghi chú', kind: 'page', format: undefined }),
        facts: meetingDoc.facts,
      }
      api.uniworkListOtherWorkspaces!.mockResolvedValue(pageOf([meetingDoc, page]))
      const bridge = fakeZipBridge()
      Object.assign(api, { zipDownload: bridge })
      await mount('other-workspaces')
      expect(await menuOf('o-page')).not.toContain('Tải xuống')
      await click(document.body)
      expect(await menuOf('o-meet')).toContain('Tải xuống')
      await click(
        Array.from(document.querySelectorAll('.uw-row-menu-list [role="menuitem"]')).find(
          (item) => text(item) === 'Tải xuống',
        ),
      )
      expect(bridge.files.map((file) => [file.workspaceId, file.documentId])).toEqual([
        ['ws-2', 'o-meet'],
      ])
      resetZipDownloadStore()
    })

    it('Bỏ bộ lọc here leaves the type chosen in Gần đây', async () => {
      api.uniworkListOtherWorkspaces!.mockImplementation(async (query: { types?: string[] }) =>
        pageOf(query.types ? [] : FOUR),
      )
      await mount()
      const nav = (id: string) => sidebarSlot.querySelector(`[data-nav="${id}"]`)
      const pdf = () => host.querySelector('.dh-chip[data-type="pdf"]')
      await click(nav('recent'))
      await click(pdf())
      await click(nav('workspace'))
      await click(strip()!.querySelector('.dh-continue-all'))
      await click(pdf())
      await click(host.querySelector('.dl-state button'))
      expect(pdf()!.getAttribute('aria-pressed')).toBe('false')
      api.uniworkListDocuments!.mockClear()
      await click(nav('recent'))
      expect(pdf()!.getAttribute('aria-pressed')).toBe('true')
      expect(api.uniworkListDocuments!.mock.calls.at(-1)![0]).toEqual(
        expect.objectContaining({ types: ['pdf'] }),
      )
    })

    it('a filtered page with no row and more to come keeps the message and Load more', async () => {
      api.uniworkListOtherWorkspaces!.mockImplementation(async (query: { types?: string[] }) =>
        query.types ? pageOf([], { nextCursor: 'c-2' }) : pageOf(FOUR),
      )
      await mount('other-workspaces')
      await click(host.querySelector('.dh-chip[data-type="pdf"]'))
      expect(text(host.querySelector('.dl-state'))).toContain('Không có tài liệu khớp bộ lọc')
      expect(Array.from(host.querySelectorAll('.dl-state button'), text)).toEqual(['Bỏ bộ lọc'])
      expect(text(host.querySelector('.dh-load-more-row button'))).toBeTruthy()
    })

    it('a row menu offers no second Tải xuống while a download runs', async () => {
      const bridge = fakeZipBridge()
      bridge.nextFile = new Promise(() => {})
      Object.assign(api, { zipDownload: bridge })
      await mount('other-workspaces')
      const entry = () =>
        Array.from(
          document.querySelectorAll<HTMLButtonElement>('.uw-row-menu-list [role="menuitem"]'),
        ).find((item) => text(item) === 'Tải xuống')!
      try {
        await menuOf('o-meet')
        expect(entry().getAttribute('aria-disabled')).toBeNull()
        await click(entry())
        await menuOf('o-share')
        expect(entry().getAttribute('aria-disabled')).toBe('true')
        await click(entry())
        expect(bridge.files).toHaveLength(1)
        // it did nothing: the menu stays
        expect(entry()).toBeTruthy()
      } finally {
        resetZipDownloadStore()
      }
    })

    it('saves a file with can_save into the workspace on screen, then reads again', async () => {
      await mount('other-workspaces')
      const reads = api.uniworkListOtherWorkspaces!.mock.calls.length
      await menuOf('chat:att-1')
      await click(document.querySelector('[data-folder-action="save"]'))
      // the web's words for the root in this dialog
      const picker = document.querySelector('.uwf-picker')!.textContent
      expect(picker).toContain('Thư mục gốc của workspace')
      expect(picker).not.toContain('Tài liệu (gốc)')
      await click(document.querySelector('.uwf-picker-confirm'))
      expect(api.uniworkSaveSource!.mock.calls).toEqual([
        [
          {
            workspaceId: 'ws-1',
            sourceId: 'chat:att-1',
            folderId: null,
            idempotencyKey: expect.any(String),
            accountId: 'acc_1',
            organizationId: 'org_a',
          },
        ],
      ])
      expect(host.textContent).toContain('Đã lưu bản sao vào Tài liệu.')
      expect(api.uniworkListOtherWorkspaces!.mock.calls.length).toBeGreaterThan(reads)
    })

    it('offers Save on a grid card by the same rule', async () => {
      await mount('other-workspaces')
      await click(host.querySelector('.dh-layout-btn[data-layout="grid"]'))
      const card = async (id: string) => {
        await click(host.querySelector(`.dh-grid-card[data-source-id="${id}"] .uw-row-menu-btn`))
        return Array.from(
          document.querySelectorAll('.uw-row-menu-list [role="menuitem"]'),
          (item) => item.textContent?.trim(),
        )
      }
      expect(await card('chat:att-1')).toContain('Lưu vào thư mục')
      await click(document.body)
      expect(await card('task:att-2')).not.toContain('Lưu vào thư mục')
    })

    describe('the Save to folder picker', () => {
      const folder = (id: string, title: string) => ({
        id,
        parentId: null,
        title,
        position: 0,
        children: [],
      })
      const TWO = [folder('f-a', 'Hợp đồng'), folder('f-b', 'Biểu mẫu')]
      const picker = () => document.querySelector<HTMLElement>('.uwf-picker')
      const confirm = () => document.querySelector<HTMLButtonElement>('.uwf-picker-confirm')!
      const cancel = () =>
        document.querySelector<HTMLButtonElement>('.uwf-picker .modal-buttons .btn-secondary')!
      const row = (key: string) =>
        document.querySelector<HTMLElement>(`.uwf-picker [role="treeitem"][data-key="${key}"]`)
      const save = () => api.uniworkSaveSource!
      const openPicker = async () => {
        await menuOf('chat:att-1')
        await click(document.querySelector('[data-folder-action="save"]'))
      }
      /** a save the test answers when it likes */
      const held = () => {
        let answer!: (value: unknown) => void
        save().mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
        return async (value: unknown) => {
          await act(async () => answer(value))
          await flush()
        }
      }
      beforeEach(() => {
        api.uniworkFolderTree!.mockImplementation(async () => ok(TWO))
      })

      it('says what it is choosing to a screen reader', async () => {
        await mount('other-workspaces')
        await openPicker()
        expect(picker()!.querySelector('[role="tree"]')!.getAttribute('aria-label')).toBe(
          'Chọn thư mục',
        )
      })

      it('takes nothing once the chosen folder left the tree, until one is chosen again', async () => {
        const told: ((ev: { workspaceId: string }) => void)[] = []
        api.onUniworkTreeChanged!.mockImplementation(
          (cb: (ev: { workspaceId: string }) => void) => {
            told.push(cb)
            return () => {}
          },
        )
        await mount('other-workspaces')
        await openPicker()
        await click(row('f-a'))
        api.uniworkFolderTree!.mockImplementation(async () => ok([TWO[1]]))
        await act(async () => told.forEach((cb) => cb({ workspaceId: 'ws-1' })))
        await flush()
        expect(row('f-a')).toBeNull()
        expect(picker()!.textContent).toContain('Thư mục này không còn ở đây.')
        expect(confirm().getAttribute('aria-disabled')).toBe('true')
        await click(confirm())
        expect(save()).not.toHaveBeenCalled()
        // the root counts as a choice too
        await click(row(''))
        expect(confirm().getAttribute('aria-disabled')).toBeNull()
        await click(confirm())
        expect(save().mock.calls[0]![0]).toEqual(expect.objectContaining({ folderId: null }))
      })

      it('sends who the picker was opened by, never who is there at the press', async () => {
        await mount('other-workspaces')
        await openPicker()
        onScreen('acc_2', 'org_b')
        await click(confirm())
        expect(save().mock.calls[0]![0]).toEqual(
          expect.objectContaining({ accountId: 'acc_1', organizationId: 'org_a' }),
        )
      })

      it('takes the organization once it is known, when the picker opened before it', async () => {
        onScreen('acc_1', '')
        await mount('other-workspaces')
        await openPicker()
        onScreen('acc_1', 'org_a')
        onScreen('acc_1', 'org_b')
        await click(confirm())
        expect(save().mock.calls[0]![0]).toEqual(
          expect.objectContaining({ accountId: 'acc_1', organizationId: 'org_a' }),
        )
      })

      it('stays without a choice when the folder comes back, until one is chosen', async () => {
        const told: ((ev: { workspaceId: string }) => void)[] = []
        api.onUniworkTreeChanged!.mockImplementation(
          (cb: (ev: { workspaceId: string }) => void) => {
            told.push(cb)
            return () => {}
          },
        )
        const treeBecomes = async (folders: typeof TWO) => {
          api.uniworkFolderTree!.mockImplementation(async () => ok(folders))
          await act(async () => told.forEach((cb) => cb({ workspaceId: 'ws-1' })))
          await flush()
        }
        await mount('other-workspaces')
        await openPicker()
        await click(row('f-a'))
        await treeBecomes([TWO[1]!])
        await click(confirm())
        await treeBecomes(TWO)
        expect(row('f-a')!.getAttribute('aria-selected')).toBe('false')
        expect(confirm().getAttribute('aria-disabled')).toBe('true')
        await click(confirm())
        expect(save()).not.toHaveBeenCalled()
        await click(row('f-a'))
        await click(confirm())
        expect(save().mock.calls.map((call) => call[0].folderId)).toEqual(['f-a'])
      })

      it('keeps one key per file and folder until the copy is made', async () => {
        // the answer is lost each time, so the dialog stays
        save().mockImplementation(async () => ({ ok: false, error: 'network' }))
        await mount('other-workspaces')
        await openPicker()
        for (const id of ['f-a', 'f-b', 'f-a']) {
          await click(row(id))
          await click(confirm())
        }
        const [a, b, again] = save().mock.calls.map((call) => call[0].idempotencyKey)
        expect(b).not.toBe(a)
        expect(again).toBe(a)
      })

      it('stays while it saves, shows a refusal in place and takes another folder', async () => {
        await mount('other-workspaces')
        const answer = held()
        await openPicker()
        await click(row('f-a'))
        await click(confirm())
        expect(confirm().getAttribute('aria-busy')).toBe('true')
        expect(confirm().getAttribute('aria-disabled')).toBe('true')
        expect(cancel().getAttribute('aria-disabled')).toBe('true')
        // nothing closes it or sends again while the answer is on its way
        await click(confirm())
        await click(cancel())
        await click(document.querySelector('.uw-act-overlay'))
        await act(async () => {
          picker()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        })
        expect(picker()).not.toBeNull()
        expect(save()).toHaveBeenCalledTimes(1)
        await answer({ ok: false, error: 'permission_revoked' })
        expect(picker()!.querySelector('[role="alert"]')!.textContent).toBe(
          'Bạn không có quyền thực hiện thao tác này.',
        )
        expect(confirm().getAttribute('aria-busy')).toBeNull()
        expect(row('f-a')!.getAttribute('aria-selected')).toBe('true')
        await click(row('f-b'))
        await click(confirm())
        expect(save().mock.calls.map((call) => call[0].folderId)).toEqual(['f-a', 'f-b'])
        expect(picker()).toBeNull()
        expect(host.textContent).toContain('Đã lưu bản sao vào Tài liệu.')
      })

      it.each([
        [{ ok: false, error: 'document_shelved' }, 'Thư mục đã được lưu trữ, chỉ đọc.'],
        [{ ok: false, error: 'document_too_deep', max: 7 }, 'Cây tài liệu tối đa 7 cấp.'],
      ])('words the refusal %j', async (refusal, words) => {
        save().mockImplementation(async () => refusal)
        await mount('other-workspaces')
        await openPicker()
        await click(confirm())
        expect(picker()!.querySelector('[role="alert"]')!.textContent).toBe(words)
      })

      it('closes when the account or organization changes, and says nothing of a late answer', async () => {
        await mount('other-workspaces', { ownerEpoch: 0 })
        await openPicker()
        await mount('other-workspaces', { ownerEpoch: 1 })
        expect(picker()).toBeNull()
        expect(save()).not.toHaveBeenCalled()
        const answer = held()
        await openPicker()
        await click(confirm())
        await mount('other-workspaces', { ownerEpoch: 2 })
        expect(picker()).toBeNull()
        await answer(ok({ id: 'd-new' }))
        expect(host.textContent).not.toContain('Đã lưu bản sao')
      })
    })

    it('says nothing came yet, and for one source says that', async () => {
      api.uniworkListOtherWorkspaces!.mockResolvedValue(pageOf([]))
      await mount('other-workspaces')
      expect(text(host.querySelector('.dh-empty-state .dh-empty'))).toBe(
        'Chưa có gì từ workspace khác',
      )
      await click(host.querySelectorAll('[data-other-source] button')[1])
      expect(text(host.querySelector('.dh-empty-state .dh-empty'))).toBe('Chưa có gì từ nguồn này')
    })

    it('a grid card says where it came from and when', async () => {
      await mount('other-workspaces')
      await click(host.querySelector('.dh-layout-btn[data-layout="grid"]'))
      const card = host.querySelector('.dh-grid-card[data-doc-id="o-meet"]')!
      expect(text(card.querySelector('.dh-continue-when'))).toBe('Giao ban tuần· Hôm qua')
      expect(Array.from(host.querySelectorAll('.dh-grid-name'), text)).toEqual([
        'bang-cong.xlsx',
        'Biên bản.docx',
        'Quy chế.docx',
        'phieu-nhap.pdf',
      ])
    })
  })
})
