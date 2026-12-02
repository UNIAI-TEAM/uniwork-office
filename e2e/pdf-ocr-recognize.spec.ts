import { expect, test } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('Recognize text leaves a page with an existing text layer alone', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uniwork-pdf-ocr-'))
  const path = join(dir, 'searchable.pdf')
  const doc = await PDFDocument.create()
  doc.addPage().drawText('This page already has searchable text.')
  await writeFile(path, await doc.save())
  try {
    const opened = await launchShell({ onboardingSeen: true, videoDir: 'pdf-ocr', openFile: path })
    try {
      const page = await waitForPageWithUrl(opened.app, '://pdf/')
      await expect(page.locator('.pdf-thumb')).toHaveCount(1)
      await page.getByRole('button', { name: 'View', exact: true }).click()
      const recognize = page.getByRole('button', { name: 'Recognize text' })
      await recognize.click()
      await expect(
        page.getByText('No scanned pages left to recognize.', { exact: true }),
      ).toBeVisible()
      await expect(recognize).toBeEnabled()
      await expect(page.getByRole('button', { name: 'Save', exact: true }).first()).toBeDisabled()
    } finally {
      await closeAndSaveVideo(opened, 'pdf-ocr')
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
