// UNI-3062: the Markdown dock as the document's Mind, with the shared turn runner. A turn asked
// about the selection, or about the queued passages, may write nothing outside them.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import { mindText } from '@genoffice/ui'

import { answer, clientTools, fakeHost } from '../../../packages/ui/tests/mind-document-kit'
import { readyUniworkAi, resetUniworkAi } from '../../../packages/ui/tests/helpers/uniwork-ack'
import { MarkdownMindPanel, type MarkdownMindDeps } from '../src/renderer/ai/MarkdownMindPanel'
import type { EditQueueItem } from '../src/renderer/ai/edit-queue'
import { addQueueAnchor } from '../src/renderer/editor/aiQueueAnchors'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import { usableAiSettings } from './helpers/ai-settings'
import { chooseSkill, SKILL, skillBridge } from '../../../packages/ui/tests/mind-skill-pick'

let root: Root
let el: HTMLDivElement
let editor: Editor

beforeAll(() => {
  Element.prototype.scrollTo ??= () => {}
})
beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(window, {
    markdownApi: {
      getAiSettings: async () => usableAiSettings(),
      onAiSettingsChanged: () => () => {},
      onLanguageChanged: () => () => {},
      mindRun: () => {},
    },
  })
  readyUniworkAi()
  el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
  editor = new Editor({
    extensions: buildExtensions({
      slashController: { onOpen() {}, onUpdate() {}, onKeyDown: () => false, onClose() {} },
      slashItems: () => [],
    }),
    content: '',
  })
  editor
    .chain()
    .setMeta('addToHistory', false)
    .setContent('One\n\nTwo', { contentType: 'markdown' })
    .run()
})
afterEach(() => {
  act(() => root.unmount())
  el.remove()
  editor.destroy()
  resetUniworkAi()
  vi.useRealTimers()
})

const settle = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50)
  })
}

let frontmatter = ''

/** mounts the panel on a server that answers the first question with one apply_ops */
async function mount(ops: unknown[], editQueue: EditQueueItem[] = []) {
  await mountCalls([{ id: 'a', name: 'apply_ops', input: { ops } }], editQueue)
}

async function mountCalls(
  calls: Array<{
    id: string
    name: string
    input: Record<string, unknown>
    needs_person?: boolean
  }>,
  editQueue: EditQueueItem[] = [],
  view: Parameters<typeof fakeHost>[0] = {},
) {
  const { host, server } = fakeHost(view, [{ frames: [clientTools(1, 1, calls)] }])
  server.segments[1] = [answer('Done.')]
  frontmatter = ''
  const deps: MarkdownMindDeps = {
    getEditor: () => editor,
    getFrontmatter: () => frontmatter,
    setFrontmatter: (inner) => void (frontmatter = inner),
    getSnapshot: () => ({ doc: editor.getJSON(), frontmatter }) as never,
    restoreSnapshot: () => {},
    onRunDone: () => null,
    onSaveOffer: () => {},
    rawFrontmatter: () => frontmatter,
    generation: () => 1,
    flushSource: () => {},
    restoreEditable: () => {},
    sourceText: () => null,
  }
  await act(async () =>
    root.render(
      createElement(
        LocaleProvider,
        // the language the app always hands it; a person's unknown one is English before here
        { initial: 'en' } as Parameters<typeof LocaleProvider>[0],
        createElement(MarkdownMindPanel, {
          host,
          documentName: 'Plan.md',
          deps,
          filePath: '/doc/Plan.md',
          onCollapse: () => {},
          editQueue,
          rewritesRef: { current: null },
          onHoldChange: () => {},
        }),
      ),
    ),
  )
  await settle()
  return server
}

async function ask(text = 'Change it') {
  const box = el.querySelector('textarea')!
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    set.call(box, text)
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await settle()
  await settle()
}

const replace = (start: number) => ({ op: 'replaceBlocks', target: { start }, markdown: 'Changed' })
const blocks = () => editor.state.doc.content.content.map((node) => node.textContent)
/** the first paragraph, "One" */
const selectFirst = () => act(() => void editor.commands.setTextSelection({ from: 1, to: 4 }))

describe('the Markdown Mind dock', () => {
  it('offers the installed skills under "+" and sends the chosen one with the question', async () => {
    Object.assign(window.markdownApi!, skillBridge)
    const server = await mountCalls([])
    await chooseSkill(settle)
    await ask()

    expect(server.starts[0]!.skills).toEqual([SKILL])
  })

  it('edits where it is told to when nothing is selected', async () => {
    await mount([replace(1)])
    await ask()
    expect(blocks()).toEqual(['One', 'Changed'])
  })

  it('edits the selected passage', async () => {
    await mount([replace(0)])
    selectFirst()
    await ask()
    expect(blocks()).toEqual(['Changed', 'Two'])
  })

  it('writes nothing outside the selected passage', async () => {
    await mount([replace(1)])
    selectFirst()
    await ask()
    expect(blocks()).toEqual(['One', 'Two'])
  })

  it('leaves the properties alone in a turn about a passage', async () => {
    await mount([{ op: 'setFrontmatter', yaml: 'title: x' }])
    selectFirst()
    await ask()
    expect(frontmatter).toBe('')
  })

  it('writes nothing outside the queued passages', async () => {
    act(() => addQueueAnchor(editor, 'q1', 1, 4))
    await mount([replace(1)], [{ qid: 'q1', instruction: 'shorter', capturedText: 'One' }])
    const send = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      /queue.*send|send.*queue/i.test(b.className),
    )
    expect(send, el.innerHTML).toBeTruthy()
    await act(async () => send!.click())
    await settle()
    await settle()
    expect(blocks()).toEqual(['One', 'Two'])
  })

  const map = (id: string, label: string) => ({
    id,
    name: 'generate_mindmap',
    input: { root: { label, children: [{ label: `${label} one` }] } },
  })
  const insertButtons = () => [
    ...el.querySelectorAll<HTMLButtonElement>('.ai-mindmap button[aria-label*="Mermaid"]'),
  ]

  it('draws each map of a turn and changes nothing', async () => {
    await mountCalls([map('a', 'Plan'), map('b', 'Risks')])
    await ask('Draw two maps')
    expect(el.querySelectorAll('.ai-mindmap')).toHaveLength(2)
    expect(blocks()).toEqual(['One', 'Two'])
  })

  it('puts a map into the document, which one undo takes back', async () => {
    await mountCalls([map('a', 'Plan')])
    await ask('Draw a map')
    const before = editor.getMarkdown()
    await act(async () => insertButtons()[0]!.click())
    await settle()
    expect(editor.getMarkdown()).toContain('```mermaid\nmindmap')
    act(() => void editor.commands.undo())
    expect(editor.getMarkdown()).toBe(before)
  })

  /** "ask": the server holds the edit for the person */
  const askFirst = async () => {
    const server = await mountCalls(
      [{ id: 'a', name: 'apply_ops', input: { ops: [replace(1)] }, needs_person: true }],
      [],
      { mode: { mode: 'ask', ceiling: 'auto' } },
    )
    await ask()
    expect(el.querySelector('.mind-doc-review')?.textContent).toContain(
      mindText('en', 'willReplaceText', { text: 'Two' }),
    )
    expect(blocks()).toEqual(['One', 'Two'])
    return server
  }
  const press = async (label: string) => {
    const button = [...el.querySelectorAll<HTMLButtonElement>('.mind-doc-review button')].find(
      (b) => b.textContent === label,
    )!
    await act(async () => button.click())
    await settle()
    await settle()
  }

  it('asks before it edits, and edits on the press', async () => {
    await askFirst()
    await press(mindText('en', 'apply'))
    expect(blocks()).toEqual(['One', 'Changed'])
    act(() => void editor.commands.undo())
    expect(blocks()).toEqual(['One', 'Two'])
  })

  it('changes nothing when the person says no', async () => {
    const server = await askFirst()
    await press(mindText('en', 'refuse'))
    expect(blocks()).toEqual(['One', 'Two'])
    expect(server.sent[0]!.results[0]!.content).toMatch(/did not agree/)
  })

  it('changes nothing when the file changed while the card waited', async () => {
    const server = await askFirst()
    frontmatter = 'title: by hand'
    await press(mindText('en', 'apply'))
    expect(blocks()).toEqual(['One', 'Two'])
    expect(frontmatter).toBe('title: by hand')
    expect(server.sent[0]!.results[0]!.content).toMatch(/changed/)
  })

  it('draws no card when the first deletion would move what the second names', async () => {
    const drop = (id: string, start: number) => ({
      id,
      name: 'apply_ops',
      input: { ops: [{ op: 'deleteBlocks', target: { start } }] },
      needs_person: true,
    })
    const server = await mountCalls([drop('a', 0), drop('b', 1)], [], {
      mode: { mode: 'ask', ceiling: 'auto' },
    })
    await ask()
    expect(el.querySelector('.mind-doc-review')).toBeNull()
    expect(blocks()).toEqual(['One', 'Two'])
    expect(server.sent[0]!.results[1]!.content).toMatch(/one apply_ops call/)
  })
})
