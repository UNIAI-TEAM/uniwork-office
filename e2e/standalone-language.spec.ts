import { _electron as electron, expect, test } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

for (const name of ['html', 'markdown', 'pdf'] as const) {
  test(`${name} standalone opens in the requested language and direction`, async () => {
    const appDir = resolve(__dirname, '../apps', name)
    const profile = test.info().outputPath('profile')
    await mkdir(profile, { recursive: true })
    const { ELECTRON_RUN_AS_NODE: _asNode, ...env } = process.env
    const app = await test.step('launch Electron', () =>
      electron.launch({
        executablePath: createRequire(join(appDir, 'package.json'))('electron') as string,
        args: ['--user-data-dir=' + profile, join(appDir, 'out/main/index.js')],
        env: { ...env, GENOFFICE_LANG: 'ar-EG', GENOFFICE_USER_DATA: profile },
      }))
    try {
      const page = await test.step('open the standalone window', () => app.firstWindow())
      await test.step('read the language from the preload bridge', async () => {
        const lang = await page.evaluate((editor) => {
          const api = (window as unknown as Record<string, { getLanguage(): Promise<string> }>)[
            editor + 'Api'
          ]
          return api!.getLanguage()
        }, name)
        expect(lang).toBe('ar')
      })
      await test.step('check the rendered language and direction', async () => {
        await expect(page.locator('html')).toHaveAttribute('lang', 'ar-SA')
        await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      })
    } finally {
      await test.step('close Electron', () => app.close())
    }
  })
}
