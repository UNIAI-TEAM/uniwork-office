// @vitest-environment jsdom
// UNI-3062: the PDF dock as the document's Mind. The real tools write through the App's history;
// the line under the answer names the undo key instead of a button, and a panel that goes while a
// card waits leaves no run open behind it.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ack } from '../../../packages/ui/src/ai-uniwork-composer/ack-store'

import { answer, clientTools, fakeHost } from '../../../packages/ui/tests/mind-document-kit'
import { mindText } from '../../../packages/ui/src/strings-mind-document'
import { EditHistory } from '../src/renderer/ai/edit-history'
import { PdfMindPanel } from '../src/renderer/ai/PdfMindPanel'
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
}

const button = (name: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) ?? null

/** the App: pages added, and the history they are taken back through */
function app() {
  let pages = 2
  const history = new EditHistory<{ pages: number }>({ same: (a, b) => a.pages === b.pages })
  const api = history.scopeApi({
    runHistory: {
      get activeRunId() {
        return history.activeRunId
      },
      begin: (id: string) => history.beginRun(id, { pages }),
      end: (id: string, mutated: boolean) => history.endRun(id, mutated, { pages }),
    },
    runUndoState: (id: string) => history.runState(id),
    undoSteps: () => history.undoStack,
    historyReloads: () => 0,
    doc: () => null,
    fileName: () => 'Bao cao.pdf',
    pageCount: () => pages,
    currentPage: () => 1,
    pageOrder: () => [0, 1],
    isDeleted: () => false,
    readOnly: () => false,
    selection: () => null,
    outline: () => null,
    metadata: () => ({}),
    pendingSummary: () => '',
    annotationSummary: () => '',
    setPageSize: async () => {
      // the App saves, rewrites the file and reads it again
      history.clear()
      return { ok: true as const, pageCount: pages }
    },
    insertBlankPage: () => {
      if (!history.mayEdit()) return { ok: false as const, error: 'paused' }
      history.push({ pages })
      return { ok: true as const, pageIndex: pages++ }
    },
  }) as unknown as PdfAppDeps
  return { api, history, pages: () => pages }
}

async function ask(
  calls: { id: string; name: string; input: Record<string, unknown> }[],
  readOnly = false,
) {
  const a = app()
  const { host } = fakeHost({}, [{ frames: [clientTools(1, 1, calls)] }])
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
  const box = el.querySelector('textarea')!
  const before = el.textContent ?? ''
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    set.call(box, 'Thêm một trang trống')
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await settle()
  await settle()
  return { ...a, before, server: host.routes }
}

const directEdit = mindText(lang, 'directEdit', { keys: 'Ctrl+Z' })
const ADD_A_PAGE = { id: 'a', name: 'insert_blank_page', input: { after_page: 2 } }
const QUESTION = {
  id: 'q',
  name: 'ask_clarification',
  input: { questions: [{ id: 'q1', label: 'Trang nào?', options: ['Một', 'Hai'] }] },
}

describe('the PDF’s Mind dock', () => {
  it('says how the turn is taken back, and offers no button for it', async () => {
    const w = await ask([ADD_A_PAGE])

    expect(w.before).toContain(directEdit)
    expect(w.pages()).toBe(3)
    expect(w.history.runOpen).toBe(false)
    expect(el.textContent).toContain(mindText(lang, 'undoKeysDocument', { keys: 'Ctrl+Z' }))
    expect(button(mindText(lang, 'undo'))).toBeNull()
    expect(mindRun.mock.calls.map((c) => c[0])).toEqual([true, false])
  })

  it('says nothing about editing where the document is view-only', async () => {
    const w = await ask([], true)

    expect(w.before).not.toContain(directEdit)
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

  it('asks before a page operation, naming the file, and claims no undo key for it', async () => {
    const w = await ask([ADD_A_PAGE, { id: 's', name: 'set_page_size', input: { preset: 'A4' } }])
    const card = el.querySelector('.ai-confirm-card')!
    expect(card.textContent).toContain('Tệp được ghi: Bao cao.pdf.')
    expect(card.textContent).toContain('Ctrl+Z không lấy lại được bước này.')
    await act(async () => button('Xác nhận')!.click())
    await settle()
    await settle()

    expect(el.textContent).toContain(mindText(lang, 'noUndo'))
    expect(el.textContent).not.toContain(mindText(lang, 'undoKeysDocument', { keys: 'Ctrl+Z' }))
    expect(w.history.runOpen).toBe(false)
  })

  it('answers the waiting card, and the turn goes on', async () => {
    const w = await ask([ADD_A_PAGE, QUESTION])
    const skip = [...el.querySelectorAll('button')].find((b) =>
      /bỏ qua/i.test(b.textContent ?? ''),
    )!
    await act(async () => skip.click())
    await settle()
    await settle()

    expect(el.textContent).toContain('Xong.')
    expect(w.history.runOpen).toBe(false)
  })
})
