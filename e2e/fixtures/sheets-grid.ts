import type { Page } from '@playwright/test'

export async function readSheetCell(sheets: Page, reference: string): Promise<unknown> {
  return sheets.evaluate((a1) => {
    const debug = (window as unknown as Record<string, unknown>).__genofficeDebug as {
      univerAPI: {
        getActiveWorkbook(): {
          getActiveSheet(): { getRange(a: string): { getValue(): unknown } } | null
        } | null
      }
    }
    const workbook = debug.univerAPI.getActiveWorkbook()
    return workbook?.getActiveSheet()?.getRange(a1)?.getValue() ?? null
  }, reference)
}

export async function waitForWorkbook(page: Page): Promise<void> {
  await page.waitForFunction(() => document.body.textContent?.includes('Sheet1'), null, {
    timeout: 30_000,
  })
  await page.waitForTimeout(1_500)
}
