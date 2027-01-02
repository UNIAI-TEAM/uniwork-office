// @vitest-environment jsdom
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { useAppMindHost } from '../../../packages/ui/src/mind-document/app-host'
import { keepWords, wordsOf } from '../../../packages/ui/src/mind-document/carried-words'
import { MindHeader } from '../../../packages/ui/src/mind-document/MindHeader'
import type { MindSession } from '../../../packages/ui/src/mind-document/use-mind-session'
import type { MindDocumentHost } from '../../../packages/ui/src/mind-document/types'

/** UNI-3062: a local file's panel names the workspace Mind reads in, and follows a change of it. */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  delete (window as unknown as Record<string, unknown>).uniworkMindDoc
  document.body.innerHTML = ''
})

const mount = (element: ReturnType<typeof h>): HTMLElement => {
  const box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
  act(() => root!.render(element))
  return box
}

describe("a local file's panel", () => {
  it('names the workspace under the file, and a document names none', () => {
    const session = (workspace?: string): MindSession =>
      ({
        lang: 'vi',
        phase: 'ready',
        title: '',
        host: { workspace } as MindDocumentHost,
      }) as MindSession
    const box = mount(h(MindHeader, { session: session('Nhóm'), documentName: 'a.docx' }))
    expect([...box.querySelectorAll('.mind-doc-file')].map((p) => p.textContent)).toEqual([
      'a.docx',
      'Đọc trong Nhóm',
    ])
    act(() => root!.render(h(MindHeader, { session: session(), documentName: 'a.docx' })))
    expect(box.querySelectorAll('.mind-doc-file')).toHaveLength(1)
  })

  it('is made anew when the editor comes back and another workspace is chosen', async () => {
    let chosen = 'w1'
    ;(window as unknown as Record<string, unknown>).uniworkMindDoc = {
      attach: async () => ({
        ok: true,
        grant: chosen,
        account: 'dep:a',
        workspace: { id: chosen, name: chosen },
      }),
      document: async () => chosen,
      request: async () => ({ ok: true, status: 200, body: '{"messages":[]}' }),
      stream: () => () => {},
    }
    const hosts: Array<MindDocumentHost | null | undefined> = []
    function Panel(): null {
      hosts.push(useAppMindHost('/a.docx'))
      return null
    }
    mount(h(Panel))
    const first = hosts.at(-1)!
    await act(() => first.open())
    const focus = (): Promise<void> =>
      act(async () => {
        window.dispatchEvent(new Event('focus'))
        await new Promise((r) => setTimeout(r, 0))
      })
    await focus()
    expect(hosts.at(-1)).toBe(first)
    chosen = 'w2'
    await focus()
    expect(hosts.at(-1)).not.toBe(first)
  })

  it('stays through a save and a rename; another document has another, with the typed words', async () => {
    let shown = 'one'
    ;(window as unknown as Record<string, unknown>).uniworkMindDoc = {
      attach: async () => ({ ok: true, grant: shown, account: 'dep:a' }),
      document: async () => shown,
      request: async () => ({ ok: true, status: 200, body: '{"messages":[]}' }),
      stream: () => () => {},
    }
    const hosts: Array<MindDocumentHost | null | undefined> = []
    function Panel({ path }: { path: string | null | undefined }): null {
      hosts.push(useAppMindHost(path))
      return null
    }
    mount(h(Panel, { path: null }))
    const first = hosts.at(-1)!
    await act(() => first.open())
    const show = (path: string | undefined): Promise<void> =>
      act(async () => {
        root!.render(h(Panel, { path }))
        await new Promise((r) => setTimeout(r, 0))
      })
    await show('/a.docx')
    await show('/b.docx')
    expect(hosts.at(-1)).toBe(first)

    keepWords(first, 'chưa gửi')
    shown = 'two'
    await show('/c.docx')
    expect(hosts.at(-1)).not.toBe(first)
    expect(wordsOf(hosts.at(-1))).toBe('chưa gửi')

    // typed over in the second panel, then a moment with no document: the later words, not the first
    keepWords(hosts.at(-1)!, 'gõ lại')
    await show(undefined)
    await show('/d.docx')
    expect(wordsOf(hosts.at(-1))).toBe('gõ lại')
  })
})
