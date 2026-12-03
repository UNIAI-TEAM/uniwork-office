import { expect, test } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

for (const [lang, view, button, nothing, save] of [
  ['en', 'View', 'Recognize text', 'No scanned pages left to recognize.', 'Save'],
  ['hu', 'Nézet', 'Szöveg felismerése', 'Nincs több felismerendő beolvasott oldal.', 'Mentés'],
] as const) {
  test(`Recognize text leaves searchable text alone (${lang})`, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'uniwork-pdf-ocr-'))
    const path = join(dir, 'searchable.pdf')
    const doc = await PDFDocument.create()
    doc.addPage().drawText('This page already has searchable text.')
    await writeFile(path, await doc.save())
    try {
      const opened = await launchShell({
        onboardingSeen: true,
        videoDir: 'pdf-ocr',
        openFile: path,
        lang,
      })
      try {
        const page = await waitForPageWithUrl(opened.app, '://pdf/')
        await expect(page.locator('.pdf-thumb')).toHaveCount(1)
        await page.getByRole('button', { name: view, exact: true }).click()
        const recognize = page.getByRole('button', { name: button })
        await recognize.click()
        await expect(page.getByText(nothing, { exact: true })).toBeVisible()
        await expect(recognize).toBeEnabled()
        await expect(page.getByRole('button', { name: save, exact: true }).first()).toBeDisabled()
      } finally {
        await closeAndSaveVideo(opened, 'pdf-ocr')
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
}
