import { test, expect } from '@playwright/test'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import JSZip from 'jszip'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl, type LaunchedApp } from './helpers'

const env = { GENOFFICE_DEBUG_HOOKS: '1' }
const SAVE = 0
const DONT_SAVE = 1
const CANCEL = 2

function cellA1(sheets: Page, value?: string): Promise<unknown> {
  return sheets.evaluate((text) => {
    const range = (window as any).__genofficeDebug?.univerAPI
      .getActiveWorkbook()
      ?.getActiveSheet()
      ?.getRange('A1')
    if (text !== undefined) range?.setValue(text)
    return range?.getValue() ?? null
  }, value)
}

async function textOf(path: string): Promise<string> {
  const zip = await JSZip.loadAsync(await readFile(path))
  const parts = ['xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']
  return (await Promise.all(parts.map((part) => zip.file(part)?.async('string') ?? ''))).join('')
}

/** A saved workbook with a later change that is in no file. */
async function changedWorkbook(launched: LaunchedApp): Promise<{ sheets: Page; file: string }> {
  await launched.page.locator('.quick-card').nth(1).click()
  const sheets = await waitForPageWithUrl(launched.app, '://sheets/')
  await expect.poll(() => cellA1(sheets, 'saved work'), { timeout: 30_000 }).toBe('saved work')
  const file = join(await mkdtemp(join(tmpdir(), 'genoffice-quit-e2e-')), 'book.xlsx')
  await launched.app.evaluate(({ dialog, webContents }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('://sheets/'))
    wc?.send('menu:action', 'save')
  }, file)
  await expect(async () => expect(await textOf(file)).toContain('saved work')).toPass({
    timeout: 30_000,
  })
  await expect.poll(() => cellA1(sheets, 'later work'), { timeout: 10_000 }).toBe('later work')
  return { sheets, file }
}

/** Quits as the menu does and answers the question; the result counts the questions. */
async function quitAnd(launched: LaunchedApp, response: number): Promise<() => Promise<number>> {
  const asked = await launched.app.evaluateHandle(({ app, dialog }, answer) => {
    const calls = { count: 0 }
    dialog.showMessageBox = async () => {
      calls.count += 1
      return { response: answer, checkboxChecked: false }
    }
    setTimeout(() => app.quit(), 0)
    return calls
  }, response)
  return () => asked.evaluate((calls) => calls.count)
}

test('sheets: quitting asks about unsaved work; Cancel stays, Save writes the file', async () => {
  test.setTimeout(150_000)
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'sheets-quit', env })
  const child = launched.app.process()
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  let running = true
  void exited.then(() => (running = false))
  try {
    const { sheets, file } = await changedWorkbook(launched)
    // the journal reports the change to the main process a moment later
    await sheets.waitForTimeout(1_000)

    const questions = await quitAnd(launched, CANCEL)
    await expect.poll(questions).toBe(1)
    await sheets.waitForTimeout(1_000)
    expect(running).toBe(true)
    expect(await cellA1(sheets)).toBe('later work')
    expect(await textOf(file)).not.toContain('later work')

    await quitAnd(launched, SAVE)
    await expect.poll(() => running, { timeout: 30_000 }).toBe(false)
    expect(await textOf(file)).toContain('later work')
  } finally {
    if (running) await closeAndSaveVideo(launched, 'sheets-quit')
  }
})

test("sheets: Don't Save on quitting leaves the file alone and keeps no recovery copy", async () => {
  test.setTimeout(150_000)
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'sheets-quit-drop', env })
  const child = launched.app.process()
  let running = true
  child.once('exit', () => (running = false))
  try {
    const { sheets, file } = await changedWorkbook(launched)
    await sheets.waitForTimeout(1_000)
    await quitAnd(launched, DONT_SAVE)
    await expect.poll(() => running, { timeout: 30_000 }).toBe(false)
    expect(await textOf(file)).not.toContain('later work')
    const left = await readdir(join(launched.userDataDir, 'sheets-autosave')).catch(() => [])
    expect(left.filter((name) => name.endsWith('.xlsx'))).toEqual([])
  } finally {
    if (running) await closeAndSaveVideo(launched, 'sheets-quit-drop')
  }
})
