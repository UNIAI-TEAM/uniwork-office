/**
 * A PDF export sent in parts writes the user's path once, when the last part
 * arrives: a cancelled or failed job leaves nothing there, and no temporary
 * files behind.
 */
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { PDFDocument } from 'pdf-lib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'

import { exportPdf } from '../src/main/pdf-export'
import type { WorkbookExportPdfRequest } from '../src/shared/desktop-api'

const env = vi.hoisted(() => ({
  print: vi.fn<() => Promise<Buffer>>(),
  save: vi.fn<() => Promise<{ canceled: boolean; filePath?: string }>>(),
  hidden: new Set<number>(),
  /// the print windows' temporary HTML files
  loaded: [] as string[],
}))
vi.mock('@genoffice/electron-utils', () => ({
  isHeadlessMode: () => false,
  isHiddenExport: (id: number) => env.hidden.has(id),
  showSaveDialogWithMemory: env.save,
}))
vi.mock('electron', () => ({
  dialog: {},
  BrowserWindow: class {
    static fromWebContents() {
      return null
    }
    webContents = { printToPDF: env.print }
    async loadFile(path: string) {
      env.loaded.push(path)
    }
    destroy() {}
  },
}))

let dir = ''
let target = ''
let senderId = 0

function sender() {
  senderId += 1
  const state = { destroyed: false }
  const event = {
    sender: { id: senderId, once: () => {}, isDestroyed: () => state.destroyed },
  } as unknown as IpcMainInvokeEvent
  return { event, state }
}

const request = (index: number, count: number): WorkbookExportPdfRequest => ({
  fileName: 'Book.pdf',
  html: '<html></html>',
  landscape: false,
  pageSize: 'A4',
  margins: { top: 0, bottom: 0, left: 0, right: 0 },
  scale: 1,
  part: { id: 'job', index, count },
})

async function onePage(): Promise<Buffer> {
  const document = await PDFDocument.create()
  document.addPage([200, 300])
  return Buffer.from(await document.save())
}

async function expectNoTemporaryFiles(): Promise<void> {
  for (const htmlPath of env.loaded) {
    await expect(readFile(htmlPath)).rejects.toMatchObject({ code: 'ENOENT' })
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pdf-parts-test-'))
  target = join(dir, 'Book.pdf')
  env.loaded.length = 0
  env.hidden.clear()
  env.print.mockReset().mockImplementation(onePage)
  env.save.mockReset().mockResolvedValue({ canceled: false, filePath: target })
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('PDF export in parts (main process)', () => {
  it('asks for the path once and writes the joined PDF when the last part arrives', async () => {
    const { event } = sender()
    await exportPdf(event, request(0, 3))
    await exportPdf(event, request(1, 3))
    expect(await readdir(dir)).toEqual([])
    expect(await exportPdf(event, request(2, 3))).toEqual({ canceled: false, path: target })
    expect(await readdir(dir)).toEqual(['Book.pdf'])
    expect((await PDFDocument.load(await readFile(target))).getPageCount()).toBe(3)
    expect(env.save).toHaveBeenCalledTimes(1)
    await expectNoTemporaryFiles()
  })

  it('writes nothing when a part fails to print, and refuses the parts after it', async () => {
    const { event } = sender()
    await exportPdf(event, request(0, 3))
    env.print.mockRejectedValueOnce(new Error('print failed'))
    await expect(exportPdf(event, request(1, 3))).rejects.toThrow('print failed')
    await expect(exportPdf(event, request(2, 3))).rejects.toThrow('out of order')
    expect(await readdir(dir)).toEqual([])
    await expectNoTemporaryFiles()
  })

  it('writes to the chosen path without asking in a hidden export window', async () => {
    const { event } = sender()
    env.hidden.add(event.sender.id)
    const whole = { ...request(0, 1), part: undefined, outPath: target }
    expect(await exportPdf(event, whole)).toEqual({ canceled: false, path: target })
    expect(env.save).not.toHaveBeenCalled()
    expect(await readdir(dir)).toEqual(['Book.pdf'])
  })

  it('asks a window the user watches, whatever path it sends', async () => {
    env.save.mockResolvedValue({ canceled: true })
    const { event } = sender()
    const whole = { ...request(0, 1), part: undefined, outPath: target }
    expect(await exportPdf(event, whole)).toEqual({ canceled: true })
    expect(env.save).toHaveBeenCalledTimes(1)
    expect(await readdir(dir)).toEqual([])
  })

  it('prints nothing when the save dialog is cancelled', async () => {
    env.save.mockResolvedValue({ canceled: true })
    const { event } = sender()
    expect(await exportPdf(event, request(0, 2))).toEqual({ canceled: true })
    expect(env.print).not.toHaveBeenCalled()
    expect(await readdir(dir)).toEqual([])
  })

  it('drops the job of a window closed while a part printed', async () => {
    const { event, state } = sender()
    await exportPdf(event, request(0, 3))
    env.print.mockImplementationOnce(async () => {
      state.destroyed = true
      return onePage()
    })
    expect(await exportPdf(event, request(1, 3))).toEqual({ canceled: true })
    expect(await readdir(dir)).toEqual([])
    await expectNoTemporaryFiles()
  })
})
