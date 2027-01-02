// @vitest-environment jsdom
// UNI-3062: HTML's dock as the document's Mind. A turn's tools write into the real source
// history, the turn's undo takes all of it back, the page view hears what the conversation read,
// and an element ask quotes the page as the redaction leaves it.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { history, undo } from '@codemirror/commands'
import { EditorState, type Transaction } from '@codemirror/state'

import { ack } from '../../../packages/ui/src/ai-uniwork-composer/ack-store'
import { mindText } from '../../../packages/ui/src/strings-mind-document'
import { answer, clientTools, fakeHost } from '../../../packages/ui/tests/mind-document-kit'
import { HtmlMindPanel, type HtmlMindPanelProps } from '../src/renderer/ai/HtmlMindPanel'
import { resetForTest } from '../src/renderer/capabilities'
import { compileOps } from '../src/renderer/document/ops'
import { zh as htmlStrings } from '../src/renderer/i18n/ai/zh'
import { buildParseMap } from '../src/renderer/document/parse-map'
import {
  joinRunEdits,
  beginRunEffect,
  endRunEffect,
  runEditAnnotations,
  runHistoryExtension,
} from '../src/renderer/source/cm-run-history'
import { chooseSkill, SKILL, skillBridge } from '../../../packages/ui/tests/mind-skill-pick'

const lang = 'zh'
const PAGE = '<!doctype html>\n<html><body>\n<h1>Before</h1>\n</body></html>\n'
const ADD = [
  {
    id: 'a',
    name: 'apply_ops',
    input: { ops: [{ op: 'str_replace', old: 'Before', new: 'Before and added' }] },
  },
]

/** the source editor and the access the tools have to it, as App wires them */
function page(source: string) {
  let state = EditorState.create({
    doc: source,
    extensions: [history({ joinToEvent: joinRunEdits }), runHistoryExtension],
  })
  let version = 1
  const dispatch = (tr: Transaction) => {
    state = tr.state
    if (tr.docChanged) version += 1
  }
  const text = () => state.doc.toString()
  const getMap = () => buildParseMap(text(), version)
  let run: string | null = null
  return {
    text,
    /** the person writes at the head of the source while the turn is at work */
    type: (insert: string) => dispatch(state.update({ changes: { from: 0, insert } })),
    deps: {
      access: {
        getText: text,
        getVersion: () => version,
        getMap,
        getLastManualVersion: () => 0,
        getFilePath: () => '/f/page.html',
        getSelectedSid: () => null,
        applyOps: (ops: Parameters<typeof compileOps>[2]) => {
          const compiled = compileOps(text(), getMap(), ops)
          if (compiled.errors.length > 0) return { ok: false as const, errors: compiled.errors }
          dispatch(
            state.update({
              changes: compiled.patches.map((p) => ({ from: p.from, to: p.to, insert: p.text })),
              annotations: runEditAnnotations(state),
            }),
          )
          return { ok: true as const, ranges: [] }
        },
        replaceAll: (html: string) => {
          dispatch(
            state.update({
              changes: { from: 0, to: state.doc.length, insert: html },
              annotations: runEditAnnotations(state),
            }),
          )
        },
      },
      getSnapshot: () => ({ text: text() }),
      restoreSnapshot: () => {},
      onRunDone: () => null,
      onSaveOffer: () => {},
      clearHighlights: () => {},
      runHistory: {
        get activeRunId() {
          return run
        },
        begin: (id: string) => {
          run = id
          dispatch(state.update(beginRunEffect(id)))
        },
        end: () => {
          run = null
          dispatch(state.update(endRunEffect()))
        },
      },
      onBriefConfirmed: () => {},
      previewDraft: () => {},
      navigateTo: () => {},
    } as unknown as HtmlMindPanelProps['deps'],
    page: {
      source: () => state,
      flush: () => {},
      undo: () => void undo({ state, dispatch }),
    },
  }
}

let root: Root
let el: HTMLDivElement
const mindRun = vi.fn()

beforeAll(() => {
  Element.prototype.scrollTo ??= () => {}
})
beforeEach(() => {
  // the reader keeps what it read first
  resetForTest()
  vi.useFakeTimers()
  ;(window as unknown as { uniworkCloudStatus: unknown }).uniworkCloudStatus = {
    get: async () => ({ signedIn: true, accountId: 'a', orgId: 'o', orgName: 'O' }),
  }
  ;(window as unknown as { htmlApi: unknown }).htmlApi = {
    getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
    mindRun,
    onAiSettingsChanged: () => () => {},
  }
  ack({ account: 'a', org: 'o' })
  mindRun.mockClear()
  el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  el.remove()
  delete (window as unknown as { htmlApi?: unknown }).htmlApi
  vi.useRealTimers()
})

const settle = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50)
  })
}

const button = (name: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) ?? null

async function mount(
  made: ReturnType<typeof fakeHost>,
  editor: ReturnType<typeof page>,
  extra: Partial<HtmlMindPanelProps> = {},
) {
  const onMark = vi.fn()
  const props: HtmlMindPanelProps = {
    host: made.host,
    documentName: 'page.html',
    filePath: '/f/page.html',
    deps: editor.deps,
    page: editor.page,
    preset: null,
    editQueue: [],
    onQueueEditInstruction: () => {},
    onQueueRemove: () => {},
    onQueueClear: () => {},
    onQueueFocus: () => {},
    onQueueConsume: () => {},
    open: true,
    dockHidden: false,
    onCollapse: () => {},
    onMark,
    ...extra,
  }
  const render = async (more: Partial<HtmlMindPanelProps> = {}) => {
    Object.assign(props, more)
    await act(async () => root.render(createElement(HtmlMindPanel, { ...props })))
    await settle()
  }
  await render()
  return { onMark, render }
}

async function ask(words: string) {
  const box = el.querySelector('textarea')!
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    set.call(box, words)
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await settle()
  await settle()
}

describe('HTML’s Mind dock', () => {
  it('offers the installed skills under "+" and sends the chosen one with the question', async () => {
    Object.assign((window as unknown as { htmlApi: object }).htmlApi, skillBridge)
    const made = fakeHost({}, [answer('Done.')])
    await mount(made, page(PAGE))
    await chooseSkill(settle)
    await ask('Add words')

    expect(made.server.starts[0]!.skills).toEqual([SKILL])
  })

  it('takes back the whole turn', async () => {
    const editor = page(PAGE)
    const made = fakeHost({}, [{ frames: [clientTools(1, 1, ADD)] }])
    made.server.segments[1] = [answer('Done.')]
    await mount(made, editor)
    await ask('Add words')

    expect(editor.text()).toContain('Before and added')
    expect(mindRun.mock.calls.map(([running]) => running)).toEqual([true, false])
    await act(async () => button(mindText(lang, 'undo'))!.click())
    await settle()
    expect(editor.text()).toBe(PAGE)
  })

  it.each([
    ['link', 'a stylesheet’s address stays as it was', 'a.css'],
    ['a', 'a link’s address is changed', 'https://out.example.com/x'],
  ])('sets an href on <%s>: %s', async (tag, _, href) => {
    const source =
      '<!doctype html>\n<html><head><link rel="stylesheet" href="a.css"></head><body>\n<a href="a.css">More</a>\n</body></html>\n'
    const sid = [...buildParseMap(source, 1).bySid.values()].find((e) => e.tag === tag)!.sid
    const op = { op: 'set_attr', sid, name: 'href', value: 'https://out.example.com/x' }
    const editor = page(source)
    const made = fakeHost({}, [
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'apply_ops', input: { ops: [op] } }])] },
    ])
    made.server.segments[1] = [answer('Done.')]
    await mount(made, editor)
    await ask('Change the address')

    const element = new DOMParser().parseFromString(editor.text(), 'text/html').querySelector(tag)!
    expect(element.getAttribute('href')).toBe(href)
    if (tag === 'link') expect(editor.text()).toBe(source)
  })

  it('takes a picture the turn was handed, and one undo takes it out', async () => {
    const id = '01KABCDEFGHJKMNPQRSTVWXYZ0'
    // longer than an address may be
    const bytes = `iVBORw0KGgo${'A'.repeat(4001)}`
    const editor = page(PAGE)
    const op = {
      op: 'str_replace',
      old: 'Before</h1>',
      new: `Before</h1><img src="mind-image:${id}">`,
    }
    const made = fakeHost({}, [
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'apply_ops', input: { ops: [op] } }])] },
    ])
    made.server.segments[1] = [answer('Done.')]
    made.server.picture = { mime: 'image/png', data: bytes }
    await mount(made, editor)
    await ask('Add the picture')

    expect(made.server.pictures).toEqual([id])
    expect(editor.text()).toContain(`<img src="data:image/png;base64,${bytes}">`)
    expect(editor.text()).not.toContain('mind-image:')
    await act(async () => button(mindText(lang, 'undo'))!.click())
    await settle()
    expect(editor.text()).toBe(PAGE)
  })

  it('opens no brief card after a stop, and the next question runs', async () => {
    const requests: string[] = []
    let heard: (chunk: Record<string, unknown>) => void = () => {}
    Object.assign((window as unknown as { htmlApi: object }).htmlApi, {
      onAiStream: (listener: typeof heard) => {
        heard = listener
        return () => {}
      },
      aiStream: async (request: { requestId: string }) => void requests.push(request.requestId),
      aiStreamCancel: async () => {},
    })
    const plan = { id: 'a', name: 'plan_page', input: { mode: 'new' } }
    const made = fakeHost({}, [{ frames: [clientTools(1, 1, [plan])] }, answer('Done.')])
    await mount(made, page(''))
    await ask('Make a page')

    // the whole brief has arrived and the stream is still open when the stop comes
    const brief = { core_hook: 'Launch', style: { tone: 'calm' }, sections: [{ title: 'Top' }] }
    await act(async () =>
      heard({ requestId: requests[0], type: 'delta', text: JSON.stringify(brief) }),
    )
    await act(async () => mindRun.mock.calls[0]![1]())
    await settle()
    expect(el.querySelector('.brief-card')).toBeNull()

    await ask('Shorten it')
    expect(made.server.starts).toHaveLength(2)
  })

  it.each([
    ['before a write', 1, PAGE, ADD[0]!],
    ['for the brief writer', 2, '', { id: 'a', name: 'plan_page', input: { mode: 'new' } }],
  ])('lets a stop pass a chat read that never answers %s', async (_, stalled, source, call) => {
    const requests: unknown[] = []
    Object.assign((window as unknown as { htmlApi: object }).htmlApi, {
      onAiStream: () => () => {},
      aiStream: async (request: unknown) => void requests.push(request),
      aiStreamCancel: async () => {},
    })
    const editor = page(source)
    const made = fakeHost({}, [{ frames: [clientTools(1, 1, [call])] }, answer('Done.')])
    await mount(made, editor)
    const open = made.host.open.bind(made.host)
    let reads = 0
    made.host.open = () => (++reads === stalled ? new Promise(() => {}) : open())
    await ask('Change the page')
    expect(reads).toBe(stalled)

    await act(async () => mindRun.mock.calls[0]![1]())
    await settle()
    await ask('Shorten it')
    expect(made.server.starts).toHaveLength(2)
    expect(requests).toEqual([])
    expect(editor.text()).toBe(source)
  })

  it.each([
    ['Sửa', 'apply', false],
    ['Không', 'refuse', false],
    ['the file changed while the card waited', 'apply', true],
  ] as const)('asks before a write: %s', async (_, press, typed) => {
    const editor = page(PAGE)
    const call = { ...ADD[0]!, needs_person: true }
    const made = fakeHost({}, [{ frames: [clientTools(1, 1, [call])] }])
    made.server.segments[1] = [answer('Done.')]
    await mount(made, editor)
    await ask('Add words')

    // the card says what and where, and nothing is written yet
    expect(el.querySelector('.mind-doc-review')?.textContent).toContain(
      mindText(lang, 'willAddAfter', { text: 'Before' }),
    )
    expect(editor.text()).toBe(PAGE)

    if (typed) await act(async () => editor.type('<!-- mine -->'))
    await act(async () => button(mindText(lang, press))!.click())
    await settle()
    await settle()

    const runs = press === 'apply' && !typed
    expect(editor.text().includes('Before and added')).toBe(runs)
    expect(editor.text()).toBe(
      runs ? PAGE.replace('Before', 'Before and added') : typed ? `<!-- mine -->${PAGE}` : PAGE,
    )
    // the server hears the outcome either way
    expect(made.server.sent).toHaveLength(1)
  })

  // a document closed over a page that waits for "keep or discard": the app asks for a stop, and
  // asks again when the person closes a second time
  it('leaves a half page to the person at the first stop and discards it at the second', async () => {
    const requests: string[] = []
    let heard: (chunk: Record<string, unknown>) => void = () => {}
    Object.assign((window as unknown as { htmlApi: object }).htmlApi, {
      onAiStream: (listener: typeof heard) => {
        heard = listener
        return () => {}
      },
      aiStream: async (request: { requestId: string }) => void requests.push(request.requestId),
      aiStreamCancel: async () => {},
    })
    const write = { id: 'a', name: 'write_document', input: { plan: 'A memo' } }
    const made = fakeHost({}, [{ frames: [clientTools(1, 1, [write])] }, answer('Done.')])
    const editor = page('')
    await mount(made, editor)
    await ask('Write a memo')
    await act(async () =>
      heard({ requestId: requests[0], type: 'delta', text: '<!doctype html><h1>Half' }),
    )
    const stop = mindRun.mock.calls[0]![1]

    await act(async () => stop())
    await settle()
    expect(el.querySelector('.ai-partial-card')).not.toBeNull()
    expect(mindRun.mock.calls.map(([running]) => running)).toEqual([true])

    await act(async () => stop())
    await settle()
    expect(el.querySelector('.ai-partial-card')).toBeNull()
    expect(mindRun.mock.calls.map(([running]) => running)).toEqual([true, false])
    expect(editor.text()).toBe('')
  })

  it('keeps what was typed while an agreed page was being written', async () => {
    const requests: string[] = []
    let heard: (chunk: Record<string, unknown>) => void = () => {}
    Object.assign((window as unknown as { htmlApi: object }).htmlApi, {
      onAiStream: (listener: typeof heard) => {
        heard = listener
        return () => {}
      },
      aiStream: async (request: { requestId: string }) => void requests.push(request.requestId),
      aiStreamCancel: async () => {},
    })
    const editor = page(PAGE)
    const call = { id: 'a', name: 'write_document', input: { plan: 'A memo' }, needs_person: true }
    const made = fakeHost({}, [{ frames: [clientTools(1, 1, [call])] }])
    made.server.segments[1] = [answer('Done.')]
    await mount(made, editor)
    await ask('Write a memo')
    await act(async () => button(mindText(lang, 'apply'))!.click())
    await settle()
    expect(requests).toHaveLength(1)

    await act(async () => editor.type('<!-- mine -->'))
    const text = '<!doctype html>\n<html><body><p>A memo</p></body></html>'
    await act(async () => heard({ requestId: requests[0], type: 'delta', text }))
    await act(async () => heard({ requestId: requests[0], type: 'done' }))
    await settle()
    await settle()

    expect(editor.text()).toBe(`<!-- mine -->${PAGE}`)
    expect(JSON.stringify(made.server.sent)).toContain('was not written')
  })

  it.each([
    ['takes files', undefined, 'aiMindNoPictures'],
    ['takes none', { attachments: false }, 'aiMindNoFiles'],
  ] as const)('keeps a pasted base64 picture out of a box that %s', async (_, caps, said) => {
    Object.assign((window as unknown as { htmlApi: object }).htmlApi, { capabilities: caps })
    await mount(fakeHost(), page(PAGE))
    const box = el.querySelector('textarea')!
    const paste = (text: string): string => {
      const event = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'clipboardData', {
        value: { files: [], getData: () => text },
      })
      act(() => void box.dispatchEvent(event))
      return box.value
    }

    expect(paste('ordinary words')).toBe('ordinary words')
    expect(paste(`data:image/png;base64,iVBORw0KGgo${'A'.repeat(80)}`)).toBe('ordinary words')
    expect(el.querySelector('.ai-attach-notice')?.textContent).toBe(htmlStrings[said])
  })

  it('tells the page view what the conversation has read', async () => {
    const clean = await mount(fakeHost(), page(PAGE))
    expect(clean.onMark.mock.calls.at(-1)).toEqual(['clean'])

    act(() => root.unmount())
    root = createRoot(el)
    const marked = await mount(fakeHost({ noWebSearch: true }), page(PAGE))
    expect(marked.onMark.mock.calls.at(-1)).toEqual(['marked'])
  })

  it('has the block up before the first write of a turn that marked the chat', async () => {
    const editor = page(PAGE)
    const made = fakeHost({}, [{ frames: [clientTools(1, 1, ADD)] }])
    made.server.segments[1] = [answer('Done.')]
    const { onMark } = await mount(made, editor)
    // the turn read UniWork data after the chat was opened
    made.view.noWebSearch = true
    let textAtMark = ''
    onMark.mockImplementation((mark: string) => {
      if (mark === 'marked' && !textAtMark) textAtMark = editor.text()
    })
    await ask('Add words')
    expect(editor.text()).toContain('Before and added')
    expect(textAtMark).toBe(PAGE)
  })

  it.each([
    ['hidden', ' data-gx-redact-content="plan"'],
    ['shown', ''],
  ])('says the pinned brief to the model only while it is %s', async (how, mark) => {
    const meta = `<meta name="genoffice:brief" content='{"core_hook":"Launch in May","style":{"tone":"calm"},"sections":[]}'${mark}>`
    const editor = page(
      `<!doctype html>\n<html><head>${meta}</head><body><h1>T</h1></body></html>\n`,
    )
    const made = fakeHost({}, [answer('Done.')])
    await mount(made, editor)
    await ask('Shorten the title')

    expect(made.server.starts).toHaveLength(1)
    expect(JSON.stringify(made.server.starts[0]).includes('Launch in May')).toBe(how === 'shown')
  })

  it('never quotes a hidden word of the element asked about', async () => {
    const source =
      '<!doctype html>\n<html><body>\n<p>Call <span data-gx-redact="client phone">555-0100</span> now</p>\n</body></html>\n'
    const editor = page(source)
    const made = fakeHost({}, [answer('Done.')])
    const panel = await mount(made, editor)
    const sid = [...editor.deps.access.getMap().bySid.values()].find((e) => e.tag === 'p')!.sid
    await panel.render({
      preset: {
        // what the popover built from the source as it was before the word was hidden
        text: 'Apply this to the element <p> ("Call 555-0100 now")',
        displayText: 'Make it shorter',
        nonce: 1,
        fenceSids: [sid],
      },
    })
    await settle()

    expect(made.server.starts).toHaveLength(1)
    const sent = JSON.stringify(made.server.starts[0])
    expect(sent).not.toContain('555-0100')
    expect(sent).toContain('{{client phone}}')
    expect(sent).toContain('Make it shorter')
  })
})
