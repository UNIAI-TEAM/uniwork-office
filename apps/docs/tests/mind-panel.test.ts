// @vitest-environment jsdom
// UNI-3062: Word's dock as the document's Mind. A turn's tools write into the real editor, and the
// turn's undo is offered only while the document is exactly as the turn left it.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Editor } from '@tiptap/core'
import { ack } from '../../../packages/ui/src/ai-uniwork-composer/ack-store'

import { answer, clientTools, fakeHost } from '../../../packages/ui/tests/mind-document-kit'
import { mindText } from '../../../packages/ui/src/strings-mind-document'
import { DocsMindPanel, type DocsMindPanelProps } from '../src/renderer/ai/DocsMindPanel'
import { AI_REVISION_AUTHOR } from '../src/renderer/ai/revision-author'
import { createAiSideState } from '../src/renderer/ai/run-snapshot'
import { TRACK_CHANGES_KEY } from '../src/renderer/ai/track-policy'
import { addQueueAnchor } from '../src/renderer/editor/ai-queue-anchors'
import type { AiSettings } from '../src/shared/ipc'
import { createEditor, destroyEditors, store } from './helpers/g6-12-side-fixture'

// the long writer: three blocks arrive, then the text
vi.mock('../src/renderer/ai/doc-draft', () => ({
  streamDocDraft: async (...args: unknown[]) => {
    const panel = args[4] as { onBlocks(blocks: number): void }
    panel.onBlocks(3)
    return { ok: true, html: '<p>Draft</p>' }
  },
}))

// a canvas jsdom does not have
vi.mock('@genoffice/ui', async (original) => ({
  ...(await original<object>()),
  svgToCanvas: async () => ({ toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=' }),
}))

const settings: AiSettings = { provider: 'uniwork', providers: {} }

let root: Root
let el: HTMLDivElement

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
  el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  el.remove()
  destroyEditors()
  vi.useRealTimers()
})

const settle = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50)
  })
}

const button = (name: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) ?? null

/** one turn that inserts a paragraph at the end */
const ADD_A_PARAGRAPH = [
  { id: 'a', name: 'insert_content', input: { html: '<p>Added</p>', afterBlockIndex: 0 } },
]

async function askForAParagraph(
  editor: Editor,
  extra: Partial<DocsMindPanelProps> = {},
  calls: Parameters<typeof clientTools>[2] = ADD_A_PARAGRAPH,
  made = fakeHost({}, [{ frames: [clientTools(1, 1, calls)] }]),
) {
  const { host } = made
  host.routes.segments[1] = [answer('Done.')]
  const side = createAiSideState({ header: store({ header: 'H' }) }, () => 'doc')
  await act(async () =>
    root.render(
      createElement(DocsMindPanel, {
        editor,
        blocks: [],
        settings,
        host,
        documentName: 'Report.docx',
        sideState: side,
        ...extra,
      }),
    ),
  )
  await settle()
  const box = el.querySelector('textarea')!
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    set.call(box, 'Add a paragraph')
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await settle()
  await settle()
  return host.routes
}

// the language a test renders in
const lang = 'zh'
const insertLabel = '插入文档'

describe('Word’s Mind dock', () => {
  const ASKED = ADD_A_PARAGRAPH.map((call) => ({ ...call, needs_person: true }))
  const card = () => el.querySelector('.mind-doc-review')
  const press = async (name: string) => {
    await act(async () => button(name)!.click())
    await settle()
    await settle()
  }

  it('asks with what it is about to do, and writes on the page after the press alone', async () => {
    const editor = createEditor('Before')
    const routes = await askForAParagraph(editor, {}, ASKED)
    await settle()
    expect(editor.state.doc.textContent).toBe('Before')
    expect(card()?.textContent).toContain(mindText(lang, 'willAddAfter', { text: 'Before' }))

    await press(mindText(lang, 'apply'))
    expect(editor.state.doc.textContent).toBe('BeforeAdded')
    expect(routes.sent[0]!.results[0]!.content).not.toMatch(/^Error/)
  })

  it('writes nothing once the document changed while the card waited', async () => {
    const editor = createEditor('Before')
    const routes = await askForAParagraph(editor, {}, ASKED)
    await act(async () => void editor.commands.insertContentAt(1, 'Typed '))
    await press(mindText(lang, 'apply'))

    expect(editor.state.doc.textContent).toBe('Typed Before')
    expect(routes.sent[0]!.results[0]!.content).toMatch(/file changed/)
  })

  it('names a deletion on the card beside the formatting that comes with it', async () => {
    const ops = [{ op: 'setFont' }, { op: 'deleteBlocks' }]
    await askForAParagraph(createEditor('Before'), {}, [
      { id: 'a', name: 'apply_ops', input: { ops }, needs_person: true },
    ])

    expect(card()?.textContent).toContain(mindText(lang, 'willFormat'))
    expect(card()?.textContent).toContain(mindText(lang, 'willDelete'))
  })

  it('asks with what its own model picker has', async () => {
    const desktop = {
      getAiSettings: async () => ({ uniworkModels: ['openai/gpt-y'], uniworkEfforts: ['high'] }),
    }
    Object.assign(window, { desktop })
    const routes = await askForAParagraph(createEditor('Before'))
    delete (window as unknown as { desktop?: unknown }).desktop

    expect(el.querySelector('.ai-model-chip')).not.toBeNull()
    expect(routes.starts[0]).toMatchObject({ model: '', effort: 'high' })
  })

  it('takes back the whole turn, and unlocks the page once it is over', async () => {
    const editor = createEditor('Before')
    await askForAParagraph(editor)

    expect(editor.state.doc.textContent).toBe('BeforeAdded')
    expect(editor.isEditable).toBe(true)
    expect(editor.view.editable).toBe(true)
    await act(async () => button(mindText(lang, 'undo'))!.click())
    await settle()
    expect(editor.state.doc.textContent).toBe('Before')
  })

  it.each(['comments', 'forms'] as const)(
    'has no tracking switch in a document protected for %s: what waits stays waiting',
    async (protection) => {
      localStorage.setItem('ai-docs-track-changes', '1')
      const editor = createEditor('Before')
      const ins = editor.schema.marks.ins!.create({
        author: AI_REVISION_AUTHOR,
        date: '2027-01-02',
      })
      editor.view.dispatch(editor.state.tr.addMark(1, 7, ins))
      const { host } = fakeHost({}, [])
      await act(async () =>
        root.render(
          createElement(DocsMindPanel, {
            editor,
            blocks: [],
            settings,
            host,
            documentName: 'Report.docx',
            protection,
          }),
        ),
      )
      await settle()
      const pill = el.querySelector<HTMLButtonElement>('.ai-track-btn')
      await act(async () => pill?.click())
      expect(editor.state.doc.rangeHasMark(1, 7, editor.schema.marks.ins!)).toBe(true)
      expect(pill).toBeNull()
      localStorage.clear()
    },
  )

  it('counts a turn followed again as an AI run of the frame', async () => {
    const mindRun = vi.fn()
    ;(window as unknown as { desktop: unknown }).desktop = { mindRun }
    let over = (): void => {}
    const held = new Promise<void>((resolve) => (over = resolve))
    const { host } = fakeHost(
      {
        conversation: { id: 'c1', title: 't' },
        messages: [],
        liveTurn: { id: 'T1', segment: 0, state: 'running' },
      },
      [answer('Done.', held)],
    )
    await act(async () =>
      root.render(
        createElement(DocsMindPanel, {
          editor: createEditor('Before'),
          blocks: [],
          settings,
          host,
          documentName: 'Report.docx',
        }),
      ),
    )
    await settle()
    expect(mindRun.mock.calls.map(([running]) => running)).toEqual([true])

    over()
    await settle()
    await settle()
    delete (window as unknown as { desktop?: unknown }).desktop
    expect(mindRun.mock.calls.map(([running]) => running)).toEqual([true, false])
  })

  it('keeps a file of an accepted question readable in the next one', async () => {
    ;(window as unknown as { desktop: unknown }).desktop = {
      pickAttachments: async () => ({
        accepted: [{ path: '/f/notes.txt', name: 'notes.txt', ext: 'txt', sizeBytes: 12 }],
        rejected: [],
      }),
      readAttachment: async () => ({ ok: true, text: 'FILE TEXT', totalChars: 9, offset: 0 }),
    }
    const read = () => ({
      frames: [clientTools(1, 1, [{ id: 'r', name: 'read_attachment', input: { index: 0 } }])],
    })
    const { host, server } = fakeHost({}, [read()])
    server.segments[1] = [answer('Read.')]
    const editor = createEditor('Before')
    await act(async () =>
      root.render(
        createElement(DocsMindPanel, {
          editor,
          blocks: [],
          settings,
          host,
          documentName: 'Report.docx',
        }),
      ),
    )
    await settle()
    await act(async () =>
      el.querySelector<HTMLButtonElement>(`[aria-label="${mindText(lang, 'attach')}"]`)!.click(),
    )
    await settle()
    const ask = async (words: string) => {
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
    await ask('one')
    server.segments[0]!.push(read())
    server.segments[1]!.push(answer('Again.'))
    await ask('two')

    const outputs = server.sent.map((s) => JSON.stringify(s.results))
    delete (window as unknown as { desktop?: unknown }).desktop
    expect(outputs).toHaveLength(2)
    expect(outputs.filter((o) => o.includes('FILE TEXT'))).toHaveLength(2)
  })

  it('drops the writer’s progress line before a card of a later tool waits for the person', async () => {
    const editor = createEditor('Before')
    await askForAParagraph(editor, {}, [
      { id: 'w', name: 'write_document', input: { plan: 'A plan', afterBlockIndex: 0 } },
      {
        id: 'q',
        name: 'ask_clarification',
        input: { questions: [{ id: 'a', label: 'Which region?', options: ['North', 'South'] }] },
      },
    ])

    expect(el.textContent).toContain('Which region?')
    expect(editor.state.doc.textContent).toContain('Draft')
    // the line with the block count, whatever the language says around it
    expect(el.querySelector('.ai-result-meta')).toBeNull()
  })

  it('sends the person to Ctrl+Z once they typed after the turn, which then takes it back', async () => {
    const editor = createEditor('Before')
    await askForAParagraph(editor)
    expect(button(mindText(lang, 'undo'))).not.toBeNull()

    await act(async () => {
      editor.commands.insertContentAt(1, 'Typed ')
    })
    await settle()
    expect(button(mindText(lang, 'undo'))).toBeNull()
    const undo = mindText(lang, 'undoKeysDocumentTimes', { keys: 'Ctrl+Z', count: '2' })
    expect(el.textContent).toContain(mindText(lang, 'undoKeysLater', { undo }))

    // the keys take back what the person typed first, then the turn
    const ctrlZ = () =>
      act(async () => {
        editor.view.dom.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', keyCode: 90, ctrlKey: true, bubbles: true }),
        )
      })
    await ctrlZ()
    expect(editor.state.doc.textContent).toBe('BeforeAdded')
    await ctrlZ()
    expect(editor.state.doc.textContent).toBe('Before')

    // the turn is gone: what they type now is all that Ctrl+Z would take away
    await act(async () => {
      editor.commands.insertContentAt(1, 'Mine ')
    })
    await settle()
    expect(el.textContent).toContain(mindText(lang, 'noUndo'))
    expect(el.textContent).not.toContain(mindText(lang, 'undoKeysDocument', { keys: 'Ctrl+Z' }))
  })
})

describe('a mind map in Word’s Mind dock', () => {
  afterEach(() => localStorage.removeItem(TRACK_CHANGES_KEY))

  const map = (id: string, label: string) => ({
    id,
    name: 'generate_mindmap',
    input: { root: { label, children: [{ label: `${label} one` }] } },
  })
  const insert = () =>
    el.querySelector<HTMLButtonElement>(`.ai-mindmap button[aria-label="${insertLabel}"]`)!
  const pictures = (editor: Editor) => {
    const found: string[][] = []
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'docInlineImage') found.push(node.marks.map((m) => m.type.name))
    })
    return found
  }
  const press = async () => {
    await act(async () => insert().click())
    await settle()
  }

  it('draws each map of a turn and changes nothing', async () => {
    const editor = createEditor('Before')
    await askForAParagraph(editor, {}, [map('a', 'Plan'), map('b', 'Risks')])
    expect(el.querySelectorAll('.ai-mindmap')).toHaveLength(2)
    expect(editor.state.doc.textContent).toBe('Before')
  })

  it('puts the map in as a picture, which one undo takes back', async () => {
    const editor = createEditor('Before')
    await askForAParagraph(editor, {}, [map('a', 'Plan')])
    await press()
    expect(pictures(editor)).toEqual([[]])
    act(() => void editor.commands.undo())
    expect(pictures(editor)).toEqual([])
    expect(editor.state.doc.textContent).toBe('Before')
  })

  it('puts the map after a selected passage, which stays', async () => {
    const editor = createEditor('Before')
    await askForAParagraph(editor, {}, [map('a', 'Plan')])
    // what a jump from the card leaves: the cited paragraph selected
    act(() => void editor.commands.setTextSelection({ from: 1, to: 7 }))
    await press()
    expect(editor.state.doc.textContent).toBe('Before')
    expect(pictures(editor)).toHaveLength(1)
  })

  it('records the picture as a revision while the panel tracks its edits', async () => {
    localStorage.setItem(TRACK_CHANGES_KEY, '1')
    const editor = createEditor('Before')
    await askForAParagraph(editor, {}, [map('a', 'Plan')])
    await press()
    expect(pictures(editor)).toEqual([['ins']])
    expect(editor.storage.trackChanges.enabled).toBe(false)
  })

  it('offers no insert on a view-only document', async () => {
    const editor = createEditor('Before')
    await askForAParagraph(editor, { readOnly: true }, [map('a', 'Plan')])
    expect(el.querySelector('.ai-mindmap')).not.toBeNull()
    expect(insert()).toBeNull()
  })
})

/** the first bytes of a PNG, which the tools sniff */
const PNG = 'iVBORw0KGgoAAAAA'
const PICTURE_ID = '01KABCDEFGHJKMNPQRSTVWXYZ0'

describe('a picture in Word’s Mind', () => {
  const image = globalThis.Image
  const fetchImage = vi.fn(async (_url: string) => ({ mime: 'image/png', base64: PNG }))
  beforeEach(() => {
    fetchImage.mockClear()
    ;(window as unknown as { desktop: unknown }).desktop = { fetchImage }
    // jsdom never decodes images
    globalThis.Image = class {
      onload: (() => void) | null = null
      naturalWidth = 100
      naturalHeight = 80
      set src(_value: string) {
        queueMicrotask(() => this.onload?.())
      }
    } as unknown as typeof Image
  })
  afterEach(() => {
    globalThis.Image = image
    delete (window as unknown as { desktop?: unknown }).desktop
  })

  const pictureIn = (editor: Editor) => JSON.stringify(editor.getJSON()).includes(PNG)

  // the search runs on the server too: a searched picture is handed over like a generated one
  it.each(['insert_image', 'insert_picture'])(
    '%s loads nothing from an address the model wrote',
    async (name) => {
      const editor = createEditor('Before')
      await askForAParagraph(editor, {}, [
        { id: 'a', name, input: { url: 'https://example.com/found.png' } },
      ])

      expect(fetchImage).not.toHaveBeenCalled()
      expect(editor.state.doc.textContent).toBe('Before')
      expect(JSON.stringify(editor.getJSON())).not.toContain('example.com')
    },
  )

  it.each(['insert_image', 'insert_picture'])(
    '%s takes a searched or generated one, and one Ctrl+Z takes it out',
    async (name) => {
      const editor = createEditor('Before')
      const before = JSON.stringify(editor.getJSON())
      const calls = [{ id: 'a', name, input: { url: `mind-image:${PICTURE_ID}` } }]
      const made = fakeHost({}, [{ frames: [clientTools(1, 1, calls)] }])
      made.host.routes.picture = { mime: 'image/png', data: PNG }
      await askForAParagraph(editor, {}, calls, made)

      expect(made.host.routes.pictures).toEqual([PICTURE_ID])
      expect(pictureIn(editor)).toBe(true)
      expect(JSON.stringify(editor.getJSON())).not.toContain('mind-image:')
      expect(fetchImage).not.toHaveBeenCalled()
      act(() => void editor.commands.undo())
      expect(JSON.stringify(editor.getJSON())).toBe(before)
    },
  )
})

describe('what is handed to Word’s Mind before it knows whom it is for', () => {
  /** the cloud status, answered when the test says so */
  const slow = () => {
    let give = (): void => {}
    const held = new Promise((resolve) => {
      give = () => resolve({ signedIn: true, accountId: 'a', orgId: 'o', orgName: 'O' })
    })
    ;(window as unknown as { uniworkCloudStatus: unknown }).uniworkCloudStatus = {
      get: () => held,
    }
    return () => act(async () => give())
  }

  const panel = async (editor: Editor, extra: Partial<DocsMindPanelProps>) => {
    const { host, server } = fakeHost({}, [answer('Done.')])
    const draw = (more: Partial<DocsMindPanelProps>) =>
      act(async () =>
        root.render(
          createElement(DocsMindPanel, {
            editor,
            blocks: [],
            settings,
            host,
            documentName: 'Report.docx',
            ...extra,
            ...more,
          }),
        ),
      )
    await draw({})
    await settle()
    return { server, draw }
  }

  it('asks a preset about the passage selected when it was handed over', async () => {
    const know = slow()
    const editor = createEditor('alpha omega')
    editor.commands.setTextSelection({ from: 1, to: 6 })
    const { server } = await panel(editor, {
      preset: { text: 'Fix it', nonce: 1, autoRun: true },
    })
    await act(async () => {
      editor.commands.setTextSelection({ from: 7, to: 12 })
    })
    await know()
    await settle()
    await settle()

    expect(server.starts).toHaveLength(1)
    expect(String(server.starts[0]!.context)).toContain('Selected text (5 characters): "alpha"')
  })

  it('gives a preset asked with nothing selected no passage selected later', async () => {
    const know = slow()
    const editor = createEditor('alpha')
    editor.commands.insertContentAt(editor.state.doc.content.size, '<p>omega</p>')
    // the caret in the first paragraph
    editor.commands.setTextSelection(3)
    const { server } = await panel(editor, {
      preset: { text: 'Fix it', nonce: 1, autoRun: true },
    })
    await act(async () => {
      editor.commands.setTextSelection({ from: 8, to: 13 })
    })
    await know()
    await settle()
    await settle()

    expect(server.starts).toHaveLength(1)
    const context = String(server.starts[0]!.context)
    expect(context).toContain('No selection; cursor is in block 0')
    expect(context).not.toContain('Selected text')
  })

  it('puts such a preset in the box once the document was written over meanwhile', async () => {
    const know = slow()
    const editor = createEditor('alpha')
    editor.commands.insertContentAt(editor.state.doc.content.size, '<p>omega</p>')
    editor.commands.setTextSelection(3)
    const { server } = await panel(editor, {
      preset: { text: 'Fix it', nonce: 1, autoRun: true },
    })
    // as a save that reads the file again does
    await act(async () => {
      editor.commands.setContent('<p>alpha</p><p>omega</p>')
    })
    await know()
    await settle()
    await settle()

    expect(server.starts).toEqual([])
    expect(el.querySelector('textarea')!.value).toBe('Fix it')
  })

  it('drops a handed preset that still waits when another chat is started', async () => {
    const know = slow()
    const { server } = await panel(createEditor('alpha omega'), {
      preset: { text: 'Fix it', nonce: 1, autoRun: true },
    })
    await act(async () =>
      el.querySelector<HTMLButtonElement>(`[aria-label="${mindText(lang, 'newChat')}"]`)!.click(),
    )
    await know()
    await settle()
    await settle()

    expect(server.starts).toEqual([])
    expect(el.querySelector('textarea')!.value).toBe('')
  })

  it('does not take the marked edits before it knows whom they are for', async () => {
    const know = slow()
    const editor = createEditor('alpha omega')
    addQueueAnchor(editor, 'q1', 1, 6)
    const onQueueConsume = vi.fn()
    await panel(editor, {
      editQueue: [{ qid: 'q1', instruction: 'shorter', capturedText: 'alpha' }],
      onQueueConsume,
    })
    const send = () => el.querySelector<HTMLButtonElement>('.ai-queue-send')!
    expect(send().disabled).toBe(true)

    await know()
    await settle()
    expect(send().disabled).toBe(false)
    await act(async () => send().click())
    expect(onQueueConsume).toHaveBeenCalledWith(['q1'])
  })
})
