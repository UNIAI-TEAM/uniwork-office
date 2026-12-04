import { expect, test } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell } from './helpers'

for (const previousAttempts of [1, 2]) {
  test(`launch after ${previousAttempts} interrupted tab restores`, async () => {
    const testInfo = test.info()
    const profile = testInfo.outputPath('profile')
    await mkdir(profile, { recursive: true })
    const saved = testInfo.outputPath('saved.md')
    const explicit = testInfo.outputPath('explicit.md')
    await writeFile(saved, '# Previously open')
    await writeFile(explicit, '# Open from argv')
    const launched = await launchShell({
      userDataDir: profile,
      onboardingSeen: true,
      videoDir: 'last-session-restore',
      openFile: explicit,
      settings: {
        defaultSaveDir: testInfo.outputDir,
        restoreLastSession: true,
        lastSessionDocuments: [saved],
        lastSessionRestoreAttempts: previousAttempts,
      },
    })
    try {
      const registry = async () =>
        JSON.parse(await readFile(join(profile, 'open-documents.json'), 'utf8'))
      const expected = previousAttempts === 1 ? [saved, explicit].sort() : [explicit]
      await expect.poll(async () => (await registry()).paths).toEqual(expected)
      const settings = async () =>
        JSON.parse(await readFile(join(profile, 'app-settings.json'), 'utf8'))
      await expect
        .poll(async () => (await settings()).lastSessionRestoreAttempts, { timeout: 20_000 })
        .toBeUndefined()
      expect((await settings()).lastSessionDocuments).toEqual(
        previousAttempts === 1 ? [saved] : undefined,
      )
      expect(await readFile(saved, 'utf8')).toBe('# Previously open')
    } finally {
      await closeAndSaveVideo(launched, 'last-session-restore')
    }
  })
}
