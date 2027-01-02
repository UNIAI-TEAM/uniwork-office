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
const { noteAiRun, resetAiRunRegistry } = await import('../src/main/ai-run-registry')

const win = {} as BrowserWindow
const editor = { id: 7, isDestroyed: () => false, once: vi.fn(), on: vi.fn() }
const run = (state: 'running' | 'idle'): void =>
  void noteAiRun(editor as unknown as WebContents, { state, runId: 'mind' })

afterEach(() => {
  resetAiRunRegistry()
  showMessageBox.mockClear()
})

describe('closing a document while Mind works in it', () => {
  it('asks once while Mind edits', async () => {
    run('running')
    expect(await mayLeaveMindRun(7, win)).toBe(false)
    expect(showMessageBox).toHaveBeenCalledTimes(1)
    showMessageBox.mockResolvedValueOnce({ response: 0 })
    expect(await mayLeaveMindRun(7, win)).toBe(true)
  })

  it('asks nothing when no turn runs', async () => {
    expect(await mayLeaveMindRun(7, win)).toBe(true)
    run('running')
    run('idle')
    expect(await mayLeaveMindRun(7, win)).toBe(true)
    expect(showMessageBox).not.toHaveBeenCalled()
  })
})
