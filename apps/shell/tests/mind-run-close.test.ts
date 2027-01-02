import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow, WebContents } from 'electron'

/** UNI-3062: closing a document while Mind works in it asks once; any other close asks nothing. */

const showMessageBox = vi.fn((_win: unknown, _options: unknown) => Promise.resolve({ response: 1 }))
vi.mock('electron', () => ({
  dialog: {
    showMessageBox: (win: unknown, options: unknown) => showMessageBox(win, options),
  },
}))

const { mayLeaveMindRun } = await import('../src/main/mind-run-close')
const { isAiRunning, noteAiRun, resetAiRunRegistry } = await import('../src/main/ai-run-registry')
const { desktopAiRun } = await import('@genoffice/agent-core')
const { AI_RUN_STOP_CHANNEL } = await import('@genoffice/electron-utils/ai-run')

const win = {} as BrowserWindow
/** an editor that, asked to stop, settles its edits a moment later and only then reports idle */
const settled: string[] = []
const editor = {
  id: 7,
  isDestroyed: () => false,
  once: vi.fn(),
  on: vi.fn(),
  send: vi.fn((channel: string) => {
    if (channel !== AI_RUN_STOP_CHANNEL) return
    setTimeout(() => {
      settled.push('edits')
      run('idle')
    }, 40)
  }),
}
const wc = editor as unknown as WebContents
const run = (state: 'running' | 'idle'): void => void noteAiRun(wc, { state, runId: 'mind' })

afterEach(() => {
  resetAiRunRegistry()
  showMessageBox.mockClear()
  editor.send.mockClear()
  settled.length = 0
})

describe('closing a document while Mind works in it', () => {
  it('asks once while Mind edits', async () => {
    run('running')
    expect(await mayLeaveMindRun(wc, win)).toBe(false)
    expect(showMessageBox).toHaveBeenCalledTimes(1)
    expect(editor.send).not.toHaveBeenCalled()
    showMessageBox.mockResolvedValueOnce({ response: 0 })
    expect(await mayLeaveMindRun(wc, win)).toBe(true)
  })

  it('stops the turn and waits for its edits before the close goes on', async () => {
    run('running')
    showMessageBox.mockResolvedValueOnce({ response: 0 })
    expect(await mayLeaveMindRun(wc, win)).toBe(true)
    expect(editor.send).toHaveBeenCalledWith(AI_RUN_STOP_CHANNEL)
    expect(settled).toEqual(['edits'])
    expect(isAiRunning(7)).toBe(false)
  })

  it('asks nothing when no turn runs', async () => {
    expect(await mayLeaveMindRun(wc, win)).toBe(true)
    run('running')
    run('idle')
    expect(await mayLeaveMindRun(wc, win)).toBe(true)
    expect(showMessageBox).not.toHaveBeenCalled()
  })

  it('hears the stop in the editor and cancels its turn', async () => {
    const heard: Array<() => void> = []
    const reported: string[] = []
    vi.stubGlobal('window', {
      uniworkAiRun: {
        reportAiRun: (report: { state: string }) => void reported.push(report.state),
        onStopRequest: (listener: () => void) => void heard.push(listener),
      },
    })
    const cancel = vi.fn(() => desktopAiRun.end('mind'))
    desktopAiRun.begin('mind', cancel)
    expect(heard).toHaveLength(1)
    heard[0]!()
    await vi.waitFor(() => expect(reported).toEqual(['running', 'idle']))
    expect(cancel).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })
})
