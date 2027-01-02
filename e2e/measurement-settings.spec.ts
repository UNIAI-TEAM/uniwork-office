import { expect, test, type Page } from '@playwright/test'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  assembleWithJsZip,
  createBufferEntrySource,
  planCellEditsToXlsx,
} from '@genoffice/xlsx-gateway/gateway/xlsx-gateway'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('measurement preferences follow open editors, preserve file contents and survive restart', async () => {
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'measurement-settings' })
  const { app, page, userDataDir } = launched
  const doc = test.info().outputPath('Units.docx')
  const deck = test.info().outputPath('Units.pptx')
  const book = test.info().outputPath('Units.xlsx')
  const settings = page.getByRole('button', { name: 'Show measurements in units of', exact: true })
  const openSettings = async () => {
    await page.evaluate(() => window.aiOfficeTabs.activate('home'))
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.locator('.set-nav-item').filter({ hasText: 'General' }).click()
  }
  const pick = async (name: string) => {
    await settings.click()
    await page.getByRole('option', { name, exact: true }).click()
    await expect(settings).toHaveText(name)
  }
  const openFile = async (path: string, kind: string) => {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, path)
    await page.evaluate(() => window.aiOffice.browse())
    return waitForPageWithUrl(app, '://' + kind + '/')
  }
  const slideSize = async (slides: Page) => {
    await slides.getByRole('button', { name: 'Design', exact: true }).click()
    await slides.getByRole('button', { name: 'Slide Size', exact: true }).click()
    await slides.getByRole('button', { name: 'Custom Size…', exact: true }).click()
    return slides.getByRole('dialog').getByRole('button', { name: 'Units', exact: true })
  }
  try {
    await copyFile(join(__dirname, 'assets/justify-pagegap-fr.docx'), doc)
    await copyFile(join(__dirname, '../web/fixtures/sample.pptx'), deck)
    const blank = await readFile(join(__dirname, '../apps/shell/build/shell-new/blank.xlsx'))
    const plan = await planCellEditsToXlsx(
      await createBufferEntrySource(blank),
      [],
      [],
      [],
      undefined,
      [],
      [],
      [],
      [],
      [],
      null,
      [
        {
          sheetName: 'Sheet1',
          shape: { shapeType: 'rect' },
          anchor: {
            fromRow: 2,
            fromColumn: 1,
            toRow: 5,
            toColumn: 4,
            fromRowOffset: 0,
            fromColumnOffset: 0,
            toRowOffset: 0,
            toColumnOffset: 0,
          },
        },
      ],
    )
    await writeFile(book, (await assembleWithJsZip(blank, plan)).buffer)
    const files = [doc, deck, book]
    const original = await Promise.all(files.map((p) => readFile(p)))
    const docs = await openFile(doc, 'docs')
    await expect(docs.locator('.ProseMirror').first()).toBeVisible()
    const slides = await openFile(deck, 'slides')
    await expect(slides.locator('.stage-wrap canvas').first()).toBeVisible()

    await openSettings()
    await pick('Millimeters')
    await expect
      .poll(() => docs.evaluate(() => window.desktop.getMeasurementUnit!()))
      .toMatchObject({ unit: 'mm' })
    // Includes a competing old Word tab: it must not overwrite an Automatic choice.
    await pick('Automatic (follows region)')
    await docs.evaluate(() => window.desktop.setMeasurementUnit!('in', true))
    expect(await page.evaluate(() => window.aiOffice.getMeasurementUnit())).toMatchObject({
      explicit: false,
    })
    // A choice made from an editor also updates an already-open Settings dialog.
    await docs.evaluate(() => window.desktop.setMeasurementUnit!('pi'))
    await expect(settings).toHaveText('Picas')
    await page.locator('.set-close').click()
    await page.evaluate(async () => {
      const tabs = await window.aiOfficeTabs.list()
      await window.aiOfficeTabs.activate(tabs.find((tab) => tab.kind === 'slides')!.id)
    })
    await expect(await slideSize(slides)).toHaveText('pi')
    await slides.getByRole('button', { name: 'Cancel', exact: true }).click()

    const sheets = await openFile(book, 'sheets')
    const picture = sheets.locator('.shape-editable').first()
    const openPictureSize = async () => {
      await picture.click({ button: 'right' })
      await sheets.getByText('Size and Properties…', { exact: true }).click()
      return sheets.getByRole('dialog', { name: 'Size and Properties' })
    }
    let dialog = await openPictureSize()
    await expect(dialog.getByText('pi', { exact: true }).first()).toBeVisible()
    await docs.evaluate(() => window.desktop.setMeasurementUnit!('pt'))
    await expect(dialog.getByText('pi', { exact: true }).first()).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    dialog = await openPictureSize()
    await expect(dialog.getByText('pt', { exact: true }).first()).toBeVisible()
    await dialog.getByRole('button', { name: 'OK' }).click()
    for (const [i, path] of files.entries())
      expect((await readFile(path)).equals(original[i]!)).toBe(true)
  } finally {
    await closeAndSaveVideo(launched, 'measurement-settings')
  }
  const restart = await launchShell({ userDataDir, videoDir: 'measurement-settings' })
  try {
    expect(await restart.page.evaluate(() => window.aiOffice.getMeasurementUnit())).toEqual({
      unit: 'pt',
      explicit: true,
    })
  } finally {
    await closeAndSaveVideo(restart, 'measurement-settings')
  }
})
