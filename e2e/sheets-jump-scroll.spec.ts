import { test, expect } from '@playwright/test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { PNG } from 'pngjs'
import { connectionWorkbook } from '../packages/xlsx-gateway/tests/fixtures/connection-workbook'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'

// the preload exposes window.__genofficeDebug only under this env var; the
// spec needs it to read Univer's visible range through the Facade
process.env.GENOFFICE_DEBUG_HOOKS = '1'

/**
 * Regression for "Ctrl+Shift+Down extends the selection but the viewport
 * stays put" (user report): the reveal on SetSelectionsOperation
 * scrolls to the anchor cell, which never moves while extending, so the
 * grid never followed the selection off-screen. The jump-nav override must
 * scroll the moving edge into view — and back when the selection shrinks.
 */

interface GridState {
  visible: { startRow: number; endRow: number }
  selection: { startRow: number; endRow: number }
}

async function gridState(sheets: Page): Promise<GridState> {
  return sheets.evaluate(() => {
    const debug = (window as unknown as Record<string, unknown>).__genofficeDebug as {
      univerAPI: {
        getActiveWorkbook(): {
          getActiveRange(): { getRange(): { startRow: number; endRow: number } } | null
          getActiveSheet(): { getVisibleRange(): { startRow: number; endRow: number } | undefined }
        }
      }
    }
    const workbook = debug.univerAPI.getActiveWorkbook()
    // no range until the grid has drawn once
    const visible = workbook.getActiveSheet().getVisibleRange() ?? { startRow: -1, endRow: -1 }
    const selection = workbook.getActiveRange()?.getRange() ?? { startRow: -1, endRow: -1 }
    return {
      visible: { startRow: visible.startRow, endRow: visible.endRow },
      selection: { startRow: selection.startRow, endRow: selection.endRow },
    }
  })
}

test.describe('sheets: ctrl+shift+arrow scroll follow', () => {
  test('a tall sheet keeps its first row in view until the scrollbar thumb is released', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sheets-scroll-'))
    try {
      const zip = await JSZip.loadAsync(await connectionWorkbook())
      const part = 'xl/worksheets/sheet1.xml'
      zip.file(
        part,
        (await zip.file(part)!.async('string')).replace(
          '</sheetData>',
          '<row r="650000"><c r="A650000"><v>1</v></c></row></sheetData>',
        ),
      )
      const path = join(dir, 'Tall.xlsx')
      await writeFile(path, await zip.generateAsync({ type: 'nodebuffer' }))
      const opened = await launchShell({
        onboardingSeen: true,
        videoDir: 'sheets-tall-scroll',
        openFile: path,
      })
      try {
        const page = await waitForPageWithUrl(opened.app, '://sheets/')
        await page.waitForFunction(() =>
          Boolean((window as unknown as Record<string, unknown>).__genofficeDebug),
        )
        await expect.poll(async () => (await gridState(page)).visible.startRow).toBe(0)
        const canvas = page.locator('canvas').filter({ visible: true })
        const box = await canvas.evaluateAll((els) => {
          const r = els
            .map((el) => el.getBoundingClientRect())
            .sort((a, b) => b.width * b.height - a.width * a.height)[0]!
          return { x: r.right - 5, y: r.top + 33, height: r.height, left: r.left, top: r.top }
        })
        await page.mouse.move(box.x, box.y)
        await page.mouse.down()
        await page.mouse.move(box.x, box.y + box.height * 0.8, { steps: 12 })
        expect((await gridState(page)).visible.startRow).toBe(0)
        await page.mouse.up()
        await expect
          .poll(async () => (await gridState(page)).visible.startRow)
          .toBeGreaterThan(450_000)
        // At this distance a canvas float can lose the half-pixel offset.
        // A strip inside an empty column must still show separate gridlines.
        const clip = {
          x: Math.round(box.left + 115),
          y: Math.round(box.top + 85),
          width: 30,
          height: 160,
        }
        await expect
          .poll(async () => {
            const bitmap = PNG.sync.read(await page.screenshot({ clip, scale: 'css' }))
            const colors = Array.from({ length: bitmap.height }, (_, y) => {
              let light = 0
              for (let x = 0; x < bitmap.width; x++)
                light += bitmap.data[(y * bitmap.width + x) * 4]!
              return light / bitmap.width
            })
            const background = [...colors].sort((a, b) => a - b)[Math.floor(colors.length / 2)]!
            return colors.filter(
              (v, i) =>
                Math.abs(v - background) > 8 &&
                (i === 0 || Math.abs(colors[i - 1]! - background) <= 8),
            ).length
          })
          .toBeGreaterThanOrEqual(4)
      } finally {
        await closeAndSaveVideo(opened, 'sheets-tall-scroll')
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('extending the selection to the sheet edge scrolls the moving edge into view', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'genoffice-jump-scroll-'))
    const launched = await launchShell({ onboardingSeen: true, videoDir: 'sheets-jump-scroll' })
    try {
      const { app, page } = launched
      await app.evaluate(({ app: electronApp }, dir) => {
        electronApp.setPath('documents', dir)
      }, scratch)

      await expect(page.locator('.quick-card').nth(1)).toContainText('AI Sheets')
      await page.locator('.quick-card').nth(1).click()

      const sheets = await waitForPageWithUrl(app, '://sheets/')
      await sheets.waitForFunction(() => document.body.textContent?.includes('Sheet1'), null, {
        timeout: 30_000,
      })
      await sheets.waitForTimeout(1_500)

      const grid = await sheets.evaluate(() => {
        for (const canvas of document.querySelectorAll('canvas')) {
          const rect = canvas.getBoundingClientRect()
          if (rect.width > 500 && rect.height > 300) return { x: rect.x, y: rect.y }
        }
        return null
      })
      if (!grid) throw new Error('worksheet canvas not found')

      // a lone entry in A1: Ctrl+Shift+Down extends all the way to the last
      // row. Set the value through the Facade — typing it opens the cell
      // editor, whose hidden focus swallows the arrow shortcut afterwards.
      await sheets.evaluate(async () => {
        const debug = (window as unknown as Record<string, unknown>).__genofficeDebug as {
          univerAPI: {
            getActiveWorkbook(): {
              getActiveSheet(): {
                getRange(row: number, column: number): { setValue(v: number): Promise<unknown> }
              }
            }
          }
        }
        await debug.univerAPI.getActiveWorkbook().getActiveSheet().getRange(0, 0).setValue(42)
      })
      await sheets.mouse.click(grid.x + 46 + 43, grid.y + 24 + 12)
      await expect(sheets.locator('[data-u-comp="defined-name"] input')).toHaveValue('A1')
      const before = await gridState(sheets)
      expect(before.visible.startRow).toBe(0)
      expect(before.selection).toEqual({ startRow: 0, endRow: 0 })

      await sheets.keyboard.press('Control+Shift+ArrowDown')
      // the selection extends to the last row and the viewport follows the
      // moving bottom edge off the first screen
      await expect(async () => {
        const after = await gridState(sheets)
        expect(after.selection.startRow).toBe(0)
        expect(after.selection.endRow).toBeGreaterThan(before.visible.endRow)
        expect(after.visible.startRow).toBeGreaterThan(before.visible.endRow)
      }).toPass({ timeout: 10_000 })

      // shrinking back to the anchor must scroll the viewport back up
      await sheets.keyboard.press('Control+Shift+ArrowUp')
      await expect(async () => {
        const back = await gridState(sheets)
        expect(back.selection).toEqual({ startRow: 0, endRow: 0 })
        expect(back.visible.startRow).toBe(0)
      }).toPass({ timeout: 10_000 })
    } finally {
      await closeAndSaveVideo(launched, 'sheets-jump-scroll')
    }
  })
})
