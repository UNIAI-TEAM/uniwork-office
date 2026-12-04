import { test, expect, type ElectronApplication } from '@playwright/test'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  launchShell,
  openFixtureFromPicker,
  closeAndSaveVideo,
  waitForPageWithUrl,
} from './helpers'

/**
 * One Settings entry, one accelerator (⌘, on macOS, Ctrl+, elsewhere), in
 * every app's menu — and it lands on the Settings view.
 *
 * The macOS application menu is spelled out rather than left as Electron's
 * fixed role:'appMenu' template, so the entry exists on macOS too; the other
 * platforms put it at the bottom of the File menu. Either way the assertion
 * is the same: find the entry, check its accelerator, click it, and see the
 * Settings dialog.
 */

type SettingsReport = {
  found: number
  labels: string[]
  accelerators: string[]
}

const settingsReport = (app: ElectronApplication): Promise<SettingsReport> =>
  app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu()
    if (!menu) return { found: 0, labels: [], accelerators: [] }
    const items = menu.items.flatMap((i) => i.submenu?.items ?? [])
    // matched by the accelerator: the label is localized, the shortcut is not
    const settings = items.filter((i) => i.accelerator === 'CmdOrCtrl+,')
    return {
      found: settings.length,
      labels: settings.map((i) => i.label ?? ''),
      accelerators: settings.map((i) => i.accelerator ?? ''),
    }
  })

const clickSettings = (app: ElectronApplication): Promise<boolean> =>
  app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu()
    if (!menu) return false
    for (const top of menu.items) {
      for (const item of top.submenu?.items ?? []) {
        if (item.accelerator === 'CmdOrCtrl+,' && item.click) {
          item.click()
          return true
        }
      }
    }
    return false
  })

test('Settings keeps the selected pane and its controls reachable at both window sizes', async () => {
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'settings-layout' })
  const { page, app } = launched
  try {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    const general = dialog.locator('.set-nav-item[data-section="general"]')
    const acct = dialog.locator('.set-nav-item[data-section="account"]')
    await general.focus()
    await general.press('Enter')
    for (const width of [1280, 840]) {
      await app.evaluate(
        ({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setSize(w, 760),
        width,
      )
      await expect
        .poll(() =>
          dialog.evaluate((el) => {
            const pane = el.querySelector<HTMLElement>('.set-pane')!
            const active = el.querySelector('.set-nav-item.active')!.getBoundingClientRect()
            const pill = el.querySelector('.set-nav > .set-indicator')!.getBoundingClientRect()
            return (
              pane.scrollWidth <= pane.clientWidth + 1 &&
              Math.abs(active.top - pill.top) < 2 &&
              Math.abs(active.width - pill.width) < 2
            )
          }),
        )
        .toBe(true)
      await expect(
        dialog.getByRole('button', { name: 'Show measurements in units of' }),
      ).toBeVisible()
      await dialog.screenshot({ path: test.info().outputPath('settings-' + width + '.png') })
    }
    await acct.focus()
    await acct.press('Enter')
    await expect(acct).toHaveAttribute('aria-current', 'true')
    await expect(dialog.locator('.set-pane[data-section="account"]')).toBeVisible()
    await dialog.locator('.set-nav-item[data-section="sync"]').click()
    await expect(dialog.locator('.set-pane[data-section="sync"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  } finally {
    await closeAndSaveVideo(launched, 'settings-layout')
  }
})

test('choosing Magyar persists the locale and translates the native menu', async () => {
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'menu-hu' })
  const { app, page } = launched
  try {
    await expect.poll(() => settingsReport(app).then((report) => report.found)).toBeGreaterThan(0)
    expect(await clickSettings(app)).toBe(true)
    const dialog = page.locator('.set-dialog')
    await dialog.getByRole('button', { name: 'General', exact: true }).click()
    await dialog.getByRole('button', { name: 'Language', exact: true }).click()
    await dialog.getByRole('option', { name: 'Magyar' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'hu-HU')
    await expect(dialog.getByRole('button', { name: 'Nyelv', exact: true })).toHaveText(/Magyar/)
    await expect
      .poll(() => settingsReport(app).then((report) => report.labels.join(' ')))
      .toMatch(/Beállítások/)
    expect(
      JSON.parse(await readFile(join(launched.userDataDir, 'app-settings.json'), 'utf8')).language,
    ).toBe('hu')
  } finally {
    await closeAndSaveVideo(launched)
  }
})

test('Home zooms to 90% and 80% without shrinking the native controls reserve', async () => {
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'menu-scale' })
  const { page, app } = launched
  try {
    const strip = page.locator('.tab-bar')
    await expect(strip).toBeVisible()
    const reserve = () =>
      page.locator('.tab-bar-drag-spacer').evaluate((el) => el.getBoundingClientRect().width)
    const initial = await reserve()
    expect(initial).toBeGreaterThan(0)
    for (const [name, scale] of [
      ['Interface Zoom Out', 0.9],
      ['Interface Zoom Out', 0.8],
      ['Reset Interface Zoom', 1],
    ] as const) {
      await app.evaluate(({ Menu }, label) => {
        const item = Menu.getApplicationMenu()
          ?.items.flatMap((m) => m.submenu?.items ?? [])
          .find((m) => m.label === label && m.visible)
        if (!item) throw new Error('Scale menu item missing: ' + label)
        item.click()
      }, name)
      await expect
        .poll(() => strip.evaluate((el) => el.getBoundingClientRect().height))
        .toBeCloseTo(40 * scale, 0)
      expect(Math.abs((await reserve()) - initial)).toBeLessThan(1)
    }
  } finally {
    await closeAndSaveVideo(launched, 'menu-scale')
  }
})

test('the Sheets View menu scales the interface and preserves spreadsheet shortcuts', async () => {
  const launched = await launchShell({
    onboardingSeen: true,
    videoDir: 'sheets-interface-zoom',
    openFile: join(__dirname, '../apps/shell/build/shell-new/blank.xlsx'),
  })
  try {
    const sheet = await waitForPageWithUrl(launched.app, '://sheets/')
    const labels = ['Interface Zoom In', 'Interface Zoom Out', 'Reset Interface Zoom']
    const bindings = () =>
      launched.app.evaluate(({ Menu }, names) => {
        const view = Menu.getApplicationMenu()?.items.find((item) =>
          item.submenu?.items.some((child) => child.id === 'ui-scale-zoom-in'),
        )
        return names.map(
          (name) => view?.submenu?.items.find((item) => item.label === name)?.accelerator ?? '',
        )
      }, labels)
    const invoke = (label: string) =>
      launched.app.evaluate(({ Menu }, name) => {
        const item = Menu.getApplicationMenu()
          ?.items.flatMap((m) => m.submenu?.items ?? [])
          .find((m) => m.label === name)
        if (!item) return false
        item.click()
        return true
      }, label)
    const scale = () =>
      sheet.evaluate(
        () =>
          Number(getComputedStyle(document.documentElement).getPropertyValue('--ui-scale')) || 1,
      )
    await expect.poll(() => invoke(labels[0]!)).toBe(true)
    await expect.poll(scale).toBeGreaterThan(1)
    await expect
      .poll(bindings)
      .toEqual(
        process.platform === 'darwin'
          ? ['Ctrl+Command+=', 'Ctrl+Command+-', 'Ctrl+Command+0']
          : ['', '', ''],
      )
    expect(await invoke(labels[1]!)).toBe(true)
    await expect.poll(scale).toBe(1)
    expect(await invoke(labels[1]!)).toBe(true)
    await expect.poll(scale).toBeLessThan(1)
    expect(await invoke(labels[2]!)).toBe(true)
    await expect.poll(scale).toBe(1)
  } finally {
    await closeAndSaveVideo(launched, 'sheets-interface-zoom')
  }
})

test('every app menu carries a Settings entry that opens the Settings view', async () => {
  test.setTimeout(300_000)
  const dir = await mkdtemp(join(tmpdir(), 'genoffice-settings-'))
  const mdPath = join(dir, 'sample.md')
  await writeFile(mdPath, '# Sample\n\nA markdown note.\n')

  const launched = await launchShell({ onboardingSeen: true, videoDir: 'menu-settings' })
  const { page, app } = launched
  try {
    // the home menu (the menu is installed a moment after the window opens)
    await expect
      .poll(async () => (await settingsReport(app)).found, { timeout: 30_000 })
      .toBeGreaterThan(0)
    const home = await settingsReport(app)
    expect(
      home.accelerators.some((a) => a === 'CmdOrCtrl+,'),
      JSON.stringify(home),
    ).toBe(true)

    // clicking it opens the Settings view
    expect(await clickSettings(app)).toBe(true)
    await expect(page.locator('.set-dialog')).toBeVisible({ timeout: 30_000 })

    // and the same holds in another editor, whose menu is built elsewhere
    await openFixtureFromPicker(launched, mdPath)
    await waitForPageWithUrl(app, '://markdown/')
    await page.waitForTimeout(1500)

    await expect
      .poll(async () => (await settingsReport(app)).found, { timeout: 30_000 })
      .toBeGreaterThan(0)
    const markdown = await settingsReport(app)
    expect(markdown.accelerators.some((a) => a === 'CmdOrCtrl+,')).toBe(true)
  } finally {
    await closeAndSaveVideo(launched, 'menu-settings')
  }
})
