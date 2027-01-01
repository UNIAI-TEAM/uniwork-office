// @vitest-environment jsdom
import { act, createElement, createRef, type MutableRefObject } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MindDocumentHost } from '@genoffice/ui'

import { FakeMindServer, done, runFrame } from '../../../packages/agent-core/tests/mind-fake-server'
import { SheetsMindPanel } from '../src/renderer/ai/SheetsMindPanel'
import type { SheetsPoint } from '../src/renderer/ai/mind-port'
import type { MindEditorPort } from '@genoffice/agent-core'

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

describe('the selection of a queued question', () => {
  it('is the one of the moment it was typed, not of the turn that locks the chip', async () => {
    let release = (): void => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    const server = new FakeMindServer([
      { frames: [runFrame(1), done(2, 'một')], after: held },
      { frames: [runFrame(1), done(2, 'hai')] },
    ])
    server.conversationId = 'c1'
    const host = {
      routes: server,
      open: async () => ({ conversation: null, messages: [] }),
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
    /** what the person has selected now */
    let selected = 'A1:A5'
    const applied: string[] = []
    const draw = (chip: string, locked: boolean) =>
      act(async () =>
        root.render(
          createElement(SheetsMindPanel, {
            host,
            port,
            documentName: 'a.xlsx',
            isOpen: true,
            hideRail: false,
            onExpand: () => {},
            onCollapse: () => {},
            scopeRange: chip,
            scopeColumns: null,
            scopeLocked: locked,
            onScopeDismiss: () => {},
            holdScope: () => {
              const range = selected
              return { range, columns: null, apply: () => applied.push(range) }
            },
            clarify: null,
            footprint: null,
            draft: '',
            onDraftTaken: () => {},
            askRef: createRef() as MutableRefObject<((text: string) => void) | null>,
          }),
        ),
      )
    await draw('A1:A5', false)
    await settle()
    await type('xóa vùng này')
    // the running turn keeps its own range on the chip while another is selected
    await draw('A1:A5', true)
    selected = 'B1:B5'
    await type('tô vàng vùng này')
    selected = 'C1:C5'
    release()
    await settle(2_000)

    expect(applied).toEqual(['A1:A5', 'B1:B5'])
    expect(server.starts.map((s) => s.question)).toEqual(['xóa vùng này', 'tô vàng vùng này'])
    expect([...el.querySelectorAll('.askuni-v2-quote')].at(-1)?.textContent).toContain('B1:B5')
  })
})
