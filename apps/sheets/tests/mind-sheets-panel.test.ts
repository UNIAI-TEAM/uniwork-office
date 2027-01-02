// @vitest-environment jsdom
import { act, createElement, createRef, type MutableRefObject } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mindText, type MindDocumentHost } from '@genoffice/ui'

import {
  FakeMindServer,
  clientTools,
  done,
  runFrame,
} from '../../../packages/agent-core/tests/mind-fake-server'
import { CONFIRMED } from '../../../packages/ui/tests/mind-document-kit'
import { SheetsMindPanel } from '../src/renderer/ai/SheetsMindPanel'
import { createFilesSkill } from '../src/renderer/ai/files-skill'
import { resetForTest } from '../src/renderer/capabilities'
import type { AttachmentMeta } from '../src/shared/desktop-api'
import type { SheetsPoint } from '../src/renderer/ai/mind-port'
import type { MindEditorPort } from '@genoffice/agent-core'
import { chooseSkill, SKILL, skillBridge } from '../../../packages/ui/tests/mind-skill-pick'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let el: HTMLDivElement

beforeEach(() => {
  vi.useFakeTimers()
  resetForTest()
  ;(window as unknown as { desktopApi: unknown }).desktopApi = {
    onLanguageChanged: () => () => {},
    getAiPanelPrefs: async () => ({ side: 'left' }),
    onAiPanelPrefsChanged: () => () => {},
    setAiPanelPrefs: async () => ({ side: 'left' }),
  }
  el = document.createElement('div')
  document.body.appendChild(el)
  root = createRoot(el)
})
afterEach(async () => {
  await act(async () => root.unmount())
  el.remove()
  vi.useRealTimers()
})

const settle = async (ms = 0): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

async function type(text: string): Promise<void> {
  const box = el.querySelector('textarea.mind-box-field') as HTMLTextAreaElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text)
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await settle()
}

/** the panel over a server's turns; `selection.now` is what the person has selected */
function mountPanel(
  server: FakeMindServer,
  options: {
    opened?: Promise<void>
    onCollapse?: () => void
    /** a turn left running on the server from before this panel */
    liveTurn?: { id: string; segment: number; state: 'running' }
    /** the chats the history menu offers */
    recent?: Array<{ id: string; title: string }>
  } = {},
) {
  server.conversationId = 'c1'
  const host = {
    routes: server,
    open: async () => {
      await options.opened
      const { liveTurn } = options
      return liveTurn
        ? { conversation: { id: 'c1', title: 't' }, messages: [], liveTurn }
        : { conversation: null, messages: [] }
    },
    older: async () => ({ messages: [] }),
    take: async () => ({ epoch: 1 }),
    release: async () => {},
    recent: async () => options.recent ?? [],
    saveMode: async () => {},
  } satisfies MindDocumentHost
  // what the frame's files tool may read, as App hands it to the skill
  const filesRef = createRef() as MutableRefObject<(() => readonly AttachmentMeta[]) | null>
  const readable = () => filesRef.current?.() ?? []
  const port: MindEditorPort<SheetsPoint> = {
    skill: createFilesSkill(readable),
    preview: () => [],
    revision: () => '',
  }
  const selection = { now: 'A1:A5' }
  const applied: string[] = []
  const askRef = createRef() as MutableRefObject<((text: string) => void) | null>
  const draw = (chip: string, locked: boolean) =>
    act(async () =>
      root.render(
        createElement(SheetsMindPanel, {
          host,
          port,
          notice: CONFIRMED,
          documentName: 'a.xlsx',
          isOpen: true,
          hideRail: false,
          onExpand: () => {},
          onCollapse: options.onCollapse ?? (() => {}),
          scopeRange: chip,
          scopeColumns: null,
          scopeLocked: locked,
          onScopeDismiss: () => {},
          holdScope: () => {
            const range = selection.now
            return { range, columns: null, apply: () => applied.push(range) }
          },
          clarify: null,
          footprint: null,
          draft: '',
          onDraftTaken: () => {},
          askRef,
          stopRef: createRef() as MutableRefObject<(() => void) | null>,
          chatFilesRef: filesRef,
        }),
      ),
    )
  return { draw, selection, applied, askRef, readable }
}

const lastQuote = () => [...el.querySelectorAll('.askuni-v2-quote')].at(-1)?.textContent

describe('the selection of a queued question', () => {
  it('is the one of the moment it was typed, not of the turn that locks the chip', async () => {
    let release = (): void => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    const server = new FakeMindServer([
      { frames: [runFrame(1), done(2, 'một')], after: held },
      { frames: [runFrame(1), done(2, 'hai')] },
    ])
    const panel = mountPanel(server)
    await panel.draw('A1:A5', false)
    await settle()
    await type('xóa vùng này')
    // the running turn keeps its own range on the chip while another is selected
    await panel.draw('A1:A5', true)
    panel.selection.now = 'B1:B5'
    await type('tô vàng vùng này')
    panel.selection.now = 'C1:C5'
    release()
    await settle(2_000)

    expect(panel.applied).toEqual(['A1:A5', 'B1:B5'])
    expect(server.starts.map((s) => s.question)).toEqual(['xóa vùng này', 'tô vàng vùng này'])
    expect(lastQuote()).toContain('B1:B5')
  })

  it('is the one a ribbon preset was pressed on, however long the preset waits', async () => {
    let opened = (): void => {}
    const server = new FakeMindServer([{ frames: [runFrame(1), done(2, 'một')] }])
    const panel = mountPanel(server, { opened: new Promise((resolve) => (opened = resolve)) })
    await panel.draw('A1:A5', false)
    await act(async () => panel.askRef.current!('Tính tổng'))
    panel.selection.now = 'D1:D5'
    opened()
    await settle(2_000)

    expect(server.starts.map((s) => s.question)).toEqual(['Tính tổng'])
    expect(panel.applied).toEqual(['A1:A5'])
    expect(lastQuote()).toContain('A1:A5')
  })
})

describe('installed skills', () => {
  it('offers the installed skills under "+" and sends the chosen one with the question', async () => {
    Object.assign(window.desktopApi, skillBridge)
    const server = new FakeMindServer([{ frames: [runFrame(1), done(2, 'một')] }])
    const panel = mountPanel(server)
    await panel.draw('A1:A5', false)
    await settle()
    await chooseSkill(settle)
    await type('tính tổng')

    expect(server.starts[0]!.skills).toEqual([SKILL])
  })
})

describe('the model picker', () => {
  it('is this editor’s own, and the turn is asked with what it has', async () => {
    Object.assign(window.desktopApi, {
      getAiSettings: async () => ({ uniworkModels: ['openai/gpt-y'], uniworkEfforts: ['high'] }),
    })
    const server = new FakeMindServer([{ frames: [runFrame(1), done(2, 'một')] }])
    const panel = mountPanel(server)
    await panel.draw('A1:A5', false)
    await settle()
    await type('tính tổng')

    expect(el.querySelector('.ai-model-chip')).not.toBeNull()
    expect(server.starts[0]).toMatchObject({ model: '', effort: 'high' })
  })
})

describe('the panel’s header', () => {
  it('collapses the dock', async () => {
    const onCollapse = vi.fn()
    const panel = mountPanel(new FakeMindServer(), { onCollapse })
    await panel.draw('A1:A5', false)
    await settle()
    await act(async () => el.querySelector<HTMLButtonElement>('.ai-panel-collapse')!.click())

    expect(onCollapse).toHaveBeenCalledOnce()
  })
})

describe('a turn left running from before', () => {
  it('is an AI run of the frame while it is followed, which the new-version reload waits for', async () => {
    const mindRun = vi.fn()
    Object.assign(window.desktopApi, { mindRun })
    let over = (): void => {}
    const held = new Promise<void>((resolve) => (over = resolve))
    const server = new FakeMindServer([{ frames: [runFrame(1), done(2, 'xong')], after: held }])
    const panel = mountPanel(server, { liveTurn: { id: 'T1', segment: 0, state: 'running' } })
    await panel.draw('A1:A5', false)
    await settle()
    expect(mindRun.mock.calls.map(([running]) => running)).toEqual([true])

    over()
    await settle(2_000)
    expect(mindRun.mock.calls.map(([running]) => running)).toEqual([true, false])
  })
})

describe('files in the box', () => {
  const NOTES = { path: '/viec/ghi-chu.docx', name: 'ghi-chu.docx', ext: 'docx', sizeBytes: 2048 }
  const SHOT = { path: '/viec/anh.png', name: 'anh.png', ext: 'png', sizeBytes: 10 }

  /** the shell's file calls: the dialog, the paths of a drop, and the reading in the main process */
  function fileBridge() {
    const bridge = {
      pickAttachments: vi.fn(async () => ({ accepted: [NOTES, SHOT], rejected: [] })),
      getPathForFile: (file: File) => (file.name === 'ghi-chu.docx' ? NOTES.path : ''),
      addAttachmentPaths: vi.fn(async () => ({ accepted: [NOTES], rejected: [] })),
      readAttachment: vi.fn(async () => ({ ok: true, text: 'NỘI DUNG', totalChars: 8, offset: 0 })),
    }
    Object.assign(window.desktopApi, bridge)
    return bridge
  }
  const reads = () => ({
    frames: [clientTools(1, 1, [{ id: 'r', name: 'read_attachment', input: { index: 0 } }])],
  })
  const button = (name: 'attach' | 'newChat' | 'recent') =>
    [...el.querySelectorAll<HTMLButtonElement>('button')].find((node) =>
      (['en', 'vi', 'zh'] as const).some(
        (l) => node.getAttribute('aria-label') === mindText(l, name),
      ),
    )
  const press = async (name: 'attach' | 'newChat' | 'recent') => {
    await act(async () => button(name)!.click())
    await settle()
  }
  const cards = () =>
    [...el.querySelectorAll('.ai-attachment-card-name')].map((node) => node.textContent)
  const open = async (
    server: FakeMindServer,
    options?: Parameters<typeof mountPanel>[1],
  ) => {
    const panel = mountPanel(server, options)
    await panel.draw('A1:A5', false)
    await settle()
    return panel
  }

  it('goes with the question by name and stays readable for the chat; a picture is refused', async () => {
    const bridge = fileBridge()
    const server = new FakeMindServer([reads()])
    server.segments[1] = [{ frames: [runFrame(1), done(2, 'đã đọc')] }]
    const panel = await open(server)
    await press('attach')

    expect(cards()).toEqual(['ghi-chu.docx'])
    expect(el.querySelector('.ai-attach-notice')?.textContent).toBeTruthy()
    // not yet sent: the tool has nothing of it to read
    expect(panel.readable()).toEqual([])

    await type('đọc tệp')
    await settle(2_000)

    expect(server.starts[0]!.file_names).toEqual(['ghi-chu.docx'])
    expect(cards()).toEqual([])
    expect(bridge.readAttachment).toHaveBeenCalledWith(NOTES.path, 0, expect.any(Number))
    expect(JSON.stringify(server.sent[0]!.results)).toContain('NỘI DUNG')
    expect(panel.readable()).toEqual([NOTES])

    await press('newChat')
    expect(panel.readable()).toEqual([])
  })

  it('is readable again when the person comes back to its chat from another', async () => {
    fileBridge()
    const server = new FakeMindServer([{ frames: [runFrame(1), done(2, 'đã đọc')] }])
    const panel = await open(server, { recent: [{ id: 'c1', title: 'Chat có tệp' }] })
    await press('attach')
    await type('đọc tệp')
    await settle(2_000)
    await press('newChat')
    expect(panel.readable()).toEqual([])

    await press('recent')
    await act(async () => el.querySelector<HTMLButtonElement>('.mind-doc-menu-item')!.click())
    await settle(2_000)

    expect(panel.readable()).toEqual([NOTES])
  })

  it('returns to the box, unread, when the server does not take the question', async () => {
    fileBridge()
    const server = new FakeMindServer()
    server.refuse.start = 'mind_files_limit'
    const panel = await open(server)
    await press('attach')
    await type('đọc tệp')
    await settle(2_000)

    expect(cards()).toEqual(['ghi-chu.docx'])
    expect(panel.readable()).toEqual([])
  })

  it('takes a dropped file by its path, and says so of a pasted picture that has none', async () => {
    const bridge = fileBridge()
    await open(new FakeMindServer())
    const carries = (type: string, key: 'dataTransfer' | 'clipboardData', files: File[]) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, key, { value: { files, types: ['Files'], getData: () => '' } })
      return event
    }
    const panel = el.querySelector('section.mind-doc')!
    await act(async () => {
      panel.dispatchEvent(carries('drop', 'dataTransfer', [new File(['x'], 'ghi-chu.docx')]))
    })
    await settle()

    expect(bridge.addAttachmentPaths).toHaveBeenCalledWith([NOTES.path])
    expect(cards()).toEqual(['ghi-chu.docx'])
    expect(el.querySelector('.ai-attach-notice')).toBeNull()

    const box = el.querySelector('textarea.mind-box-field')!
    await act(async () => {
      box.dispatchEvent(carries('paste', 'clipboardData', [new File(['x'], 'image.png')]))
    })
    await settle()

    expect(el.querySelector('.ai-attach-notice')?.textContent).toBeTruthy()
    expect(cards()).toEqual(['ghi-chu.docx'])

    await act(async () =>
      el.querySelector<HTMLButtonElement>('.ai-attachment-thumb-remove')!.click(),
    )
    expect(cards()).toEqual([])
  })

  it('is not offered where the host takes no files, as a web frame', async () => {
    Object.assign(window.desktopApi, { capabilities: { attachments: false } })
    resetForTest()
    await open(new FakeMindServer())

    expect(button('attach')).toBeUndefined()
    expect(button('newChat')).toBeDefined()
  })
})
