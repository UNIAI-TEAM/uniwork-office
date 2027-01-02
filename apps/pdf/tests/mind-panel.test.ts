// @vitest-environment jsdom
// UNI-3062: the PDF dock as the document's Mind. The real tools write through the App's history;
// the line under the answer names the undo key instead of a button, and a panel that goes while a
// card waits leaves no run open behind it.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ack } from '../../../packages/ui/src/ai-uniwork-composer/ack-store'

import { answer, clientTools, fakeHost, msg } from '../../../packages/ui/tests/mind-document-kit'
import { aiUniworkText } from '../../../packages/ui/src/strings-ai-uniwork'
import { mindText } from '../../../packages/ui/src/strings-mind-document'
import { EditHistory } from '../src/renderer/ai/edit-history'
import { PdfMindPanel } from '../src/renderer/ai/PdfMindPanel'
import { resolveTextEdit } from '../src/renderer/text-edit-preview'
import type { LocalTextEdit } from '../src/renderer/text-edit-preview'
import type { PdfAppDeps } from '../src/renderer/ai/tools'
import { LocaleProvider } from '../src/renderer/i18n/locale'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const lang = 'vi'

let root: Root | null
let el: HTMLDivElement
const mindRun = vi.fn()

beforeAll(() => {
  Element.prototype.scrollTo ??= () => {}
})
beforeEach(() => {
  vi.useFakeTimers()
  // the person is signed in and has confirmed the Mind notice
  ;(window as unknown as { uniworkCloudStatus: unknown }).uniworkCloudStatus = {
    get: async () => ({ signedIn: true, accountId: 'a', orgId: 'o', orgName: 'O' }),
  }
  ack({ account: 'a', org: 'o' })
  ;(window as unknown as { pdfApi: unknown }).pdfApi = {
    getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
    gskStatus: async () => ({ loggedIn: false }),
    setAiPanelPrefs: () => {},
    onLanguageChanged: () => () => {},
    mindRun,
  }
  el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
})
afterEach(() => {
  act(() => root?.unmount())
  el.remove()
  mindRun.mockClear()
  vi.useRealTimers()
})

const settle = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50)
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50)
  })
}

const button = (name: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) ?? null

interface Doc {
  pages: number
  images: string[]
}

/** the App: pages and pictures added, and the history they are taken back through */
function app(extra: Record<string, unknown>) {
  let doc: Doc = { pages: 2, images: [] }
  const history = new EditHistory<Doc>({
    same: (a, b) => a.pages === b.pages && a.images === b.images,
  })
  const snapshot = (): Doc => ({ ...doc })
  const edit = (next: Partial<Doc>): boolean => {
    if (!history.mayEdit()) return false
    history.push(snapshot())
    doc = { ...doc, ...next }
    return true
  }
  const api = history.scopeApi({
    runHistory: {
      get activeRunId() {
        return history.activeRunId
      },
      begin: (id: string) => history.beginRun(id, snapshot()),
      end: (id: string, mutated: boolean) => history.endRun(id, mutated, snapshot()),
    },
    runUndoState: (id: string) => history.runState(id),
    undoSteps: () => history.undoStack,
    historyReloads: () => 0,
    doc: () => null,
    fileName: () => 'Bao cao.pdf',
    pageCount: () => doc.pages,
    currentPage: () => 1,
    pageOrder: () => [0, 1],
    isDeleted: () => false,
    readOnly: () => false,
    selection: () => null,
    outline: () => null,
    metadata: () => ({}),
    pendingSummary: () => '',
    annotationSummary: () => '',
    extractPages: async () => ({ ok: true as const, savedPath: '/docs/Bao cao-p1.pdf' }),
    setPageSize: async () => {
      // the App saves, rewrites the file and reads it again
      history.clear()
      return { ok: true as const, pageCount: doc.pages }
    },
    insertBlankPage: () =>
      edit({ pages: doc.pages + 1 })
        ? { ok: true as const, pageIndex: doc.pages - 1 }
        : { ok: false as const, error: 'paused' },
    insertImage: (_page: number, png: string) => void edit({ images: [...doc.images, png] }),
    ...extra,
  }) as unknown as PdfAppDeps
  return {
    api,
    history,
    pages: () => doc.pages,
    images: () => doc.images,
    undoKey() {
      const restore = history.undo(snapshot())
      if (restore) doc = restore
    },
  }
}

type Call = { id: string; name: string; input: Record<string, unknown> }

/** the dock over a server whose first turn asks for `calls` */
async function mount(calls: Call[] = [], readOnly = false, extra: Record<string, unknown> = {}) {
  const a = app(extra)
  // a turn with no tool is answered at once
  const first = calls.length ? { frames: [clientTools(1, 1, calls)] } : answer('Xong.')
  // "auto": an edit runs without a card; the card of "ask" has tests of its own
  const { host, view } = fakeHost({ mode: { mode: 'auto', ceiling: 'auto' } }, [first])
  host.routes.segments[1] = [answer('Xong.')]
  await act(async () =>
    root!.render(
      createElement(
        LocaleProvider,
        { initial: lang },
        createElement(PdfMindPanel, {
          host,
          api: a.api,
          filePath: '/docs/a.pdf',
          readOnly,
          onCollapse: () => {},
        }),
      ),
    ),
  )
  await settle()
  return { ...a, server: host.routes, view }
}

async function send(question: string) {
  const box = el.querySelector('textarea')!
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    set.call(box, question)
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await settle()
}

async function ask(calls: Call[], extra: Record<string, unknown> = {}) {
  const w = await mount(calls, false, extra)
  await send('Thêm một trang trống')
  return w
}

const directEdit = mindText(lang, 'directEdit', { keys: 'Ctrl+Z' })
const byKey = mindText(lang, 'undoKeysDocument', { keys: 'Ctrl+Z' })
const ADD_A_PAGE = { id: 'a', name: 'insert_blank_page', input: { after_page: 2 } }
const QUESTION = {
  id: 'q',
  name: 'ask_clarification',
  input: { questions: [{ id: 'q1', label: 'Trang nào?', options: ['Một', 'Hai'] }] },
}

describe('the PDF’s Mind dock', () => {
  it('says how the turn is taken back, and offers no button for it', async () => {
    const w = await mount([ADD_A_PAGE])
    expect(el.textContent).toContain(directEdit)
    await send('Thêm một trang trống')

    expect(w.pages()).toBe(3)
    expect(w.history.runOpen).toBe(false)
    expect(el.textContent).toContain(byKey)
    expect(button(mindText(lang, 'undo'))).toBeNull()
    expect(mindRun.mock.calls.map((c) => c[0])).toEqual([true, false])
  })

  it('says a view-only document cannot be changed, and no key to take a change back', async () => {
    await mount([], true)

    expect(el.textContent).not.toContain(directEdit)
    expect(el.textContent).toContain(aiUniworkText(lang, 'aiUniworkViewOnly'))
  })

  it('closes the run when another document takes its place while a card waits', async () => {
    const w = await ask([ADD_A_PAGE, QUESTION])
    expect(el.textContent).toContain('Trang nào?')
    expect(w.history.runOpen).toBe(true)
    expect(w.history.mayEdit()).toBe(false)

    await act(async () => root!.unmount())
    root = null
    await settle()

    expect(w.history.runOpen).toBe(false)
    expect(w.server.stops).toEqual(['T1'])
    expect(mindRun.mock.calls.at(-1)![0]).toBe(false)
  })

  it('reads and searches the text as the unsaved edits leave it', async () => {
    const index = [
      {
        text: 'foo bar',
        lower: 'foo bar',
        items: [{ start: 0, end: 7, x: 10, y: 700, w: 70, h: 10 }],
      },
    ]
    const pending: LocalTextEdit[] = []
    const w = await ask(
      [
        { id: 'e', name: 'edit_text', input: { page: 1, old_text: 'bar', new_text: 'baz' } },
        { id: 's', name: 'search_text', input: { query: 'baz' } },
        { id: 'r', name: 'read_pages', input: { start: 1 } },
      ],
      {
        doc: () => ({ numPages: 2 }),
        pageGeom: () => ({ pw: 600, ph: 800, rot: 0 }),
        searchIndex: () => Promise.resolve(index),
        pageEntry: (i: number) => Promise.resolve(index[i]),
        textInserts: () => [],
        textEdits: () => pending,
        ocrText: () => null,
        editText: async (raw: Parameters<typeof resolveTextEdit>[1]) => {
          const resolved = resolveTextEdit(pending, raw)
          if ('reason' in resolved) return resolved.reason
          pending.push({ id: 'e1', input: resolved.input })
          return null
        },
      },
    )

    const results = w.server.sent[0]!.results.map((result) => result.content)
    expect(results[1]).toContain('baz')
    expect(results[1]).not.toMatch(/no matches/i)
    expect(results[2]).toContain('foo baz')
  })

  it('points Mind at UniWork’s read of a page that has no text here', async () => {
    const index = [{ text: '', lower: '', items: [] }]
    const w = await ask([{ id: 'r', name: 'read_pages', input: { start: 1 } }], {
      doc: () => ({ numPages: 2 }),
      searchIndex: () => Promise.resolve(index),
      pageEntry: () => Promise.resolve(index[0]),
      textInserts: () => [],
      textEdits: () => [],
      ocrText: () => null,
      serverPageRef: () => 'document:d1',
    })

    expect(w.server.sent[0]!.results[0]!.content).toContain('ref "document:d1" with range "1"')
  })

  it('tells the person nothing of a scanned region that Mind can read from UniWork', async () => {
    const region = { x: 0, y: 0, width: 10, height: 10, picture: true }
    const selection = () => ({ page: 2, lastPage: 2, text: '', region })
    const w = await mount([], false, { selection, serverPageRef: () => 'document:d1' })
    expect(el.querySelector('.mind-doc-note[role="status"]')).toBeNull()
    await send('Đoạn này viết gì?')

    expect(w.server.starts[0]!.context).toContain('ref "document:d1" with range "2"')
  })

  it('offers no whole-page read under "Selection only", and says so to the person', async () => {
    const region = { x: 0, y: 0, width: 10, height: 10, picture: true }
    const selection = () => ({ page: 2, lastPage: 2, text: '', region })
    const w = await mount([], false, { selection, serverPageRef: () => 'document:d1' })
    await act(async () => button('Chỉ vùng chọn')!.click())
    expect(el.querySelector('.mind-doc-note[role="status"]')).not.toBeNull()
    await send('Đoạn này viết gì?')

    expect(w.server.starts[0]!.context).not.toContain('document:d1')
  })

  it('names no page number for a region marked before the file was read again', async () => {
    const region = { x: 0, y: 0, width: 10, height: 10, picture: true, load: 1 }
    const selection = () => ({ page: 2, lastPage: 2, text: '', region })
    const serverPageRef = (load?: number) => (load === 2 ? 'document:d1' : null)
    const w = await mount([], false, { selection, serverPageRef })
    await send('Đoạn này viết gì?')

    expect(w.server.starts[0]!.context).not.toContain('document:d1')
  })

  it('answers the waiting card, and the turn goes on', async () => {
    const w = await ask([ADD_A_PAGE, QUESTION])
    const skip = [...el.querySelectorAll('button')].find((b) =>
      /bỏ qua/i.test(b.textContent ?? ''),
    )!
    await act(async () => skip.click())
    await settle()

    expect(el.textContent).toContain('Xong.')
    expect(w.history.runOpen).toBe(false)
  })

  it('asks before a change of the open file, and says no more of the undo key than holds', async () => {
    const w = await ask([ADD_A_PAGE, { id: 's', name: 'set_page_size', input: { preset: 'A4' } }])
    const card = el.querySelector('.ai-confirm-card')!
    expect(card.textContent).toContain('Chỉnh sửa chưa lưu sẽ được lưu vào Bao cao.pdf trước.')
    expect(card.textContent).toContain('Ctrl+Z lấy lại được thay đổi trang')
    await act(async () => button('Xác nhận')!.click())
    await settle()

    // the line claims nothing either way
    expect(el.textContent).not.toContain(mindText(lang, 'noUndo'))
    expect(el.textContent).not.toContain(byKey)
    expect(w.history.runOpen).toBe(false)
  })

  it('names the new file a page operation writes, which no key takes back', async () => {
    await ask([ADD_A_PAGE, { id: 'x', name: 'extract_pages', input: { pages: '1' } }])
    const card = el.querySelector('.ai-confirm-card')!
    expect(card.textContent).toContain('Tệp được ghi: Bao cao-p1.pdf.')
    expect(card.textContent).toContain('Ctrl+Z không lấy lại được bước này.')
    await act(async () => button('Xác nhận')!.click())
    await settle()

    expect(el.textContent).toContain(mindText(lang, 'noUndo'))
    expect(el.textContent).not.toContain(byKey)
  })

  it('asks a question again about no more than it was first about', async () => {
    let selection: object | null = { page: 1, lastPage: 1, text: 'Doanh thu' }
    const w = await mount([], false, { selection: () => selection })
    await act(async () => button('Chỉ vùng chọn')!.click())
    // what the server stores of the turn, which the thread reads once it is over
    Object.assign(w.view, {
      conversation: { id: 'C1', title: 't' },
      messages: [msg('m1', 'user', 'Tóm tắt'), msg('M1', 'assistant', 'Xong.')],
    })
    await send('Tóm tắt')
    selection = null
    await act(async () => {
      el.querySelector<HTMLButtonElement>(`[aria-label="Trả lời lại"]`)!.click()
    })
    await settle()

    expect(w.server.starts).toHaveLength(2)
    const [first, again] = w.server.starts
    expect(again!.context).toContain('Selection-only request')
    expect(again!.tools).toEqual(first!.tools)
  })

  it('sends a starter on one press', async () => {
    const w = await mount()
    await act(async () => button('Tóm tắt')!.click())
    await settle()

    expect(w.server.starts).toHaveLength(1)
  })

  it('tells before sending that a marked place holds no text Mind can read', async () => {
    const region = { x: 0, y: 0, width: 10, height: 10, picture: true }
    await mount([], false, { selection: () => ({ page: 1, lastPage: 1, text: '', region }) })

    expect(el.textContent).toContain('Chỗ đã đánh dấu không có chữ nào Mind đọc được')
  })

  it('puts a picture Mind made into the document, and one press takes it out', async () => {
    const fetched: string[] = []
    const w = await ask(
      [
        {
          id: 'i',
          name: 'insert_image',
          input: { page: 1, url: 'mind-image:01ARZ3NDEKTSV4RRFFQ69G5FAV', x: 10, y: 10 },
        },
      ],
      {
        pageGeom: () => ({ width: 595, height: 842, rotation: 0, box: [0, 0, 595, 842] }),
        fetchImage: async (url: string) => {
          fetched.push(url)
          return { png: 'AAAA', width: 10, height: 10 }
        },
      },
    )

    expect(fetched).toEqual([expect.stringMatching(/^data:image\/png;base64,/)])
    expect(w.images()).toEqual(['AAAA'])
    w.undoKey()
    expect(w.images()).toEqual([])
    expect(w.history.canUndo).toBe(false)
  })
})
