import { expect, test } from '@playwright/test'
import { openSource } from './helpers'

test('follows a Markdown hyperlink with Ctrl or Cmd held', async ({ page, context }) => {
  const target = 'https://example.test/linked-page'
  await context.route(target, (route) => route.fulfill({ body: 'Linked page' }))
  await openSource(page, false, false, `[Read more](${target})\n`)
  const link = page.locator('.doc-editor').getByRole('link', { name: 'Read more' })

  await link.click()
  await expect(link).toBeVisible()
  expect(context.pages()).toHaveLength(1)

  // a real press of the platform's own key: the editor follows from mousedown and
  // mouseup, and on macOS Ctrl+click is the context menu
  const [popup] = await Promise.all([
    context.waitForEvent('page', { timeout: 3500 }),
    link.click({ modifiers: ['ControlOrMeta'] }),
  ])
  await expect(popup).toHaveURL(target)
  expect(await popup.evaluate(() => window.opener)).toBeNull()
  await expect(link).toBeVisible()
})
