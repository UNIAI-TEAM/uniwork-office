import { test, expect } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'
import type { TabsApi } from '../apps/shell/src/shared/tabs-api'

test('a clean local tab sleeps and reopens its file in the same slot when selected', async () => {
  const path = test.info().outputPath('ordinary.md')
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, '# Stored local note\n')
  const launched = await launchShell({
    openFile: path,
    onboardingSeen: true,
    settings: { lang: 'en', tabSleepEnabled: false },
    env: {
      GENOFFICE_TAB_SLEEP_IDLE_MS: '300',
      GENOFFICE_TAB_SLEEP_SWEEP_MS: '250',
      GENOFFICE_TAB_SLEEP_MAX_LIVE: '1',
    },
    videoDir: 'local-tab-sleep',
  })
  try {
    const shell = await waitForPageWithUrl(launched.app, 'shell/out')
    const editor = await waitForPageWithUrl(launched.app, '://markdown/')
    await expect(editor.locator('.doc-editor h1')).toHaveText('Stored local note')
    const tabs = () =>
      shell.evaluate(() => (window as unknown as { aiOfficeTabs: TabsApi }).aiOfficeTabs.list())
    const id = (await tabs()).find((t) => t.kind === 'markdown')!.id
    await shell.evaluate(() =>
      (window as unknown as { aiOffice: { newDoc: () => Promise<void> } }).aiOffice.newDoc(),
    )
    await expect
      .poll(tabs)
      .toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'docs', active: true })]))
    expect((await tabs()).find((t) => t.id === id)?.dormant).toBeUndefined()
    await shell.evaluate(() =>
      (
        window as unknown as { aiOffice: { setTabSleepEnabled: (v: boolean) => Promise<void> } }
      ).aiOffice.setTabSleepEnabled(true),
    )
    await expect.poll(async () => (await tabs()).find((t) => t.id === id)?.dormant).toBe(true)
    expect(editor.isClosed()).toBe(true)
    await shell.evaluate(
      (id) => (window as unknown as { aiOfficeTabs: TabsApi }).aiOfficeTabs.activate(id),
      id,
    )
    const reopened = await waitForPageWithUrl(launched.app, '://markdown/')
    await expect(reopened.locator('.doc-editor h1')).toHaveText('Stored local note')
    expect((await tabs()).find((t) => t.id === id)).toMatchObject({ active: true, filePath: path })
  } finally {
    await closeAndSaveVideo(launched, 'local-tab-sleep')
  }
})
