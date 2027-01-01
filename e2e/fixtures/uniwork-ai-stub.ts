import type { ElectronApplication, Page } from '@playwright/test'

/**
 * UniWork AI as a signed-in account with the plan sees it, without a server: the two status answers
 * of the main process are replaced, and every window is told. The caller stubs `ai:stream` itself,
 * so no request leaves the app.
 */
export async function offerUniworkAi(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain, webContents }) => {
    const status = {
      state: 'ready',
      signedIn: true,
      enabled: true,
      credits: null,
      accountId: 'e2e-account',
      orgId: 'e2e-org',
      orgName: 'E2E',
    }
    ipcMain.removeHandler('uniwork:cloud-status')
    ipcMain.handle('uniwork:cloud-status', () => status)
    ipcMain.removeHandler('uniwork:ai-flag')
    ipcMain.handle('uniwork:ai-flag', () => true)
    for (const wc of webContents.getAllWebContents()) {
      wc.send('uniwork:cloud-status-changed', status)
      wc.send('uniwork:ai-flag-changed', true)
    }
  })
}

/** the disclosure above the composer, accepted once per document before the first send */
export async function acceptUniworkDisclosure(page: Page): Promise<void> {
  await page.locator('.ai-panel [role="region"] button').first().click()
}
