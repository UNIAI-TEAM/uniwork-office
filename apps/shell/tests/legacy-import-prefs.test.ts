import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMain, MessageBoxReturnValue } from 'electron'
import {
  createLegacyImportPrefs,
  registerLegacyImportSettings,
} from '../src/main/legacy-import-prefs'
import { HOME_CHANNELS } from '../src/shared/home-api'
import * as appSettings from '../src/main/app-settings'

let root: string
let settingsPath: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'legacy-import-prefs-'))
  settingsPath = join(root, 'app-settings.json')
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})
const signal = () => new AbortController().signal
const labels = () => ({
  message: 'Budget.xls',
  detail: 'The original is unchanged.',
  convert: 'Convert and open',
  cancel: 'Cancel',
  skip: 'Convert without asking next time (.xls)',
})
function setup() {
  const showMessageBox = vi.fn(async (): Promise<MessageBoxReturnValue> => ({
    response: 0,
    checkboxChecked: false,
  }))
  const prefs = createLegacyImportPrefs({
    settingsPath: () => settingsPath,
    labels,
    showMessageBox,
  })
  return { prefs, showMessageBox }
}
const stored = () => JSON.parse(readFileSync(settingsPath, 'utf8'))

describe('opt-in legacy confirmation preferences', () => {
  it('remembers document and template formats separately even when they share a converter', async () => {
    const { prefs, showMessageBox } = setup()
    prefs.setPrompt(true)
    showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: true })
    await prefs.confirm('Template.DOT', 'doc', signal())
    await prefs.confirm('Other.dot', 'doc', signal())
    expect(showMessageBox).toHaveBeenCalledTimes(1)
    await prefs.confirm('Report.doc', 'doc', signal())
    expect(showMessageBox).toHaveBeenCalledTimes(2)
    expect(stored().legacyImportSkipConfirm).toEqual({ dot: true, doc: true })
  })

  it('keeps existing installations and malformed preferences on the no-prompt default', async () => {
    const { prefs, showMessageBox } = setup()
    for (const raw of [
      null,
      '{broken',
      '[]',
      '{"legacyImportSkipConfirm":{}}',
      '{"legacyImportPrompt":"true"}',
    ]) {
      if (raw) writeFileSync(settingsPath, raw)
      expect(prefs.getPrompt()).toBe(false)
      expect(await prefs.confirm('Budget.xls', 'xls', signal())).toBe(true)
    }
    expect(showMessageBox).not.toHaveBeenCalled()
  })

  it('persists a skip only for an accepted format and resets it when switched back on', async () => {
    writeFileSync(settingsPath, JSON.stringify({ theme: 'dark', autoUpdateCheck: false }))
    const { prefs, showMessageBox } = setup()
    prefs.setPrompt(true)
    showMessageBox.mockResolvedValueOnce({ response: 0, checkboxChecked: true })
    expect(await prefs.confirm('Budget.xls', 'xls', signal())).toBe(true)
    expect(showMessageBox).toHaveBeenCalledWith(
      expect.objectContaining({
        cancelId: 1,
        checkboxChecked: false,
        checkboxLabel: labels().skip,
      }),
    )
    expect(await prefs.confirm('Other.xls', 'xls', signal())).toBe(true)
    expect(showMessageBox).toHaveBeenCalledTimes(1)
    expect(await prefs.confirm('Report.doc', 'doc', signal())).toBe(true)
    expect(showMessageBox).toHaveBeenCalledTimes(2)
    expect(stored()).toMatchObject({
      theme: 'dark',
      autoUpdateCheck: false,
      legacyImportPrompt: true,
      legacyImportSkipConfirm: { xls: true },
    })
    prefs.setPrompt(false)
    await prefs.confirm('Deck.ppt', 'ppt', signal())
    expect(showMessageBox).toHaveBeenCalledTimes(2)
    prefs.setPrompt(true)
    await prefs.confirm('Other.xls', 'xls', signal())
    expect(showMessageBox).toHaveBeenCalledTimes(3)
    expect(stored().legacyImportSkipConfirm).toEqual({})
  })

  it('Cancel or abort cannot set a skip, even if the checkbox was checked', async () => {
    const { prefs, showMessageBox } = setup()
    prefs.setPrompt(true)
    showMessageBox.mockResolvedValueOnce({ response: 1, checkboxChecked: true })
    expect(await prefs.confirm('Budget.xls', 'xls', signal())).toBe(false)
    let answer!: (value: MessageBoxReturnValue) => void
    showMessageBox.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    const controller = new AbortController()
    const pending = prefs.confirm('Report.doc', 'doc', controller.signal)
    await vi.waitFor(() => expect(showMessageBox).toHaveBeenCalledTimes(2))
    controller.abort()
    answer({ response: 0, checkboxChecked: true })
    expect(await pending).toBe(false)
    expect(stored().legacyImportSkipConfirm).toEqual({})
  })

  it('serializes file batches and does not restore skips from a dialog predating a reset', async () => {
    const { prefs, showMessageBox } = setup()
    prefs.setPrompt(true)
    let answer!: (value: MessageBoxReturnValue) => void
    showMessageBox.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    const first = prefs.confirm('First.doc', 'doc', signal())
    const second = prefs.confirm('Second.doc', 'doc', signal())
    await vi.waitFor(() => expect(showMessageBox).toHaveBeenCalledTimes(1))
    prefs.setPrompt(false)
    prefs.setPrompt(true)
    answer({ response: 0, checkboxChecked: true })
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(showMessageBox).toHaveBeenCalledTimes(2)
    expect(stored().legacyImportSkipConfirm).toEqual({})
  })

  it('lets an approved import continue if remembering its skip fails', async () => {
    const { prefs, showMessageBox } = setup()
    prefs.setPrompt(true)
    showMessageBox.mockResolvedValueOnce({ response: 0, checkboxChecked: true })
    vi.spyOn(appSettings, 'writeAppSettings').mockImplementationOnce(() => {
      throw new Error('unwritable')
    })
    expect(await prefs.confirm('Report.doc', 'doc', signal())).toBe(true)
    expect(stored().legacyImportSkipConfirm).toEqual({})
  })

  it('registers strict boolean settings IPC without changing defaults on malformed calls', () => {
    const { prefs } = setup()
    const handlers = new Map<string, (...args: any[]) => any>()
    const ipc: Pick<IpcMain, 'handle'> = {
      handle: (name, handler) => {
        handlers.set(name, handler)
      },
    }
    registerLegacyImportSettings(ipc as IpcMain, prefs)
    expect(handlers.get(HOME_CHANNELS.getLegacyImportPrompt)!()).toBe(false)
    expect(() => handlers.get(HOME_CHANNELS.setLegacyImportPrompt)!({}, 'true')).toThrow('Invalid')
    expect(prefs.getPrompt()).toBe(false)
    expect(handlers.get(HOME_CHANNELS.setLegacyImportPrompt)!({}, true)).toBe(true)
  })
})
