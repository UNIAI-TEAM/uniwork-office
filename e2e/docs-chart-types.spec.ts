import { expect, test } from '@playwright/test'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('the chart chooser wraps its types and inserts the chosen chart', async () => {
  const app = await launchShell({ onboardingSeen: true, videoDir: 'docs-chart-types' })
  try {
    await app.page.locator('.quick-card').first().click()
    const editor = await waitForPageWithUrl(app.app, '://docs/')
    await editor.locator('.doc-page[contenteditable="true"]').first().click()
    await editor.locator('.ribbon-tab', { hasText: /^Insert$/ }).click()
    await editor.getByRole('button', { name: 'Chart', exact: true }).click()
    const modal = editor.locator('.modal-chart')
    const choices = modal.locator('.modal-chart-types button')
    await expect(choices).toHaveCount(16)
    const layout = await choices.evaluateAll((buttons) => {
      const bounds = buttons[0]!.closest('.modal')!.getBoundingClientRect()
      const boxes = buttons.map(button => button.getBoundingClientRect())
      return {
        lines: new Set(boxes.map(box => Math.round(box.top))).size,
        fits: boxes.every(box => box.left >= bounds.left && box.right <= bounds.right),
      }
    })
    expect(layout.lines).toBeGreaterThan(1)
    expect(layout.fits).toBe(true)
    await modal.getByRole('button', { name: 'Funnel', exact: true }).click()
    await modal.getByRole('button', { name: 'Insert', exact: true }).click()
    await expect(editor.locator('svg .doc-chartex-stage').first()).toBeVisible()
  } finally {
    await closeAndSaveVideo(app, 'docs-chart-types')
  }
})
