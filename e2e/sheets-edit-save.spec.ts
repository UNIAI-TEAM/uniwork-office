import { test, expect } from '@playwright/test'
import { execSync } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import JSZip from 'jszip'
import {
  decryptOoxml,
  encryptOoxml,
  isEncryptedOoxml,
} from '../packages/electron-utils/src/ooxml-encryption'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl, screenshotPath } from './helpers'

const FIXTURE = resolve(__dirname, '../apps/sheets/fixtures/generated/compatibility-basic.xlsx')

/** cell values live on canvas, so reading them back goes through the system clipboard */
const canReadClipboard = process.platform === 'darwin'

async function waitForWorkbook(page: Page): Promise<void> {
  // the sheet tab strip is DOM; the fixture's only sheet is "Sheet1"
  await page.waitForFunction(() => document.body.textContent?.includes('Sheet1'), null, {
    timeout: 30_000,
  })
  // let the first viewport range stream in before dispatching mouse events
  await page.waitForTimeout(1_500)
}

/** center of cell A1: right of the ~46px row header, below the ~24px column header */
async function cellA1(page: Page): Promise<{ x: number; y: number }> {
  const grid = await page.evaluate(() => {
    for (const canvas of document.querySelectorAll('canvas')) {
      const rect = canvas.getBoundingClientRect()
      if (rect.width > 500 && rect.height > 300) return { x: rect.x, y: rect.y }
    }
    return null
  })
  if (!grid) throw new Error('worksheet canvas not found')
  return { x: grid.x + 46 + 43, y: grid.y + 24 + 12 }
}

test('a local ODS opens without LibreOffice and saves edits only to an XLSX copy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uniwork-ods-save-'))
  const input = join(dir, 'source.ods')
  const output = join(dir, 'source.xlsx')
  const source = await readFile(
    resolve(
      __dirname,
      '../apps/sheets/native/xlsx-engine/tests/fixtures/cross-sheet-references.ods',
    ),
  )
  await writeFile(input, source)
  const opened = await launchShell({
    onboardingSeen: true,
    videoDir: 'sheets-ods',
    env: { GENOFFICE_LO_DIR: '' },
  })
  try {
    await opened.app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
      dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
    }, output)
    await opened.page.evaluate(
      (path) =>
        (
          window as unknown as { aiOffice: { openPath(p: string): Promise<void> } }
        ).aiOffice.openPath(path),
      input,
    )
    const sheets = await waitForPageWithUrl(opened.app, '://sheets/')
    await expect(sheets.getByText('My Sheet', { exact: true }).first()).toBeVisible()
    const cell = await cellA1(sheets)
    await sheets.mouse.click(cell.x, cell.y)
    await expect(sheets.locator('[data-u-comp="defined-name"] input')).toHaveValue('A1')
    await sheets.keyboard.type('4321')
    await sheets.keyboard.press('Enter')
    await opened.app.evaluate(({ webContents }) =>
      webContents
        .getAllWebContents()
        .find((w) => w.getURL().includes('://sheets/'))!
        .send('menu:action', 'save'),
    )
    await expect(async () => {
      const zip = await JSZip.loadAsync(await readFile(output))
      const xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string')
      expect(xml).toMatch(/<c [^>]*r="A1"[^>]*><v>4321<\/v>/)
      expect(xml).toContain('Other!A1*2')
    }).toPass({ timeout: 15000 })
    expect(await readFile(input)).toEqual(source)
  } finally {
    await closeAndSaveVideo(opened, 'sheets-ods')
    await rm(dir, { recursive: true, force: true })
  }
})

async function copyActiveCell(page: Page): Promise<string> {
  await page.keyboard.press('Meta+c')
  await page.waitForTimeout(500)
  return execSync('pbpaste').toString()
}

function sheetXml(workbookPath: string): string {
  return execSync(`unzip -p "${workbookPath}" xl/worksheets/sheet1.xml`).toString()
}

test.describe('sheets: edit and save an external workbook', () => {
  test('a local encrypted workbook keeps its edits when the password changes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sheets-password-'))
    const path = join(dir, 'budget.xlsx')
    const original = 'fixture-original',
      replacement = 'fixture-replacement'
    await writeFile(path, encryptOoxml(await readFile(FIXTURE), original))
    const opened = await launchShell({
      onboardingSeen: true,
      videoDir: 'sheets-password',
      openFile: path,
    })
    try {
      const page = await waitForPageWithUrl(opened.app, '://sheets/')
      const unlock = page.getByRole('dialog', { name: 'Open password-protected workbook' })
      const pass = unlock.getByLabel('Password', { exact: true })
      await pass.fill('incorrect-fixture-password')
      await pass.press('Enter')
      await expect(unlock.getByRole('alert')).toContainText('incorrect')
      await pass.fill(original)
      await pass.press('Enter')
      await waitForWorkbook(page)
      const point = await cellA1(page)
      await page.mouse.click(point.x, point.y)
      await page.keyboard.type('Encrypted edit')
      await page.keyboard.press('Enter')
      await page.getByRole('button', { name: 'Review', exact: true }).click()
      await page.getByRole('button', { name: /Change Password/i }).click()
      const change = page.getByRole('dialog', { name: 'Change workbook password' })
      await change.locator('input').nth(0).fill(replacement)
      await change.locator('input').nth(1).fill(replacement)
      await change.getByRole('button', { name: 'Update Password' }).click()
      await expect(change).toHaveCount(0)
      const encrypted = await readFile(path)
      expect(isEncryptedOoxml(encrypted)).toBe(true)
      await expect(decryptOoxml(encrypted, original)).rejects.toMatchObject({
        reason: 'wrong-password',
      })
      const zip = await JSZip.loadAsync(await decryptOoxml(encrypted, replacement))
      expect(await zip.file('xl/worksheets/sheet1.xml')!.async('string')).toContain(
        'Encrypted edit',
      )
    } finally {
      await closeAndSaveVideo(opened, 'sheets-password')
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('a local comment stays open with its text after Save reopens the workbook', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'sheets-comment-save-'))
    const workbook = join(scratch, 'comments.xlsx')
    await copyFile(FIXTURE, workbook)
    const opened = await launchShell({
      onboardingSeen: true,
      openFile: workbook,
      videoDir: 'sheets-comment-save',
      env: { GENOFFICE_DEBUG_HOOKS: '1' },
    })
    try {
      const page = await waitForPageWithUrl(opened.app, '://sheets/')
      await waitForWorkbook(page)
      const prev = await page.evaluateHandle(
        () => (window as unknown as Record<string, unknown>).__genofficeDebug,
      )
      await page.getByRole('button', { name: 'Review', exact: true }).click()
      await page
        .getByRole('button', { name: /New Comment/i })
        .first()
        .click()
      const pane = page.locator('.threaded-comments-pane')
      await pane.locator('textarea').fill('Check the invoice total.')
      await pane.getByRole('button', { name: 'Post', exact: true }).click()
      await expect(pane.locator('.tc-text')).toHaveText('Check the invoice total.')
      await opened.app.evaluate(({ webContents }) => {
        webContents
          .getAllWebContents()
          .find((w) => w.getURL().includes('://sheets/'))!
          .send('menu:action', 'save')
      })
      // The renderer installs a fresh debug object for each workbook session.
      await page.waitForFunction(
        (before) => (window as unknown as Record<string, unknown>).__genofficeDebug !== before,
        prev,
      )
      await expect(pane.locator('.tc-text')).toHaveText('Check the invoice total.')
    } finally {
      await closeAndSaveVideo(opened, 'sheets-comment-save')
      await rm(scratch, { recursive: true, force: true })
    }
  })

  test('cell edit round-trips through save and reopen', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'genoffice-sheets-e2e-'))
    const workbook = join(scratch, 'edit-save.xlsx')
    await copyFile(FIXTURE, workbook)

    // ── session 1: open, edit A1, save ──
    const first = await launchShell({
      onboardingSeen: true,
      videoDir: 'sheets-edit-save',
      openFile: workbook,
    })
    try {
      const sheets = await waitForPageWithUrl(first.app, '://sheets/')
      await waitForWorkbook(sheets)

      const a1 = await cellA1(sheets)
      await sheets.mouse.click(a1.x, a1.y)
      await expect(sheets.locator('[data-u-comp="defined-name"] input')).toHaveValue('A1')

      await sheets.keyboard.type('Hello', { delay: 50 })
      await sheets.keyboard.press('Enter')

      if (canReadClipboard) {
        await sheets.mouse.click(a1.x, a1.y)
        expect(await copyActiveCell(sheets)).toBe('Hello')
      }
      await sheets.screenshot({ path: screenshotPath('sheets-edited') })

      // File > Save, routed to the sheets view the same way the app menu does it
      await first.app.evaluate(({ webContents }) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('://sheets/'))
        wc?.send('menu:action', 'save')
      })
      await expect(() => {
        expect(sheetXml(workbook)).toContain('Hello')
      }).toPass({ timeout: 15_000 })
      // surgical save: the untouched sibling cell survives byte-identical
      expect(sheetXml(workbook)).toContain('<v>10</v>')
    } finally {
      await closeAndSaveVideo(first, 'sheets-edit-save')
    }

    // ── session 2: reopen the saved file, the edited value is really in the grid ──
    const second = await launchShell({
      onboardingSeen: true,
      videoDir: 'sheets-reopen',
      openFile: workbook,
    })
    try {
      const sheets = await waitForPageWithUrl(second.app, '://sheets/')
      await waitForWorkbook(sheets)

      const a1 = await cellA1(sheets)
      await sheets.mouse.click(a1.x, a1.y)
      await expect(sheets.locator('[data-u-comp="defined-name"] input')).toHaveValue('A1')
      if (canReadClipboard) {
        expect(await copyActiveCell(sheets)).toBe('Hello')
      }
      await sheets.screenshot({ path: screenshotPath('sheets-reopened') })
    } finally {
      await closeAndSaveVideo(second, 'sheets-reopen')
    }
  })
})
