// @vitest-environment jsdom
import { act, createElement, createRef, type MutableRefObject } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MindDocumentHost } from '@genoffice/ui'

import { FakeMindServer, done, runFrame } from '../../../packages/agent-core/tests/mind-fake-server'
import { CONFIRMED } from '../../../packages/ui/tests/mind-document-kit'
import { SheetsMindPanel } from '../src/renderer/ai/SheetsMindPanel'
import type { SheetsPoint } from '../src/renderer/ai/mind-port'
import type { MindEditorPort } from '@genoffice/agent-core'
import { chooseSkill, SKILL, skillBridge } from '../../../packages/ui/tests/mind-skill-pick'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let el: HTMLDivElement

beforeEach(() => {
  vi.useFakeTimers()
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
    recent: async () => [],
    saveMode: async () => {},
  } satisfies MindDocumentHost
  const port: MindEditorPort<SheetsPoint> = {
    skill: {
      id: 's',
      systemPrompt: '',
      tools: [],
      executeTool: () => ({ output: '', summary: '' }),
    },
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
        }),
      ),
    )
  return { draw, selection, applied, askRef }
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
