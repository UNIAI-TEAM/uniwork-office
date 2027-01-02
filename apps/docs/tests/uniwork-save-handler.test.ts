/**
 * The real docs:save / docs:save-as handlers on a UniWork working copy
 * (electron mocked): which writes land and which report a user save.
 */
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
const { handlers, showSaveDialog, userData, writeHooks } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  showSaveDialog: vi.fn(),
  userData: { dir: '' },
  writeHooks: { duringWrite: null as null | (() => void) },
}))

interface FakeWebContents {
  id: number
  isDestroyed: () => boolean
  isCrashed: () => boolean
  send: ReturnType<typeof vi.fn>
  once: ReturnType<typeof vi.fn>
  on: ReturnType<typeof vi.fn>
  getURL: () => string
}

vi.mock('@genoffice/ai-search', () => ({}))

// A86 (UNI-1362): the docs crash-recovery write lands through the shared
// atomic writer, so the test can run the shell's sweep while that write is in
// flight (the stale-recovery race the docs handler guards).
vi.mock('@genoffice/electron-utils/atomic-write', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genoffice/electron-utils/atomic-write')>()
  return {
    ...actual,
    atomicWriteFile: (path: string, bytes: Buffer) => {
      writeHooks.duringWrite?.()
      return actual.atomicWriteFile(path, bytes)
    },
  }
})

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => userData.dir),
    on: vi.fn(),
    quit: vi.fn(),
    whenReady: vi.fn(() => new Promise(() => {})),
    isPackaged: false,
    getVersion: () => '0.0.0',
    getName: () => 'test',
  },
  BrowserWindow: class {
    static fromWebContents() {
      return null
    }
    static getFocusedWindow() {
      return null
    }
    static getAllWindows() {
      return []
    }
  },
  dialog: {
    showSaveDialog: (...args: unknown[]) => showSaveDialog(...args),
    showMessageBox: vi.fn(),
    showOpenDialog: vi.fn(),
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: IpcHandler) => handlers.set(channel, handler)),
    on: vi.fn((channel: string, handler: IpcHandler) => handlers.set(channel, handler)),
    once: vi.fn(),
    removeHandler: vi.fn(),
    removeAllListeners: vi.fn(),
  },
  shell: { openExternal: vi.fn(), showItemInFolder: vi.fn() },
  session: { defaultSession: {} },
  net: { fetch: vi.fn() },
  protocol: { handle: vi.fn(), registerSchemesAsPrivileged: vi.fn() },
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1000, height: 800 } }) },
  Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false },
  clipboard: {},
  webContents: { fromId: vi.fn() },
  WebContentsView: class {},
}))

import { dialog, webContents } from 'electron'
import { buildBlankDocx } from '@genoffice/docx-engine'
import JSZip from 'jszip'
import { takeHandoff } from '../src/main/byte-handoff'
import { decryptDocx, isEncryptedDocx } from '../src/main/docx-encryption'
import { setUiLang } from '@genoffice/i18n'
import { noteDocumentRenamed, save } from '../src/renderer/file-actions'
import { openInRenderer } from './helpers/save-context'
import {
  authorizeMcpDocWrite,
  clearRecoveryCopy,
  docsFileRenamed,
  markDocsNewBlank,
  queueDocsAiPreset,
  queueDocsForView,
  teardownDocsRenderer,
  forgetDocsDiskState,
  registerDocsIpc,
  setDocsUserSaveHook,
  setDocsHostWindowHook,
  setUniworkDocumentPolicy,
} from '../src/main/docs-main'

let dir: string
let nextWc = 1000
function fakeWc(): FakeWebContents {
  return {
    id: nextWc++,
    isDestroyed: () => false,
    isCrashed: () => false,
    send: vi.fn(),
    once: vi.fn(),
    on: vi.fn(),
    getURL: () => 'genoffice-app://docs/index.html',
  }
}

const hook = vi.fn()
const bound = new Set<string>()
const readOnly = new Set<string>()
const locked = new Set<string>()

function call(name: string, wc: FakeWebContents, ...args: unknown[]): Promise<{ ok: boolean }> {
  return Promise.resolve(handlers.get(name)!({ sender: wc }, ...args)) as Promise<{ ok: boolean }>
}

const bytes = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer

function openDoc(name = 'report.docx'): { path: string; wc: FakeWebContents } {
  const path = join(dir, name)
  writeFileSync(path, 'old')
  const wc = fakeWc()
  authorizeMcpDocWrite(wc.id, path)
  return { path, wc }
}

describe('docs real handlers on a UniWork copy', () => {
  it('a missing file opens nothing; the existing editor can still recreate its own file on Save', async () => {
    const { path, wc } = openDoc()
    const body = await buildBlankDocx()
    writeFileSync(path, body)
    queueDocsForView(wc as never, path)
    const opened = (await call('docs:consume-pending-open', wc)) as unknown as { dataUrl: string }
    expect(takeHandoff(opened.dataUrl)).toEqual(Buffer.from(body))
    rmSync(path)
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [path] })
    expect(await call('docs:open', fakeWc())).toBeNull()
    expect(existsSync(path)).toBe(false)
    expect((await call('docs:save', wc, path, body.slice().buffer)).ok).toBe(true)
    expect(readFileSync(path)).toEqual(Buffer.from(body))
  })
  it('parents recovery to the opening tab and abandons the open if the tab closes during the dialog', async () => {
    const { path, wc } = openDoc()
    const body = await buildBlankDocx()
    writeFileSync(path, body)
    utimesSync(path, new Date(0), new Date(0))
    expect((await call('docs:write-recovery', wc, path, body.slice().buffer)).ok).toBe(true)
    const owner = { isDestroyed: () => false }
    setDocsHostWindowHook(() => owner as never)
    vi.mocked(webContents.fromId).mockReturnValue(wc as never)
    const prompt = vi.mocked(dialog.showMessageBox)
    prompt.mockImplementationOnce(async () => {
      teardownDocsRenderer(wc as never)
      return { response: 0, checkboxChecked: false }
    })
    try {
      vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [path] })
      expect(await call('docs:open', wc)).toBeNull()
      expect(prompt).toHaveBeenCalledWith(owner, expect.objectContaining({ type: 'question' }))
      expect((await call('docs:save', wc, path, bytes('discarded'))).ok).toBe(false)
      expect(readFileSync(path)).toEqual(Buffer.from(body))
    } finally {
      setDocsHostWindowHook(null)
      vi.mocked(webContents.fromId).mockReturnValue(undefined as never)
      prompt.mockReset()
    }
  })
  it('preserves an external edit if the document becomes view-only while the overwrite dialog is open', async () => {
    const { path, wc } = openDoc()
    bound.add(path)
    expect((await call('docs:save', wc, path, bytes('first'))).ok).toBe(true)
    writeFileSync(path, 'changed outside Docs')
    vi.mocked(dialog.showMessageBox).mockImplementationOnce(async () => {
      readOnly.add(path)
      return { response: 0, checkboxChecked: false }
    })
    expect((await call('docs:save', wc, path, bytes('second'))).ok).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe('changed outside Docs')
    expect(hook).toHaveBeenCalledTimes(1)
  })
  it('a revoked source cannot export after its Save As dialog returns', async () => {
    const { path, wc } = openDoc()
    bound.add(path)
    const target = join(dir, 'Copy.docx')
    showSaveDialog.mockImplementationOnce(async () => {
      locked.add(path)
      return { canceled: false, filePath: target }
    })
    expect((await call('docs:save-as', wc, 'Copy.docx', bytes('copy'), path)).ok).toBe(false)
    expect(existsSync(target)).toBe(false)
  })
  it('keeps the open document password when saving it to an explicitly selected path', async () => {
    const { path, wc } = openDoc()
    const body = await buildBlankDocx()
    await call('docs:set-password', wc, path, 'example-passphrase')
    expect((await call('docs:save', wc, path, body.slice().buffer)).ok).toBe(true)
    queueDocsForView(wc as never, path)
    const opened = (await call('docs:consume-pending-open', wc)) as unknown as { dataUrl: string }
    expect(takeHandoff(opened.dataUrl)).toEqual(Buffer.from(body))
    const target = join(dir, 'Copy.docx')
    authorizeMcpDocWrite(wc.id, target)
    expect((await call('docs:save-to', wc, target, body.slice().buffer, false, path)).ok).toBe(true)
    const copy = readFileSync(target)
    expect(isEncryptedDocx(copy)).toBe(true)
    expect(await decryptDocx(copy, 'example-passphrase')).toEqual(Buffer.from(body))
  })
  it('an agent save of a new document uses its own password, not that of the file opened before it', async () => {
    const { path: before, wc } = openDoc()
    const body = await buildBlankDocx()
    await call('docs:set-password', wc, before, 'old-file-passphrase')
    expect((await call('docs:save', wc, before, body.slice().buffer)).ok).toBe(true)
    queueDocsForView(wc as never, before)
    await call('docs:consume-pending-open', wc)

    // File > New in the same tab: the document has no path any more
    const plain = join(dir, 'Plain.docx')
    authorizeMcpDocWrite(wc.id, plain)
    expect((await call('docs:save-to', wc, plain, body.slice().buffer, false, null)).ok).toBe(true)
    expect(readFileSync(plain)).toEqual(Buffer.from(body))

    queueDocsForView(wc as never, before)
    await call('docs:consume-pending-open', wc)
    await call('docs:set-password', wc, null, 'new-file-passphrase')
    const secret = join(dir, 'Secret.docx')
    authorizeMcpDocWrite(wc.id, secret)
    expect((await call('docs:save-to', wc, secret, body.slice().buffer, false, null)).ok).toBe(true)
    expect(isEncryptedDocx(readFileSync(secret))).toBe(true)
    expect(await decryptDocx(readFileSync(secret), 'new-file-passphrase')).toEqual(
      Buffer.from(body),
    )
  })
  it('an agent save queued behind Save As gets the password that went to the new file', async () => {
    const { path: a, wc } = openDoc('A.docx')
    const b = join(dir, 'B.docx')
    const c = join(dir, 'C.docx')
    const { ctx } = await openInRenderer(a)
    // both passes run before React has drawn the new path
    ctx.settleFontSettings = async () => ctx
    window.desktop = {
      saveDocxAs: (...args: unknown[]) => call('docs:save-as', wc, ...args),
      saveDocxTo: (...args: unknown[]) => call('docs:save-to', wc, ...args),
    } as unknown as typeof window.desktop
    await call('docs:set-password', wc, a, 'example-passphrase')
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: b })
    authorizeMcpDocWrite(wc.id, c)
    const results = await Promise.all([
      save(ctx, true),
      save(ctx, false, false, undefined, { path: c, overwrite: false }),
    ])
    expect(results).toEqual([true, true])
    for (const file of [b, c]) {
      expect(isEncryptedDocx(readFileSync(file)), file).toBe(true)
      const zip = await JSZip.loadAsync(await decryptDocx(readFileSync(file), 'example-passphrase'))
      expect(zip.file('word/document.xml')).not.toBeNull()
    }
  })
  it('a Save queued behind Save As goes to the new file, also after that one is renamed', async () => {
    const { path: a, wc } = openDoc('A.docx')
    const b = join(dir, 'B.docx')
    const renamed = join(dir, 'Renamed.docx')
    const { ctx } = await openInRenderer(a)
    ctx.settleFontSettings = async () => ctx
    const saved: unknown[] = []
    window.desktop = {
      saveDocxAs: (...args: unknown[]) => call('docs:save-as', wc, ...args),
      saveDocx: (...args: unknown[]) => {
        saved.push(args[0])
        return call('docs:save', wc, ...args)
      },
    } as unknown as typeof window.desktop
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: b })
    expect(await save(ctx, true)).toBe(true)
    ctx.dirtyRef.current = true
    expect(await save(ctx, false)).toBe(true)
    docsFileRenamed(wc as never, b, renamed)
    noteDocumentRenamed(b, renamed)
    ctx.dirtyRef.current = true
    expect(await save(ctx, false)).toBe(true)
    expect(saved).toEqual([b, renamed])
    expect(readFileSync(a, 'utf8')).toBe('old')
  })
  it('an agent save during a rename keeps the password that moved to the new name', async () => {
    const { path, wc } = openDoc()
    const body = await buildBlankDocx()
    await call('docs:set-password', wc, path, 'example-passphrase')
    expect((await call('docs:save', wc, path, body.slice().buffer)).ok).toBe(true)
    docsFileRenamed(wc as never, path, join(dir, 'Renamed.docx'))
    const target = join(dir, 'Copy.docx')
    authorizeMcpDocWrite(wc.id, target)
    // the renderer sent this before it heard of the rename
    expect((await call('docs:save-to', wc, target, body.slice().buffer, false, path)).ok).toBe(true)
    expect(isEncryptedDocx(readFileSync(target))).toBe(true)
  })
  it('exclusive saves to the same explicit name never replace the winner', async () => {
    const path = join(dir, 'Export.docx')
    const writers = [fakeWc(), fakeWc()]
    for (const wc of writers) authorizeMcpDocWrite(wc.id, path)
    const results = await Promise.all(
      writers.map((wc, i) => call('docs:save-to', wc, path, bytes('Draft ' + i), false)),
    )
    const winner = results.findIndex((r) => r.ok)
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(readFileSync(path, 'utf8')).toBe('Draft ' + winner)
  })
  it('gives simultaneous first saves different files and preserves both documents on reopen', async () => {
    const first = fakeWc()
    const second = fakeWc()
    const documents = await Promise.all(
      ['Alpha', 'Beta'].map(async (title) => {
        const zip = await JSZip.loadAsync(await buildBlankDocx())
        const xml = await zip.file('word/document.xml')!.async('string')
        zip.file(
          'word/document.xml',
          xml.replace('<w:body>', `<w:body><w:p><w:r><w:t>${title}</w:t></w:r></w:p>`),
        )
        return zip.generateAsync({ type: 'arraybuffer' })
      }),
    )
    const saved = await Promise.all(
      [first, second].map(
        (wc, i) =>
          call('docs:save-new', wc, 'Report.docx', documents[i]) as Promise<{
            ok: boolean
            path: string
          }>,
      ),
    )
    expect(saved.every((r) => r.ok)).toBe(true)
    expect(new Set(saved.map((r) => r.path)).size).toBe(2)
    for (const [i, result] of saved.entries()) {
      const fresh = fakeWc()
      queueDocsForView(fresh as never, result.path)
      const reopened = (await call('docs:consume-pending-open', fresh)) as unknown as {
        dataUrl: string
      }
      const zip = await JSZip.loadAsync(takeHandoff(reopened.dataUrl)!)
      expect(await zip.file('word/document.xml')!.async('string')).toContain(
        i === 0 ? 'Alpha' : 'Beta',
      )
    }
  })
  it('discards an unopened tab’s queued path, blank flag and preset on detach', async () => {
    const wc = fakeWc()
    const file = join(dir, 'Queued.docx')
    writeFileSync(file, await buildBlankDocx())
    queueDocsForView(wc as never, file)
    markDocsNewBlank(wc.id)
    queueDocsAiPreset(wc.id, { text: 'Prepare the outline' })
    teardownDocsRenderer(wc as never)
    expect(await call('docs:consume-new-blank', wc)).toBe(false)
    expect(await call('docs:consume-ai-preset', wc)).toBeNull()
    expect(await call('docs:consume-pending-open', wc)).toBeNull()
  })
  it('saves a DOTX copy through the actual template handler without a user-save notification or source rewrite', async () => {
    const { path, wc } = openDoc()
    bound.add(path)
    readOnly.add(path)
    const original = readFileSync(path)
    const target = join(dir, 'Letter.dotx')
    vi.mocked(webContents.fromId).mockReturnValue(wc as never)
    try {
      showSaveDialog.mockResolvedValue({ canceled: false, filePath: target })
      const body = await buildBlankDocx()
      expect(
        (await call('docs:save-template', wc, 'Letter.docx', body.slice().buffer, path)).ok,
      ).toBe(true)
      const zip = await JSZip.loadAsync(readFileSync(target))
      expect(await zip.file('[Content_Types].xml')!.async('string')).toContain(
        'wordprocessingml.template.main+xml',
      )
      expect(readFileSync(path)).toEqual(original)
      expect(hook).not.toHaveBeenCalled()
    } finally {
      vi.mocked(webContents.fromId).mockReturnValue(undefined as never)
    }
  })
  it('template copy export refuses a locked source before its save dialog', async () => {
    const { path, wc } = openDoc()
    bound.add(path)
    locked.add(path)
    vi.mocked(webContents.fromId).mockReturnValue(wc as never)
    try {
      const body = await buildBlankDocx()
      expect(
        (await call('docs:save-template', wc, 'Letter.docx', body.slice().buffer, path)).ok,
      ).toBe(false)
      expect(showSaveDialog).not.toHaveBeenCalled()
    } finally {
      vi.mocked(webContents.fromId).mockReturnValue(undefined as never)
    }
  })
  it('template copy export refuses a source revoked while the chooser was open', async () => {
    const { path, wc } = openDoc()
    bound.add(path)
    const target = join(dir, 'Letter.dotx')
    vi.mocked(webContents.fromId).mockReturnValue(wc as never)
    try {
      showSaveDialog.mockImplementation(async () => {
        locked.add(path)
        return { canceled: false, filePath: target }
      })
      const body = await buildBlankDocx()
      expect(
        (await call('docs:save-template', wc, 'Letter.docx', body.slice().buffer, path)).ok,
      ).toBe(false)
      expect(existsSync(target)).toBe(false)
    } finally {
      vi.mocked(webContents.fromId).mockReturnValue(undefined as never)
    }
  })
  it('template copy export refuses a view-only destination without altering its bytes', async () => {
    const { path, wc } = openDoc()
    const target = join(dir, 'Existing.dotx')
    writeFileSync(target, 'Existing template')
    bound.add(target)
    readOnly.add(target)
    vi.mocked(webContents.fromId).mockReturnValue(wc as never)
    try {
      showSaveDialog.mockResolvedValue({ canceled: false, filePath: target })
      const body = await buildBlankDocx()
      expect(
        (await call('docs:save-template', wc, 'Letter.docx', body.slice().buffer, path)).ok,
      ).toBe(false)
      expect(readFileSync(target, 'utf8')).toBe('Existing template')
      expect(hook).not.toHaveBeenCalled()
    } finally {
      vi.mocked(webContents.fromId).mockReturnValue(undefined as never)
    }
  })
  beforeEach(() => {
    setUiLang('en')
    dir = mkdtempSync(join(tmpdir(), 'docs-uniwork-'))
    userData.dir = dir
    writeHooks.duringWrite = null
    registerDocsIpc()
    hook.mockReset()
    bound.clear()
    readOnly.clear()
    locked.clear()
    showSaveDialog.mockReset()
    setDocsUserSaveHook(hook)
    setUniworkDocumentPolicy({
      isBound: (p) => bound.has(p),
      isReadOnly: (p) => readOnly.has(p),
      isLocked: (p) => locked.has(p),
    })
  })
  afterEach(() => {
    setUniworkDocumentPolicy(null)
    setDocsUserSaveHook(null)
    rmSync(dir, { recursive: true, force: true })
  })

  it('docs:save writes the save an account change asked for, tells the shell of it, and no other', async () => {
    const { path, wc } = openDoc()
    const captureSaved = vi.fn()
    let asked = true
    setUniworkDocumentPolicy({
      isBound: () => true,
      // the next account is live
      isReadOnly: () => true,
      captureReadOnly: () => false,
      consumeCapture: () => asked && !(asked = false),
      captureSaved,
    })
    expect((await call('docs:save', wc, path, bytes('autosave'), true)).ok).toBe(false)
    expect(captureSaved).not.toHaveBeenCalled()
    expect((await call('docs:save', wc, path, bytes('the last one'))).ok).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('the last one')
    expect(captureSaved).toHaveBeenCalledExactlyOnceWith(path, false)
    expect((await call('docs:save', wc, path, bytes('one more'))).ok).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe('the last one')
    expect(hook).not.toHaveBeenCalled()
  })

  it('docs:save says that the file is behind when a password set meanwhile is not in that save', async () => {
    const { path, wc } = openDoc()
    const captureSaved = vi.fn()
    setUniworkDocumentPolicy({
      isBound: () => true,
      isReadOnly: () => true,
      captureReadOnly: () => false,
      consumeCapture: () => true,
      captureSaved,
    })
    writeHooks.duringWrite = () => void call('docs:set-password', wc, path, 'example-passphrase')
    expect((await call('docs:save', wc, path, bytes('the last one'))).ok).toBe(true)
    expect(captureSaved).toHaveBeenCalledExactlyOnceWith(path, true)
  })

  it('docs:save fires the hook once for an explicit Save and never for autosave', async () => {
    const { path, wc } = openDoc()
    bound.add(path)
    expect((await call('docs:save', wc, path, bytes('one'))).ok).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('one')
    expect(hook).toHaveBeenCalledTimes(1)
    expect(hook).toHaveBeenCalledWith(path)
    // autosave onto a bound copy is refused: nothing written, nothing reported
    expect((await call('docs:save', wc, path, bytes('two'), true)).ok).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe('one')
    expect(hook).toHaveBeenCalledTimes(1)
  })

  it('the sign-out flush writes the working copy without reporting a user save', async () => {
    const { path, wc } = openDoc()
    bound.add(path)
    // as the shell arms it: one shot, consumed by the save it was armed for
    let armed = false
    setUniworkDocumentPolicy({
      isBound: (p) => bound.has(p),
      isReadOnly: () => false,
      consumeCapture: () => {
        const was = armed
        armed = false
        return was
      },
    })
    armed = true
    expect((await call('docs:save', wc, path, bytes('flushed'))).ok).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('flushed')
    expect(hook).not.toHaveBeenCalled()

    armed = true
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: path })
    expect((await call('docs:save-as', wc, 'report.docx', bytes('again'), path)).ok).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('again')
    expect(hook).not.toHaveBeenCalled()

    expect((await call('docs:save', wc, path, bytes('mine'))).ok).toBe(true)
    expect(hook).toHaveBeenCalledTimes(1)
  })

  it('UWNM-BE-R4-1: a Save onto a file the shell rewrote is not asked as a change by another program once docs forgot its state', async () => {
    const prompt = vi.mocked(dialog.showMessageBox)
    prompt.mockReset()
    // the person's Cancel on "changed by another program": nothing is written
    prompt.mockResolvedValue({ response: 1, checkboxChecked: false } as never)
    const { path, wc } = openDoc()
    bound.add(path)
    expect((await call('docs:save', wc, path, bytes('the person'))).ok).toBe(true)
    // the shell puts other bytes on disk behind docs' back (a reload's undo)
    writeFileSync(path, 'the restored base')
    expect(await call('docs:save', wc, path, bytes('the person'))).toMatchObject({
      ok: false,
      reason: 'external-modified',
    })
    expect(readFileSync(path, 'utf8')).toBe('the restored base')
    expect(hook).toHaveBeenCalledTimes(1)

    prompt.mockClear()
    forgetDocsDiskState(path)
    expect((await call('docs:save', wc, path, bytes('the person'))).ok).toBe(true)
    expect(prompt).not.toHaveBeenCalled()
    expect(readFileSync(path, 'utf8')).toBe('the person')
    expect(hook).toHaveBeenCalledTimes(2)
    // the write recorded its state again: another program's later edit is still caught
    writeFileSync(path, 'another program wrote this')
    expect((await call('docs:save', wc, path, bytes('the person'))).ok).toBe(false)
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(readFileSync(path, 'utf8')).toBe('another program wrote this')
    prompt.mockReset()
  })

  it('docs:save refuses a view-only copy', async () => {
    const { path, wc } = openDoc()
    bound.add(path)
    readOnly.add(path)
    expect((await call('docs:save', wc, path, bytes('x'))).ok).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe('old')
    expect(hook).not.toHaveBeenCalled()
  })

  it('docs:save-as onto another file is a plain copy: no hook', async () => {
    const { path, wc } = openDoc()
    bound.add(path)
    const copy = join(dir, 'copy.docx')
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: copy })
    expect((await call('docs:save-as', wc, 'report.docx', bytes('copy'), path)).ok).toBe(true)
    expect(readFileSync(copy, 'utf8')).toBe('copy')
    expect(hook).not.toHaveBeenCalled()
  })

  it('docs:save-as of a bound copy starts from the file name, not the hidden working-copy folder', async () => {
    const { path, wc } = openDoc()
    showSaveDialog.mockResolvedValue({ canceled: true })
    await call('docs:save-as', wc, 'report.docx', bytes('x'), path)
    expect(showSaveDialog.mock.calls.at(-1)?.at(-1)).toMatchObject({ defaultPath: path })
    bound.add(path)
    await call('docs:save-as', wc, 'report.docx', bytes('x'), path)
    const options = showSaveDialog.mock.calls.at(-1)?.at(-1) as { defaultPath: string }
    expect(options.defaultPath.endsWith('report.docx')).toBe(true)
    expect(options.defaultPath.startsWith(dir)).toBe(false)
  })

  it('docs:save-as onto the open file itself is an explicit Save and fires once', async () => {
    const { path, wc } = openDoc()
    bound.add(path)
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: path })
    expect((await call('docs:save-as', wc, 'report.docx', bytes('again'), path)).ok).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('again')
    expect(hook).toHaveBeenCalledTimes(1)
    expect(hook).toHaveBeenCalledWith(path)
  })

  it('docs:save-as onto a view-only copy is refused', async () => {
    const { path, wc } = openDoc()
    bound.add(path)
    readOnly.add(path)
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: path })
    expect((await call('docs:save-as', wc, 'report.docx', bytes('again'), path)).ok).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe('old')
    expect(hook).not.toHaveBeenCalled()
  })

  it('docs:save-to (agent save) never reports a user save and never lands on a view-only copy', async () => {
    const { path, wc } = openDoc()
    bound.add(path)
    expect((await call('docs:save-to', wc, path, bytes('agent'), true)).ok).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('agent')
    expect(hook).not.toHaveBeenCalled()
    readOnly.add(path)
    expect((await call('docs:save-to', wc, path, bytes('nope'), true)).ok).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe('agent')
  })

  // A86 (UNI-1362): the docs half of the stale-recovery race, exercised through
  // the real handler rather than the removed test-only epoch counter.
  it('docs:write-recovery undoes a copy the shell swept while the write was in flight', async () => {
    const { path, wc } = openDoc()
    // the sweep runs while the recovery write is mid-flight
    writeHooks.duringWrite = () => clearRecoveryCopy(path)
    expect(await call('docs:write-recovery', wc, path, bytes('dirty'))).toEqual({ ok: false })
    expect(existsSync(join(dir, 'docs-autosave'))).toBe(true)
    expect(readdirSync(join(dir, 'docs-autosave'))).toEqual([])
  })

  it('closing a tab keeps the recovery copy only when its renderer crashed', async () => {
    const copies = () => readdirSync(join(dir, 'docs-autosave'))
    const closed = openDoc('closed.docx')
    await call('docs:write-recovery', closed.wc, closed.path, bytes('discarded'))
    teardownDocsRenderer(closed.wc as never)
    expect(copies()).toEqual([])

    const crashed = openDoc('crashed.docx')
    await call('docs:write-recovery', crashed.wc, crashed.path, bytes('dirty'))
    teardownDocsRenderer({ ...crashed.wc, isCrashed: () => true } as never)
    expect(copies()).toHaveLength(1)
  })

  it('docs:write-recovery keeps a copy nothing raced, and refuses an unauthorized sender', async () => {
    const { path, wc } = openDoc()
    expect(await call('docs:write-recovery', wc, path, bytes('dirty'))).toEqual({ ok: true })
    expect(readdirSync(join(dir, 'docs-autosave'))).toHaveLength(1)
    // a renderer that never opened the document writes no recovery copy
    const stranger = fakeWc()
    expect(await call('docs:write-recovery', stranger, path, bytes('other'))).toEqual({ ok: false })
    expect(readdirSync(join(dir, 'docs-autosave'))).toHaveLength(1)
  })
})

describe('docs:comment-author (G8-02, BE-7)', () => {
  const BOUND = 'C:/u/uniwork-documents/dep/acc/doc1/Plan.docx'
  let signedIn: string | null = null
  beforeEach(() => {
    registerDocsIpc()
    signedIn = 'Nguyễn An'
    // the shell's resolver: bound + signed in = the display name, else "User"
    setUniworkDocumentPolicy({
      isBound: (p) => p === BOUND,
      isReadOnly: () => false,
      commentAuthor: (p) => (p === BOUND && signedIn ? signedIn : 'User'),
    })
  })
  afterEach(() => setUniworkDocumentPolicy(null))

  const author = (path: unknown) =>
    Promise.resolve(handlers.get('docs:comment-author')!({ sender: fakeWc() }, path))

  it('answers the display name for a bound document and "User" for anything else', async () => {
    expect(await author(BOUND)).toBe('Nguyễn An')
    expect(await author('C:/Users/me/notes.docx')).toBe('User')
    expect(await author(null)).toBe('User')
    expect(await author(42)).toBe('User')
  })

  it('follows the account live: after sign-out / session expiry the same path answers "User"', async () => {
    expect(await author(BOUND)).toBe('Nguyễn An')
    signedIn = null
    expect(await author(BOUND)).toBe('User')
  })

  it('without a shell policy (standalone app) the answer is "User"', async () => {
    setUniworkDocumentPolicy(null)
    expect(await author(BOUND)).toBe('User')
  })
})
