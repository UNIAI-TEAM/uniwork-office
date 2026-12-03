import { _electron as electron, expect, test } from '@playwright/test'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import JSZip from 'jszip'
import { closeAndSaveVideo, launchShell, SHELL_DIR } from './helpers'

type DialogState = {
  answer: { response: number; checkboxChecked: boolean }
  prompts: { message: string; checkboxLabel: string; cancelId: number }[]
}
const label = 'Ask before converting legacy files'

test('legacy import preference: local defaults, cancel, per-format skip, reset and Save As', async () => {
  test.setTimeout(180_000)
  const info = test.info()
  const scratch = info.outputPath('local')
  const userDataDir = info.outputPath('userdata')
  await mkdir(scratch, { recursive: true })
  await mkdir(userDataDir, { recursive: true })
  const settings = {
    onboardingSeen: true,
    lang: 'en',
    defaultSaveDir: scratch,
    autoUpdateCheck: false,
  }
  const extraEnv = {
    GENOFFICE_LO_DIR: join(scratch, 'missing-converter'),
    UNIWORK_BRIDGE_SILENT: '1',
  }
  // An isolated shell build lets parallel lanes keep their shared out/ intact.
  const isolatedMain = process.env.UNIWORK_LEGACY_TEST_MAIN
  let launched
  if (isolatedMain) {
    await writeFile(join(userDataDir, 'app-settings.json'), JSON.stringify(settings))
    const require = createRequire(join(SHELL_DIR, 'package.json'))
    const { ELECTRON_RUN_AS_NODE: _runAsNode, ...hostEnv } = process.env
    const app = await electron.launch({
      executablePath: require('electron') as string,
      args: [isolatedMain],
      env: {
        ...hostEnv,
        ...extraEnv,
        GENOFFICE_USER_DATA: userDataDir,
        GENOFFICE_NO_SPARE_VIEW: '1',
        GENOFFICE_LANG: 'en',
        NODE_PATH: resolve(__dirname, '../node_modules'),
      },
    })
    launched = { app, page: await app.firstWindow(), userDataDir }
  } else {
    launched = await launchShell({
      onboardingSeen: true,
      userDataDir,
      settings,
      videoDir: 'legacy-import-preference',
      env: extraEnv,
    })
  }
  const { app, page } = launched
  try {
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible({
      timeout: 30_000,
    })
    await app.evaluate(({ dialog }) => {
      const state: DialogState = { answer: { response: 1, checkboxChecked: false }, prompts: [] }
      ;(globalThis as unknown as { legacyTest: DialogState }).legacyTest = state
      dialog.showMessageBox = (async (...args: unknown[]) => {
        const options = args[args.length - 1] as {
          message: string
          checkboxLabel?: string
          cancelId: number
        }
        if (options.checkboxLabel) {
          state.prompts.push({
            message: options.message,
            checkboxLabel: options.checkboxLabel,
            cancelId: options.cancelId,
          })
          return state.answer
        }
        return { response: 0, checkboxChecked: false }
      }) as typeof dialog.showMessageBox
    })
    const promptCount = () =>
      app.evaluate(
        () => (globalThis as unknown as { legacyTest: DialogState }).legacyTest.prompts.length,
      )
    const answer = (response: number, checkboxChecked: boolean) =>
      app.evaluate(
        (_electron, next) => {
          ;(globalThis as unknown as { legacyTest: DialogState }).legacyTest.answer = next
        },
        { response, checkboxChecked },
      )
    const openSettings = async () => {
      await page.evaluate(() => window.aiOfficeTabs.activate('home'))
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.locator('.set-nav-item').filter({ hasText: 'General' }).click()
    }
    const sw = page.getByRole('switch', { name: label, exact: true })
    await openSettings()
    await expect(sw).toHaveAttribute('aria-checked', 'false')
    await expect(sw).toBeEnabled()
    await page.keyboard.press('Escape')
    const fixture = resolve(__dirname, '../packages/doc2docx/tests/fixtures/text-basic.doc')
    const input = await readFile(fixture)
    const make = async (name: string) => {
      const path = join(scratch, name)
      await copyFile(fixture, path)
      return path
    }
    const openFile = async (path: string) => {
      await app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
      }, path)
      await page.evaluate(() => window.aiOffice.browse())
    }
    const findTab = (name: string) =>
      page.evaluate(
        async (name) => (await window.aiOfficeTabs.list()).find((t) => t.title.includes(name)),
        name,
      )
    const ordinary = await make('Default.doc')
    await openFile(ordinary)
    await expect.poll(() => findTab('Default')).toBeTruthy()
    expect(await promptCount()).toBe(0)

    await openSettings()
    await sw.click()
    await expect(sw).toHaveAttribute('aria-checked', 'true')
    await page.screenshot({ path: info.outputPath('legacy-settings.png') })
    await page.keyboard.press('Escape')
    const cancelled = await make('Cancelled.doc')
    await answer(1, true)
    await openFile(cancelled)
    await expect.poll(promptCount).toBe(1)
    expect(await findTab('Cancelled')).toBeUndefined()
    expect(
      JSON.parse(await readFile(join(userDataDir, 'app-settings.json'), 'utf8'))
        .legacyImportSkipConfirm,
    ).toEqual({})
    const approved = await make('Approved.doc')
    await answer(0, true)
    const openingApproved = app.waitForEvent('window')
    await openFile(approved)
    const approvedEditor = await openingApproved
    const content = approvedEditor.locator('.ProseMirror[contenteditable=true]').first()
    await expect(content).toContainText('English paragraph with punctuation', { timeout: 45_000 })
    await expect.poll(() => findTab('Approved')).toBeTruthy()
    expect(await promptCount()).toBe(2)
    const approvedTab = (await findTab('Approved'))!
    expect(basename(approvedTab.filePath!)).toBe('Approved.docx')
    expect(approvedTab.filePath).not.toBe(join(scratch, 'Approved.docx'))

    const next = await make('Skipped.doc')
    await openFile(next)
    await expect.poll(() => findTab('Skipped')).toBeTruthy()
    expect(await promptCount()).toBe(2)
    await answer(1, false)
    const odt = join(scratch, 'OtherFormat.odt')
    await copyFile(resolve(__dirname, '../apps/shell/tests/fixtures/odf/native-writer.odt'), odt)
    await openFile(odt)
    await expect.poll(promptCount).toBe(3)
    expect(await findTab('OtherFormat')).toBeUndefined()

    await openSettings()
    await sw.click()
    await expect(sw).toHaveAttribute('aria-checked', 'false')
    await sw.click()
    await expect(sw).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    await openFile(await make('Reset.doc'))
    await expect.poll(promptCount).toBe(4)
    expect(await findTab('Reset')).toBeUndefined()

    // Confirmation never replaces the converted copy's first-save destination dialog.
    await page.evaluate((id) => window.aiOfficeTabs.activate(id), approvedTab.id)
    const destination = join(scratch, 'Saved copy.docx')
    await content.click()
    await approvedEditor.keyboard.type('Verified copy ')
    await app.evaluate(({ dialog }, destination) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination })
    }, destination)
    await approvedEditor.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')
    await expect(async () => {
      const zip = await JSZip.loadAsync(await readFile(destination))
      expect(await zip.file('word/document.xml')!.async('string')).toContain(
        'English paragraph with punctuation',
      )
    }).toPass({ timeout: 30_000 })
    expect(await readFile(ordinary)).toEqual(input)
    expect(await readFile(approved)).toEqual(input)
    expect(await readFile(cancelled)).toEqual(input)
    expect(await promptCount()).toBe(4)
    await page.screenshot({ path: info.outputPath('legacy-save-as.png') })
  } finally {
    await closeAndSaveVideo(launched, 'legacy-import-preference')
  }
})
